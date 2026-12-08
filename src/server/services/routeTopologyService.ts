import { asc, eq, inArray } from "drizzle-orm";
import type {
  ConvertTripTypeInput,
  ReorderRouteInput,
} from "@/contracts/schemas";
import type { TripWorkspaceDTO } from "@/contracts/types";
import type { EvaluatedTripPermissions } from "@/domain/permissions";
import {
  assignRolesAndPhases,
  planConvertToOneWay,
  planRouteReorder,
  rebuildRouteLegs,
  type RouteLegPlan,
} from "@/domain/route";
import { getDb, schema } from "@/server/db";
import { bumpTripVersions, recordActivity } from "./activityLogger";
import { type AuthContext, type DbOrTx, requireTripAndMember } from "./authGuard";
import { AppError } from "./errors";
import {
  applyStopOrderBulkTwoPhase,
  assertMembersEntryExitOrderValid,
  assertNoMembersBoundToStops,
  assertRouteVersion,
  syncRouteLegsDiff,
  syncTripOriginAndDestination,
} from "./routeHelpers";
import { loadTripWorkspaceDTO } from "./tripLoader";

function toLegPlans(
  rows: Array<typeof schema.routeLegs.$inferSelect>,
): RouteLegPlan[] {
  return rows.map((l) => ({
    fromStopId: l.fromStopId,
    toStopId: l.toStopId,
    legPhase: l.legPhase,
    travelMode: l.travelMode,
    estimatedMinutes: l.estimatedMinutes,
    notes: l.notes,
  }));
}

async function convertTripToOneWay(params: {
  tx: DbOrTx;
  tripId: string;
  actor: typeof schema.tripMembers.$inferSelect;
  permissions: EvaluatedTripPermissions;
  outboundStops: Array<typeof schema.routeStops.$inferSelect>;
  returnStops: Array<typeof schema.routeStops.$inferSelect>;
  existingLegs: Array<typeof schema.routeLegs.$inferSelect>;
}) {
  const { tx, tripId, actor, permissions, outboundStops, returnStops, existingLegs } =
    params;

  if (!permissions.canDeleteStop) {
    throw new AppError(
      403,
      "FORBIDDEN",
      "Only a Trip Admin (or permitted role) can remove return stops.",
    );
  }

  if (returnStops.length > 0) {
    await assertNoMembersBoundToStops(
      tx,
      tripId,
      returnStops.map((s) => s.id),
      new Map(returnStops.map((s) => [s.id, s.name])),
    );
    await tx
      .delete(schema.routeStops)
      .where(inArray(schema.routeStops.id, returnStops.map((s) => s.id)));
  }

  const returnStopIds = new Set(returnStops.map((s) => s.id));
  const remainingLegs = existingLegs.filter(
    (l) => !returnStopIds.has(l.fromStopId) && !returnStopIds.has(l.toStopId),
  );
  const planned = planConvertToOneWay({
    outboundStops,
    existingLegs: toLegPlans(remainingLegs),
  });

  await applyStopOrderBulkTwoPhase(tx, tripId, planned.orderedStops);
  await syncRouteLegsDiff(tx, tripId, remainingLegs, planned.legs);
  await tx
    .update(schema.trips)
    .set({ tripType: "ONE_WAY" })
    .where(eq(schema.trips.id, tripId));
  await bumpTripVersions(tx, tripId, { bumpRoute: true });
  await recordActivity(tx, {
    tripId,
    actorMemberId: actor.id,
    actorName: actor.displayName,
    action: "ROUND_TRIP_REMOVED",
    summary: `${actor.displayName} converted the itinerary back to One-Way`,
  });
}

async function enableRoundTrip(params: {
  tx: DbOrTx;
  trip: typeof schema.trips.$inferSelect;
  actor: typeof schema.tripMembers.$inferSelect;
  originStop: typeof schema.routeStops.$inferSelect;
  destStop: typeof schema.routeStops.$inferSelect;
  outboundCount: number;
  returnTravelMode: ConvertTripTypeInput["returnTravelMode"];
}) {
  const {
    tx,
    trip,
    actor,
    originStop,
    destStop,
    outboundCount,
    returnTravelMode,
  } = params;

  if (trip.tripType === "ROUND_TRIP") return;

  const [returnHome] = await tx
    .insert(schema.routeStops)
    .values({
      tripId: trip.id,
      name: originStop.name,
      stopRole: "RETURN_HOME",
      legPhase: "RETURN",
      orderIndex: outboundCount,
      lat: originStop.lat,
      lng: originStop.lng,
      notes: "Return home",
    })
    .returning();

  await tx.insert(schema.routeLegs).values({
    tripId: trip.id,
    fromStopId: destStop.id,
    toStopId: returnHome.id,
    legPhase: "RETURN",
    travelMode: returnTravelMode,
  });

  await tx
    .update(schema.trips)
    .set({ tripType: "ROUND_TRIP" })
    .where(eq(schema.trips.id, trip.id));
  await bumpTripVersions(tx, trip.id, { bumpRoute: true });
  await recordActivity(tx, {
    tripId: trip.id,
    actorMemberId: actor.id,
    actorName: actor.displayName,
    action: "ROUND_TRIP_ENABLED",
    summary: `${actor.displayName} enabled a Return Trip (${destStop.name} → ${originStop.name})`,
  });
}

async function mirrorOutboundStops(params: {
  tx: DbOrTx;
  tripId: string;
  actor: typeof schema.tripMembers.$inferSelect;
  permissions: EvaluatedTripPermissions;
  originStop: typeof schema.routeStops.$inferSelect;
  outboundStops: Array<typeof schema.routeStops.$inferSelect>;
  returnStops: Array<typeof schema.routeStops.$inferSelect>;
  existingLegs: Array<typeof schema.routeLegs.$inferSelect>;
  returnTravelMode: ConvertTripTypeInput["returnTravelMode"];
}) {
  const {
    tx,
    tripId,
    actor,
    permissions,
    originStop,
    outboundStops,
    returnStops,
    existingLegs,
    returnTravelMode,
  } = params;

  // Preserve existing RETURN_HOME stop ID so tagged expenses stay linked
  const existingReturnHome = returnStops.find((s) => s.stopRole === "RETURN_HOME");
  const nonHomeReturnStops = returnStops.filter(
    (s) => s.id !== existingReturnHome?.id,
  );

  if (nonHomeReturnStops.length > 0 && !permissions.canDeleteStop) {
    throw new AppError(
      403,
      "FORBIDDEN",
      "Only a Trip Admin (or permitted role) can replace existing return stops.",
    );
  }

  if (nonHomeReturnStops.length > 0) {
    await assertNoMembersBoundToStops(
      tx,
      tripId,
      nonHomeReturnStops.map((s) => s.id),
      new Map(nonHomeReturnStops.map((s) => [s.id, s.name])),
    );
    await tx
      .delete(schema.routeStops)
      .where(
        inArray(
          schema.routeStops.id,
          nonHomeReturnStops.map((s) => s.id),
        ),
      );
  }

  const midReversed = outboundStops.slice(1, -1).reverse();
  const insertedMid =
    midReversed.length > 0
      ? await tx
          .insert(schema.routeStops)
          .values(
            midReversed.map((s, idx) => ({
              tripId,
              name: s.name,
              stopRole: "RETURN_STOP" as const,
              legPhase: "RETURN" as const,
              orderIndex: -(outboundStops.length + idx + 2000),
              lat: s.lat,
              lng: s.lng,
              notes: s.notes,
            })),
          )
          .returning()
      : [];

  let finalReturnHome: typeof schema.routeStops.$inferSelect;
  if (existingReturnHome) {
    const [updatedHome] = await tx
      .update(schema.routeStops)
      .set({
        name: originStop.name,
        stopRole: "RETURN_HOME",
        legPhase: "RETURN",
        lat: originStop.lat,
        lng: originStop.lng,
        notes: existingReturnHome.notes ?? "Return home",
      })
      .where(eq(schema.routeStops.id, existingReturnHome.id))
      .returning();
    finalReturnHome = updatedHome;
  } else {
    const [insertedHome] = await tx
      .insert(schema.routeStops)
      .values({
        tripId,
        name: originStop.name,
        stopRole: "RETURN_HOME" as const,
        legPhase: "RETURN" as const,
        orderIndex: -(outboundStops.length + midReversed.length + 2000),
        lat: originStop.lat,
        lng: originStop.lng,
        notes: "Return home",
      })
      .returning();
    finalReturnHome = insertedHome;
  }

  const fullOrdered = assignRolesAndPhases(
    [
      ...outboundStops.map((s) => ({ id: s.id, legPhase: "OUTBOUND" as const })),
      ...insertedMid.map((s) => ({ id: s.id, legPhase: "RETURN" as const })),
      { id: finalReturnHome.id, legPhase: "RETURN" as const },
    ],
    "ROUND_TRIP",
  );

  await applyStopOrderBulkTwoPhase(tx, tripId, fullOrdered);

  const deletedReturnIds = new Set(nonHomeReturnStops.map((rs) => rs.id));
  const remainingLegs = existingLegs.filter(
    (l) => !deletedReturnIds.has(l.fromStopId) && !deletedReturnIds.has(l.toStopId),
  );
  const plannedLegs = rebuildRouteLegs({
    orderedStops: fullOrdered,
    existingLegs: toLegPlans(remainingLegs),
    tripType: "ROUND_TRIP",
    resolveNewMode: (_fromId, _toId, legPhase) =>
      legPhase === "RETURN" ? returnTravelMode : "CAR",
  });

  await syncRouteLegsDiff(tx, tripId, remainingLegs, plannedLegs);
  await tx
    .update(schema.trips)
    .set({ tripType: "ROUND_TRIP" })
    .where(eq(schema.trips.id, tripId));
  await bumpTripVersions(tx, tripId, { bumpRoute: true });
  await recordActivity(tx, {
    tripId,
    actorMemberId: actor.id,
    actorName: actor.displayName,
    action: "RETURN_MIRRORED",
    summary: `${actor.displayName} mirrored outbound stops into the Return Trip`,
  });
}

export async function reorderRoute(
  tripId: string,
  input: ReorderRouteInput,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  const db = getDb();

  await db.transaction(async (tx) => {
    const { trip, member, permissions } = await requireTripAndMember(
      tx,
      tripId,
      auth,
      { requireActiveTrip: true, forUpdate: true },
    );

    if (!permissions.canReorderRoute) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Your trip permission policy restricts reordering stops to Trip Admins.",
      );
    }
    assertRouteVersion(
      trip.routeVersion,
      input.expectedRouteVersion,
      "The route was modified by someone else. Synced latest route.",
    );

    const [existingStops, existingLegs] = await Promise.all([
      tx
        .select()
        .from(schema.routeStops)
        .where(eq(schema.routeStops.tripId, tripId))
        .orderBy(asc(schema.routeStops.orderIndex)),
      tx
        .select()
        .from(schema.routeLegs)
        .where(eq(schema.routeLegs.tripId, tripId)),
    ]);

    let planned;
    try {
      planned = planRouteReorder({
        tripType: trip.tripType,
        existingStops: existingStops.map((s) => ({
          id: s.id,
          legPhase: s.legPhase,
          stopRole: s.stopRole,
        })),
        existingLegs: toLegPlans(existingLegs),
        orderedStopIds: input.orderedStopIds,
      });
    } catch (err) {
      throw new AppError(
        400,
        "INVALID_REORDER",
        err instanceof Error ? err.message : "Invalid stop ordering",
      );
    }

    await assertMembersEntryExitOrderValid(tx, tripId, planned.orderedStops);
    await applyStopOrderBulkTwoPhase(tx, tripId, planned.orderedStops);
    await syncRouteLegsDiff(tx, tripId, existingLegs, planned.legs);

    await syncTripOriginAndDestination(tx, tripId);
    await bumpTripVersions(tx, tripId, { bumpRoute: true });
    await recordActivity(tx, {
      tripId,
      actorMemberId: member.id,
      actorName: member.displayName,
      action: "ROUTE_REORDERED",
      summary: `${member.displayName} reordered the trip route`,
    });
  });

  return loadTripWorkspaceDTO(tripId, auth);
}

export async function convertTripType(
  tripId: string,
  input: ConvertTripTypeInput,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  const db = getDb();

  await db.transaction(async (tx) => {
    const { trip, member, permissions } = await requireTripAndMember(
      tx,
      tripId,
      auth,
      { requireActiveTrip: true, forUpdate: true },
    );

    if (!permissions.canAddEditRoute) {
      throw new AppError(403, "FORBIDDEN", "Not allowed to edit route");
    }
    assertRouteVersion(trip.routeVersion, input.expectedRouteVersion);

    const [stops, existingLegs] = await Promise.all([
      tx
        .select()
        .from(schema.routeStops)
        .where(eq(schema.routeStops.tripId, tripId))
        .orderBy(asc(schema.routeStops.orderIndex)),
      tx
        .select()
        .from(schema.routeLegs)
        .where(eq(schema.routeLegs.tripId, tripId)),
    ]);

    const outboundStops = stops.filter((s) => s.legPhase === "OUTBOUND");
    const returnStops = stops.filter((s) => s.legPhase === "RETURN");
    const originStop = outboundStops[0];
    const destStop = outboundStops[outboundStops.length - 1];

    if (!originStop || !destStop) {
      throw new AppError(400, "INVALID_ROUTE", "Origin and Destination required");
    }

    if (input.action === "CONVERT_TO_ONE_WAY") {
      await convertTripToOneWay({
        tx,
        tripId,
        actor: member,
        permissions,
        outboundStops,
        returnStops,
        existingLegs,
      });
      return;
    }

    if (input.action === "ENABLE_ROUND_TRIP") {
      await enableRoundTrip({
        tx,
        trip,
        actor: member,
        originStop,
        destStop,
        outboundCount: outboundStops.length,
        returnTravelMode: input.returnTravelMode,
      });
      return;
    }

    await mirrorOutboundStops({
      tx,
      tripId,
      actor: member,
      permissions,
      originStop,
      outboundStops,
      returnStops,
      existingLegs,
      returnTravelMode: input.returnTravelMode,
    });
  });

  return loadTripWorkspaceDTO(tripId, auth);
}
