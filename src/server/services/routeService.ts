import { and, asc, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import {
  isValidUuid,
  type ConvertTripTypeInput,
  type CreateStopInput,
  type ReorderRouteInput,
  type UpdateLegInput,
  type UpdateStopInput,
  type UpsertLegVariantInput,
  type DeleteStopInput,
} from "@/contracts/schemas";
import type {
  LegPhase,
  StopGuideDTO,
  StopRole,
  TravelMode,
  TripType,
  TripWorkspaceDTO,
} from "@/contracts/types";
import {
  computeDurationMinutes,
  planRouteReorder,
  planStopDeletion,
  planStopInsertion,
  type RouteLegPlan,
} from "@/domain/route";
import { getDb, schema } from "@/server/db";
import { enforceDistributedRateLimit } from "@/server/http/rateLimit";
import {
  geminiGuidePayloadSchema,
  generateStopGuideWithFallback,
} from "./aiService";
import { AppError } from "./errors";
import { geocodeStopName } from "./geocodeService";
import {
  type AuthContext,
  type DbOrTx,
  bumpTripVersions,
  loadTripWorkspaceDTO,
  recordActivity,
  requireTripAndMember,
} from "./helpers";

/**
 * Bulk two-phase order update using 2 SQL queries inside the ACID transaction
 * instead of 2N per-stop round trips, preserving UNIQUE(trip_id, order_index).
 */
async function applyStopOrderBulkTwoPhase(
  tx: DbOrTx,
  tripId: string,
  orderedStops: Array<{ id: string; orderIndex: number; stopRole: string; legPhase: string }>,
) {
  if (orderedStops.length === 0) return;

  // Phase 1: Single query keeps all temporary order indices strictly negative & collision-free
  await tx
    .update(schema.routeStops)
    .set({ orderIndex: sql`-(ABS(${schema.routeStops.orderIndex}) + 10000)` })
    .where(eq(schema.routeStops.tripId, tripId));

  // Phase 2: Single parameterized CASE UPDATE assigns final orderIndex, stopRole, legPhase
  const orderCases = sql.join(
    orderedStops.map((s) => sql`WHEN ${schema.routeStops.id} = ${s.id} THEN ${s.orderIndex}`),
    sql` `,
  );
  const roleCases = sql.join(
    orderedStops.map((s) => sql`WHEN ${schema.routeStops.id} = ${s.id} THEN ${s.stopRole}`),
    sql` `,
  );
  const phaseCases = sql.join(
    orderedStops.map((s) => sql`WHEN ${schema.routeStops.id} = ${s.id} THEN ${s.legPhase}`),
    sql` `,
  );

  await tx
    .update(schema.routeStops)
    .set({
      orderIndex: sql`CASE ${orderCases} ELSE ${schema.routeStops.orderIndex} END`,
      stopRole: sql`CASE ${roleCases} ELSE ${schema.routeStops.stopRole} END`,
      legPhase: sql`CASE ${phaseCases} ELSE ${schema.routeStops.legPhase} END`,
    })
    .where(eq(schema.routeStops.tripId, tripId));
}

/**
 * Diff-updates route_legs so untouched (fromStopId, toStopId) rows keep their primary key
 * and attached route_leg_variants intact. Only obsolete/split legs are deleted (cascading their variants),
 * and only newly formed legs are inserted.
 */
async function syncRouteLegsDiff(
  tx: DbOrTx,
  tripId: string,
  existingLegs: Array<typeof schema.routeLegs.$inferSelect>,
  plannedLegs: RouteLegPlan[],
): Promise<{ droppedVariantsOnDeletedLegs: number }> {
  const existingByPair = new Map(
    existingLegs.map((l) => [`${l.fromStopId}->${l.toStopId}`, l]),
  );
  const plannedByPair = new Map(
    plannedLegs.map((l) => [`${l.fromStopId}->${l.toStopId}`, l]),
  );

  const removedLegIds = existingLegs
    .filter((l) => !plannedByPair.has(`${l.fromStopId}->${l.toStopId}`))
    .map((l) => l.id);

  let droppedVariantsOnDeletedLegs = 0;
  if (removedLegIds.length > 0) {
    const existingVariants = await tx
      .select({ id: schema.routeLegVariants.id })
      .from(schema.routeLegVariants)
      .where(inArray(schema.routeLegVariants.legId, removedLegIds));
    droppedVariantsOnDeletedLegs = existingVariants.length;

    await tx
      .delete(schema.routeLegs)
      .where(inArray(schema.routeLegs.id, removedLegIds));
  }

  for (const leg of plannedLegs) {
    const existing = existingByPair.get(`${leg.fromStopId}->${leg.toStopId}`);
    if (existing) {
      if (existing.legPhase !== leg.legPhase) {
        await tx
          .update(schema.routeLegs)
          .set({ legPhase: leg.legPhase })
          .where(eq(schema.routeLegs.id, existing.id));
      }
    } else {
      await tx.insert(schema.routeLegs).values({
        tripId,
        fromStopId: leg.fromStopId,
        toStopId: leg.toStopId,
        legPhase: leg.legPhase,
        travelMode: leg.travelMode,
        estimatedMinutes: leg.estimatedMinutes,
        notes: leg.notes,
      });
    }
  }

  return { droppedVariantsOnDeletedLegs };
}

async function assertNoMembersBoundToStops(
  tx: DbOrTx,
  tripId: string,
  stopIdsToRemove: string[],
  stopNameById: Map<string, string>,
) {
  if (stopIdsToRemove.length === 0) return;

  const affected = await tx
    .select({
      displayName: schema.tripMembers.displayName,
      entryStopId: schema.tripMembers.entryStopId,
      exitStopId: schema.tripMembers.exitStopId,
    })
    .from(schema.tripMembers)
    .where(
      and(
        eq(schema.tripMembers.tripId, tripId),
        or(
          inArray(schema.tripMembers.entryStopId, stopIdsToRemove),
          inArray(schema.tripMembers.exitStopId, stopIdsToRemove),
        ),
      ),
    );

  if (affected.length > 0) {
    const first = affected[0];
    const boundStopId = stopIdsToRemove.find(
      (id) => id === first.entryStopId || id === first.exitStopId,
    );
    const stopLabel = (boundStopId && stopNameById.get(boundStopId)) || "this stop";
    throw new AppError(
      400,
      "STOP_IN_USE_BY_MEMBER",
      `Cannot remove "${stopLabel}" because ${first.displayName} uses it as an entry or exit stop bound. Update their stop bounds first.`,
    );
  }
}

async function assertMembersEntryExitOrderValid(
  tx: DbOrTx,
  tripId: string,
  orderedStops: Array<{ id: string; orderIndex: number }>,
) {
  const orderById = new Map(orderedStops.map((s) => [s.id, s.orderIndex]));
  const members = await tx
    .select()
    .from(schema.tripMembers)
    .where(eq(schema.tripMembers.tripId, tripId));

  for (const m of members) {
    if (m.entryStopId && m.exitStopId) {
      const entryIdx = orderById.get(m.entryStopId);
      const exitIdx = orderById.get(m.exitStopId);
      if (entryIdx != null && exitIdx != null && exitIdx < entryIdx) {
        throw new AppError(
          400,
          "INVALID_REORDER",
          `Reordering would place ${m.displayName}'s exit stop before their entry stop. Update their stop bounds first.`,
        );
      }
    }
  }
}

async function syncTripOriginAndDestination(
  tx: DbOrTx,
  tripId: string,
): Promise<void> {
  const stops = await tx
    .select({
      name: schema.routeStops.name,
      stopRole: schema.routeStops.stopRole,
      legPhase: schema.routeStops.legPhase,
      orderIndex: schema.routeStops.orderIndex,
    })
    .from(schema.routeStops)
    .where(eq(schema.routeStops.tripId, tripId))
    .orderBy(asc(schema.routeStops.orderIndex));

  if (stops.length === 0) return;

  const originStop = stops.find((s) => s.stopRole === "ORIGIN") ?? stops[0];
  const destStop =
    stops.find((s) => s.stopRole === "DESTINATION") ??
    stops.filter((s) => s.legPhase === "OUTBOUND").at(-1) ??
    stops.at(-1);

  if (!originStop || !destStop) return;

  await tx
    .update(schema.trips)
    .set({
      origin: originStop.name,
      destination: destStop.name,
    })
    .where(eq(schema.trips.id, tripId));
}

export async function addOrInsertStop(
  tripId: string,
  input: CreateStopInput,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  const db = getDb();

  // Pre-flight auth & permission check before external geocoding/cache writes
  const preflight = await requireTripAndMember(db, tripId, auth, {
    requireActiveTrip: true,
  });
  if (!preflight.permissions.canAddEditRoute) {
    throw new AppError(
      403,
      "FORBIDDEN",
      "Your trip permission policy restricts adding or editing stops to Trip Admins.",
    );
  }
  if (preflight.trip.routeVersion !== input.expectedRouteVersion) {
    throw new AppError(
      409,
      "ROUTE_CONFLICT",
      "The route changed while you were editing. Synced latest route.",
      { currentRouteVersion: preflight.trip.routeVersion },
    );
  }

  const coords =
    input.lat != null && input.lng != null
      ? { lat: input.lat, lng: input.lng }
      : await geocodeStopName(input.name);

  await db.transaction(async (tx) => {
    const { trip, member, permissions } = await requireTripAndMember(
      tx,
      tripId,
      auth,
      { requireActiveTrip: true, forUpdate: true },
    );

    if (!permissions.canAddEditRoute) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Your trip permission policy restricts adding or editing stops to Trip Admins.",
      );
    }

    if (trip.routeVersion !== input.expectedRouteVersion) {
      throw new AppError(
        409,
        "ROUTE_CONFLICT",
        "The route changed while you were editing. Synced latest route.",
        { currentRouteVersion: trip.routeVersion },
      );
    }

    const existingStops = await tx
      .select()
      .from(schema.routeStops)
      .where(eq(schema.routeStops.tripId, tripId))
      .orderBy(asc(schema.routeStops.orderIndex));

    const existingLegs = await tx
      .select()
      .from(schema.routeLegs)
      .where(eq(schema.routeLegs.tripId, tripId));

    const durationMinutes = computeDurationMinutes(
      input.arrivalAt,
      input.departureAt,
      input.durationMinutes,
    );

    const [insertedStop] = await tx
      .insert(schema.routeStops)
      .values({
        tripId,
        name: input.name,
        stopRole: "INTERMEDIATE",
        legPhase: input.legPhase ?? "OUTBOUND",
        orderIndex: -(existingStops.length + 2000),
        arrivalAt: input.arrivalAt ? new Date(input.arrivalAt) : null,
        departureAt: input.departureAt ? new Date(input.departureAt) : null,
        durationMinutes,
        notes: input.notes ?? null,
        lat: coords?.lat ?? null,
        lng: coords?.lng ?? null,
      })
      .returning();

    let planned;
    try {
      planned = planStopInsertion({
        tripType: trip.tripType as TripType,
        existingStops: existingStops.map((s) => ({
          id: s.id,
          legPhase: s.legPhase as LegPhase,
          stopRole: s.stopRole as StopRole,
        })),
        existingLegs: existingLegs.map((l) => ({
          fromStopId: l.fromStopId,
          toStopId: l.toStopId,
          legPhase: l.legPhase as LegPhase,
          travelMode: l.travelMode as TravelMode,
          estimatedMinutes: l.estimatedMinutes,
          notes: l.notes,
        })),
        newStopId: insertedStop.id,
        insertAfterStopId: input.insertAfterStopId,
        legPhase: input.legPhase,
        incomingTravelMode: input.incomingTravelMode,
        outgoingTravelMode: input.outgoingTravelMode,
      });
    } catch (err) {
      throw new AppError(
        400,
        "INVALID_STOP_INSERT",
        err instanceof Error ? err.message : "Invalid stop insertion position",
      );
    }

    await applyStopOrderBulkTwoPhase(tx, tripId, planned.orderedStops);
    const { droppedVariantsOnDeletedLegs } = await syncRouteLegsDiff(
      tx,
      tripId,
      existingLegs,
      planned.legs,
    );

    await syncTripOriginAndDestination(tx, tripId);
    await bumpTripVersions(tx, tripId, { bumpRoute: true });

    const afterStopName = input.insertAfterStopId
      ? existingStops.find((s) => s.id === input.insertAfterStopId)?.name
      : null;

    const variantNotice =
      droppedVariantsOnDeletedLegs > 0
        ? " (parallel modes on split leg reset)"
        : "";

    await recordActivity(tx, {
      tripId,
      actorMemberId: member.id,
      actorName: member.displayName,
      action: "STOP_ADDED",
      summary: afterStopName
        ? `${member.displayName} inserted stop "${input.name}" after ${afterStopName}${variantNotice}`
        : `${member.displayName} added stop "${input.name}"${variantNotice}`,
    });
  });

  return loadTripWorkspaceDTO(tripId, auth);
}

export async function updateStop(
  tripId: string,
  stopId: string,
  input: UpdateStopInput,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  if (!isValidUuid(stopId)) {
    throw new AppError(400, "INVALID_ID", "Invalid stop ID format");
  }
  const db = getDb();

  // Pre-flight auth & permission check before probing stop existence or geocoding
  const preflight = await requireTripAndMember(db, tripId, auth, {
    requireActiveTrip: true,
  });
  if (!preflight.permissions.canAddEditRoute) {
    throw new AppError(
      403,
      "FORBIDDEN",
      "Your trip permission policy restricts editing stops to Trip Admins.",
    );
  }

  const [existingStop] = await db
    .select()
    .from(schema.routeStops)
    .where(and(eq(schema.routeStops.id, stopId), eq(schema.routeStops.tripId, tripId)))
    .limit(1);

  if (!existingStop) {
    throw new AppError(404, "STOP_NOT_FOUND", "Stop not found");
  }

  if (existingStop.version !== input.expectedVersion) {
    throw new AppError(
      409,
      "STOP_CONFLICT",
      "This stop was updated by another member. Synced latest details.",
      { currentVersion: existingStop.version },
    );
  }

  let coords: { lat: number | null; lng: number | null } = {
    lat: input.lat !== undefined ? input.lat : existingStop.lat,
    lng: input.lng !== undefined ? input.lng : existingStop.lng,
  };
  if (
    input.name &&
    input.name !== existingStop.name &&
    input.lat === undefined &&
    input.lng === undefined
  ) {
    const geocoded = await geocodeStopName(input.name);
    if (geocoded) {
      coords = geocoded;
    }
  }

  await db.transaction(async (tx) => {
    const { member, permissions } = await requireTripAndMember(tx, tripId, auth, {
      requireActiveTrip: true,
      forUpdate: true,
    });

    if (!permissions.canAddEditRoute) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Your trip permission policy restricts editing stops to Trip Admins.",
      );
    }

    const [stop] = await tx
      .select()
      .from(schema.routeStops)
      .where(and(eq(schema.routeStops.id, stopId), eq(schema.routeStops.tripId, tripId)))
      .limit(1);

    if (!stop) {
      throw new AppError(404, "STOP_NOT_FOUND", "Stop not found");
    }

    if (stop.version !== input.expectedVersion) {
      throw new AppError(
        409,
        "STOP_CONFLICT",
        "This stop was updated by another member. Synced latest details.",
        { currentVersion: stop.version },
      );
    }

    const nextArrival =
      input.arrivalAt !== undefined
        ? input.arrivalAt
          ? new Date(input.arrivalAt)
          : null
        : stop.arrivalAt;
    const nextDeparture =
      input.departureAt !== undefined
        ? input.departureAt
          ? new Date(input.departureAt)
          : null
        : stop.departureAt;

    const computedDuration = computeDurationMinutes(
      nextArrival ? nextArrival.toISOString() : null,
      nextDeparture ? nextDeparture.toISOString() : null,
      input.durationMinutes !== undefined
        ? input.durationMinutes
        : stop.durationMinutes,
    );

    const updatedStops = await tx
      .update(schema.routeStops)
      .set({
        name: input.name ?? stop.name,
        arrivalAt: nextArrival,
        departureAt: nextDeparture,
        durationMinutes: computedDuration,
        notes: input.notes !== undefined ? input.notes : stop.notes,
        lat: coords.lat,
        lng: coords.lng,
        version: stop.version + 1,
      })
      .where(
        and(
          eq(schema.routeStops.id, stopId),
          eq(schema.routeStops.tripId, tripId),
          eq(schema.routeStops.version, input.expectedVersion),
        ),
      )
      .returning({ id: schema.routeStops.id });

    if (updatedStops.length === 0) {
      throw new AppError(
        409,
        "STOP_CONFLICT",
        "This stop was updated by another member. Synced latest details.",
      );
    }

    await syncTripOriginAndDestination(tx, tripId);
    await bumpTripVersions(tx, tripId);
    await recordActivity(tx, {
      tripId,
      actorMemberId: member.id,
      actorName: member.displayName,
      action: "STOP_UPDATED",
      summary: `${member.displayName} updated stop "${input.name ?? stop.name}"`,
    });
  });

  return loadTripWorkspaceDTO(tripId, auth);
}

export async function deleteStop(
  tripId: string,
  stopId: string,
  input: DeleteStopInput,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  if (!isValidUuid(stopId)) {
    throw new AppError(400, "INVALID_ID", "Invalid stop ID format");
  }
  const db = getDb();

  await db.transaction(async (tx) => {
    const { trip, member, permissions } = await requireTripAndMember(
      tx,
      tripId,
      auth,
      { requireActiveTrip: true, forUpdate: true },
    );

    if (!permissions.canDeleteStop) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Only a Trip Admin (or permitted role) can remove stops.",
      );
    }

    if (trip.routeVersion !== input.expectedRouteVersion) {
      throw new AppError(
        409,
        "ROUTE_CONFLICT",
        "The route changed while you were editing. Synced latest route.",
        { currentRouteVersion: trip.routeVersion },
      );
    }

    const existingStops = await tx
      .select()
      .from(schema.routeStops)
      .where(eq(schema.routeStops.tripId, tripId))
      .orderBy(asc(schema.routeStops.orderIndex));

    const target = existingStops.find((s) => s.id === stopId);
    if (!target) {
      throw new AppError(404, "STOP_NOT_FOUND", "Stop not found");
    }

    const existingLegs = await tx
      .select()
      .from(schema.routeLegs)
      .where(eq(schema.routeLegs.tripId, tripId));

    let planned;
    try {
      planned = planStopDeletion({
        tripType: trip.tripType as TripType,
        existingStops: existingStops.map((s) => ({
          id: s.id,
          legPhase: s.legPhase as LegPhase,
          stopRole: s.stopRole as StopRole,
        })),
        existingLegs: existingLegs.map((l) => ({
          fromStopId: l.fromStopId,
          toStopId: l.toStopId,
          legPhase: l.legPhase as LegPhase,
          travelMode: l.travelMode as TravelMode,
          estimatedMinutes: l.estimatedMinutes,
          notes: l.notes,
        })),
        removeStopId: stopId,
        bridgedTravelMode: input.bridgedTravelMode,
      });
    } catch (err) {
      throw new AppError(
        400,
        "CANNOT_DELETE_STOP",
        err instanceof Error ? err.message : "Cannot delete stop",
      );
    }

    await assertNoMembersBoundToStops(
      tx,
      tripId,
      [stopId],
      new Map([[stopId, target.name]]),
    );

    await tx.delete(schema.routeStops).where(eq(schema.routeStops.id, stopId));

    const remainingLegs = existingLegs.filter(
      (l) => l.fromStopId !== stopId && l.toStopId !== stopId,
    );
    await applyStopOrderBulkTwoPhase(tx, tripId, planned.orderedStops);
    await syncRouteLegsDiff(tx, tripId, remainingLegs, planned.legs);

    await syncTripOriginAndDestination(tx, tripId);
    await bumpTripVersions(tx, tripId, { bumpRoute: true });
    await recordActivity(tx, {
      tripId,
      actorMemberId: member.id,
      actorName: member.displayName,
      action: "STOP_DELETED",
      summary: `${member.displayName} removed stop "${target.name}" from route`,
    });
  });

  return loadTripWorkspaceDTO(tripId, auth);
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

    if (trip.routeVersion !== input.expectedRouteVersion) {
      throw new AppError(
        409,
        "ROUTE_CONFLICT",
        "The route was modified by someone else. Synced latest route.",
        { currentRouteVersion: trip.routeVersion },
      );
    }

    const existingStops = await tx
      .select()
      .from(schema.routeStops)
      .where(eq(schema.routeStops.tripId, tripId))
      .orderBy(asc(schema.routeStops.orderIndex));

    const existingLegs = await tx
      .select()
      .from(schema.routeLegs)
      .where(eq(schema.routeLegs.tripId, tripId));

    let planned;
    try {
      planned = planRouteReorder({
        tripType: trip.tripType as TripType,
        existingStops: existingStops.map((s) => ({
          id: s.id,
          legPhase: s.legPhase as LegPhase,
          stopRole: s.stopRole as StopRole,
        })),
        existingLegs: existingLegs.map((l) => ({
          fromStopId: l.fromStopId,
          toStopId: l.toStopId,
          legPhase: l.legPhase as LegPhase,
          travelMode: l.travelMode as TravelMode,
          estimatedMinutes: l.estimatedMinutes,
          notes: l.notes,
        })),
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

    if (trip.routeVersion !== input.expectedRouteVersion) {
      throw new AppError(
        409,
        "ROUTE_CONFLICT",
        "The route changed while you were editing. Synced latest route.",
        { currentRouteVersion: trip.routeVersion },
      );
    }

    const stops = await tx
      .select()
      .from(schema.routeStops)
      .where(eq(schema.routeStops.tripId, tripId))
      .orderBy(asc(schema.routeStops.orderIndex));

    const existingLegs = await tx
      .select()
      .from(schema.routeLegs)
      .where(eq(schema.routeLegs.tripId, tripId));

    const outboundStops = stops.filter((s) => s.legPhase === "OUTBOUND");
    const returnStops = stops.filter((s) => s.legPhase === "RETURN");
    const originStop = outboundStops[0];
    const destStop = outboundStops[outboundStops.length - 1];

    if (!originStop || !destStop) {
      throw new AppError(400, "INVALID_ROUTE", "Origin and Destination required");
    }

    if (input.action === "CONVERT_TO_ONE_WAY") {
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
      const nextStops = outboundStops.map((s, idx) => ({
        id: s.id,
        orderIndex: idx,
        legPhase: "OUTBOUND" as const,
        stopRole:
          idx === 0
            ? "ORIGIN"
            : idx === outboundStops.length - 1
              ? "DESTINATION"
              : "INTERMEDIATE",
      }));
      await applyStopOrderBulkTwoPhase(tx, tripId, nextStops);

      const remainingLegs = existingLegs.filter(
        (l) =>
          !returnStops.some((rs) => rs.id === l.fromStopId || rs.id === l.toStopId),
      );
      const plannedLegs: RouteLegPlan[] = [];
      for (let i = 0; i < nextStops.length - 1; i++) {
        const prev = existingLegs.find(
          (l) =>
            l.fromStopId === nextStops[i].id && l.toStopId === nextStops[i + 1].id,
        );
        plannedLegs.push({
          fromStopId: nextStops[i].id,
          toStopId: nextStops[i + 1].id,
          legPhase: "OUTBOUND",
          travelMode: (prev?.travelMode as TravelMode) ?? "CAR",
          estimatedMinutes: prev?.estimatedMinutes ?? null,
          notes: prev?.notes ?? null,
        });
      }
      await syncRouteLegsDiff(tx, tripId, remainingLegs, plannedLegs);
      await tx
        .update(schema.trips)
        .set({ tripType: "ONE_WAY" })
        .where(eq(schema.trips.id, tripId));
      await bumpTripVersions(tx, tripId, { bumpRoute: true });
      await recordActivity(tx, {
        tripId,
        actorMemberId: member.id,
        actorName: member.displayName,
        action: "ROUND_TRIP_REMOVED",
        summary: `${member.displayName} converted the itinerary back to One-Way`,
      });
      return;
    }

    if (input.action === "ENABLE_ROUND_TRIP") {
      if (trip.tripType === "ROUND_TRIP") return;
      const [returnHome] = await tx
        .insert(schema.routeStops)
        .values({
          tripId,
          name: originStop.name,
          stopRole: "RETURN_HOME",
          legPhase: "RETURN",
          orderIndex: outboundStops.length,
          lat: originStop.lat,
          lng: originStop.lng,
          notes: "Return home",
        })
        .returning();

      await tx.insert(schema.routeLegs).values({
        tripId,
        fromStopId: destStop.id,
        toStopId: returnHome.id,
        legPhase: "RETURN",
        travelMode: input.returnTravelMode,
      });

      await tx
        .update(schema.trips)
        .set({ tripType: "ROUND_TRIP" })
        .where(eq(schema.trips.id, tripId));
      await bumpTripVersions(tx, tripId, { bumpRoute: true });
      await recordActivity(tx, {
        tripId,
        actorMemberId: member.id,
        actorName: member.displayName,
        action: "ROUND_TRIP_ENABLED",
        summary: `${member.displayName} enabled a Return Trip (${destStop.name} → ${originStop.name})`,
      });
      return;
    }

    // MIRROR_OUTBOUND: replace intermediate return stops with reversed outbound intermediate stops,
    // while preserving the existing RETURN_HOME stop ID so tagged expenses stay linked.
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

    const insertedReturn = [...insertedMid, finalReturnHome];

    const fullStops = [
      ...outboundStops.map((s, idx) => ({
        id: s.id,
        orderIndex: idx,
        stopRole:
          idx === 0
            ? "ORIGIN"
            : idx === outboundStops.length - 1
              ? "DESTINATION"
              : "INTERMEDIATE",
        legPhase: "OUTBOUND",
      })),
      ...insertedReturn.map((s, idx) => ({
        id: s.id,
        orderIndex: outboundStops.length + idx,
        stopRole: s.stopRole,
        legPhase: "RETURN",
      })),
    ];

    await applyStopOrderBulkTwoPhase(tx, tripId, fullStops);

    const deletedReturnIds = new Set(nonHomeReturnStops.map((rs) => rs.id));
    const remainingLegs = existingLegs.filter(
      (l) => !deletedReturnIds.has(l.fromStopId) && !deletedReturnIds.has(l.toStopId),
    );
    const plannedLegs: RouteLegPlan[] = [];
    for (let i = 0; i < fullStops.length - 1; i++) {
      const fromId = fullStops[i].id;
      const toId = fullStops[i + 1].id;
      const legPhase = fullStops[i + 1].legPhase as LegPhase;
      const prev = existingLegs.find(
        (l) => l.fromStopId === fromId && l.toStopId === toId,
      );
      plannedLegs.push({
        fromStopId: fromId,
        toStopId: toId,
        legPhase,
        travelMode:
          (prev?.travelMode as TravelMode) ??
          (legPhase === "RETURN" ? input.returnTravelMode : "CAR"),
        estimatedMinutes: prev?.estimatedMinutes ?? null,
        notes: prev?.notes ?? null,
      });
    }
    await syncRouteLegsDiff(tx, tripId, remainingLegs, plannedLegs);

    await tx
      .update(schema.trips)
      .set({ tripType: "ROUND_TRIP" })
      .where(eq(schema.trips.id, tripId));
    await bumpTripVersions(tx, tripId, { bumpRoute: true });
    await recordActivity(tx, {
      tripId,
      actorMemberId: member.id,
      actorName: member.displayName,
      action: "RETURN_MIRRORED",
      summary: `${member.displayName} mirrored outbound stops into the Return Trip`,
    });
  });

  return loadTripWorkspaceDTO(tripId, auth);
}

export async function updateLeg(
  tripId: string,
  legId: string,
  input: UpdateLegInput,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  if (!isValidUuid(legId)) {
    throw new AppError(400, "INVALID_ID", "Invalid leg ID format");
  }
  const db = getDb();

  await db.transaction(async (tx) => {
    const { trip, member, permissions } = await requireTripAndMember(
      tx,
      tripId,
      auth,
      { requireActiveTrip: true, forUpdate: true },
    );

    if (!permissions.canAddEditRoute) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Your trip permission policy restricts changing travel modes to Trip Admins.",
      );
    }

    if (trip.routeVersion !== input.expectedRouteVersion) {
      throw new AppError(
        409,
        "ROUTE_CONFLICT",
        "The route changed while you were updating transport mode. Synced latest route.",
        { currentRouteVersion: trip.routeVersion },
      );
    }

    const [leg] = await tx
      .select()
      .from(schema.routeLegs)
      .where(and(eq(schema.routeLegs.id, legId), eq(schema.routeLegs.tripId, tripId)))
      .limit(1);

    if (!leg) {
      throw new AppError(404, "LEG_NOT_FOUND", "Route leg not found");
    }

    await tx
      .update(schema.routeLegs)
      .set({
        travelMode: input.travelMode,
        estimatedMinutes:
          input.estimatedMinutes !== undefined
            ? input.estimatedMinutes
            : leg.estimatedMinutes,
        notes: input.notes !== undefined ? input.notes : leg.notes,
      })
      .where(eq(schema.routeLegs.id, legId));

    const stops = await tx
      .select({ id: schema.routeStops.id, name: schema.routeStops.name })
      .from(schema.routeStops)
      .where(eq(schema.routeStops.tripId, tripId));
    const fromName = stops.find((s) => s.id === leg.fromStopId)?.name ?? "Stop";
    const toName = stops.find((s) => s.id === leg.toStopId)?.name ?? "Stop";

    await bumpTripVersions(tx, tripId, { bumpRoute: true });
    await recordActivity(tx, {
      tripId,
      actorMemberId: member.id,
      actorName: member.displayName,
      action: "LEG_MODE_UPDATED",
      summary: `${member.displayName} changed ${fromName} → ${toName} travel mode to ${input.travelMode}`,
    });
  });

  return loadTripWorkspaceDTO(tripId, auth);
}

export async function upsertLegVariant(
  tripId: string,
  legId: string,
  input: UpsertLegVariantInput,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  if (!isValidUuid(legId)) {
    throw new AppError(400, "INVALID_ID", "Invalid leg ID format");
  }
  const db = getDb();

  await db.transaction(async (tx) => {
    const { trip, member, permissions } = await requireTripAndMember(
      tx,
      tripId,
      auth,
      { requireActiveTrip: true, forUpdate: true },
    );

    if (!permissions.canAddEditRoute) {
      throw new AppError(403, "FORBIDDEN", "Not allowed to edit leg travel modes");
    }

    if (trip.routeVersion !== input.expectedRouteVersion) {
      throw new AppError(
        409,
        "ROUTE_CONFLICT",
        "The route changed while updating parallel travel. Synced latest route.",
        { currentRouteVersion: trip.routeVersion },
      );
    }

    const [leg] = await tx
      .select()
      .from(schema.routeLegs)
      .where(and(eq(schema.routeLegs.id, legId), eq(schema.routeLegs.tripId, tripId)))
      .limit(1);
    if (!leg) {
      throw new AppError(404, "LEG_NOT_FOUND", "Route leg not found");
    }

    const tripMembers = await tx
      .select({ id: schema.tripMembers.id })
      .from(schema.tripMembers)
      .where(eq(schema.tripMembers.tripId, tripId));
    const validMemberIds = new Set(tripMembers.map((m) => m.id));
    const uniqueMemberIds = [...new Set(input.memberIds)];
    for (const mId of uniqueMemberIds) {
      if (!validMemberIds.has(mId)) {
        throw new AppError(400, "INVALID_MEMBER", "Member does not belong to this trip");
      }
    }

    // Reassign members cleanly from any prior variant on this same leg
    await tx
      .delete(schema.routeLegVariantMembers)
      .where(
        and(
          eq(schema.routeLegVariantMembers.legId, legId),
          inArray(schema.routeLegVariantMembers.memberId, uniqueMemberIds),
        ),
      );

    let variantId = input.variantId;
    if (variantId) {
      const [existingVar] = await tx
        .select()
        .from(schema.routeLegVariants)
        .where(
          and(
            eq(schema.routeLegVariants.id, variantId),
            eq(schema.routeLegVariants.legId, legId),
          ),
        )
        .limit(1);
      if (!existingVar) {
        throw new AppError(404, "VARIANT_NOT_FOUND", "Leg variant not found");
      }
      await tx
        .update(schema.routeLegVariants)
        .set({ label: input.label, travelMode: input.travelMode })
        .where(eq(schema.routeLegVariants.id, variantId));
      await tx
        .delete(schema.routeLegVariantMembers)
        .where(eq(schema.routeLegVariantMembers.variantId, variantId));
    } else {
      const [createdVar] = await tx
        .insert(schema.routeLegVariants)
        .values({
          tripId,
          legId,
          label: input.label,
          travelMode: input.travelMode,
        })
        .returning();
      variantId = createdVar.id;
    }

    await tx.insert(schema.routeLegVariantMembers).values(
      uniqueMemberIds.map((memberId) => ({
        variantId: variantId!,
        legId,
        memberId,
      })),
    );

    // Clean up any variant on this leg that was left with zero members after reassignment
    const nonEmptyVariants = await tx
      .selectDistinct({ variantId: schema.routeLegVariantMembers.variantId })
      .from(schema.routeLegVariantMembers)
      .where(eq(schema.routeLegVariantMembers.legId, legId));
    const activeVariantIds = nonEmptyVariants.map((r) => r.variantId);
    if (activeVariantIds.length > 0) {
      await tx
        .delete(schema.routeLegVariants)
        .where(
          and(
            eq(schema.routeLegVariants.legId, legId),
            notInArray(schema.routeLegVariants.id, activeVariantIds),
          ),
        );
    }

    await bumpTripVersions(tx, tripId, { bumpRoute: true });
    await recordActivity(tx, {
      tripId,
      actorMemberId: member.id,
      actorName: member.displayName,
      action: "LEG_VARIANT_SAVED",
      summary: `${member.displayName} added ${input.travelMode} option ("${input.label}") for ${uniqueMemberIds.length} member(s)`,
    });
  });

  return loadTripWorkspaceDTO(tripId, auth);
}

export async function deleteLegVariant(
  tripId: string,
  legId: string,
  variantId: string,
  expectedRouteVersion: number,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  if (!isValidUuid(legId) || !isValidUuid(variantId)) {
    throw new AppError(400, "INVALID_ID", "Invalid leg or variant ID format");
  }
  const db = getDb();

  await db.transaction(async (tx) => {
    const { trip, member, permissions } = await requireTripAndMember(
      tx,
      tripId,
      auth,
      { requireActiveTrip: true, forUpdate: true },
    );

    if (!permissions.canAddEditRoute) {
      throw new AppError(403, "FORBIDDEN", "Not allowed to edit leg travel modes");
    }

    if (trip.routeVersion !== expectedRouteVersion) {
      throw new AppError(
        409,
        "ROUTE_CONFLICT",
        "The route changed while removing parallel travel. Synced latest route.",
        { currentRouteVersion: trip.routeVersion },
      );
    }

    const deleted = await tx
      .delete(schema.routeLegVariants)
      .where(
        and(
          eq(schema.routeLegVariants.id, variantId),
          eq(schema.routeLegVariants.legId, legId),
          eq(schema.routeLegVariants.tripId, tripId),
        ),
      )
      .returning({ id: schema.routeLegVariants.id });

    if (deleted.length === 0) {
      throw new AppError(
        404,
        "VARIANT_NOT_FOUND",
        "Parallel travel option was not found or already removed.",
      );
    }

    await bumpTripVersions(tx, tripId, { bumpRoute: true });
    await recordActivity(tx, {
      tripId,
      actorMemberId: member.id,
      actorName: member.displayName,
      action: "LEG_VARIANT_DELETED",
      summary: `${member.displayName} removed a parallel travel mode option`,
    });
  });

  return loadTripWorkspaceDTO(tripId, auth);
}

export async function getOrGenerateStopGuide(
  tripId: string,
  stopId: string,
  auth: AuthContext,
  clientIp = "unknown",
): Promise<StopGuideDTO> {
  if (!isValidUuid(stopId)) {
    throw new AppError(400, "INVALID_ID", "Invalid stop ID format");
  }
  const db = getDb();
  await requireTripAndMember(db, tripId, auth);

  const stops = await db
    .select()
    .from(schema.routeStops)
    .where(eq(schema.routeStops.tripId, tripId))
    .orderBy(asc(schema.routeStops.orderIndex));

  const stopIdx = stops.findIndex((s) => s.id === stopId);
  if (stopIdx === -1) {
    throw new AppError(404, "STOP_NOT_FOUND", "Stop not found");
  }

  const stop = stops[stopIdx];
  const prevStop = stopIdx > 0 ? stops[stopIdx - 1] : null;
  let incomingMode: TravelMode | null = null;

  if (prevStop) {
    const [leg] = await db
      .select()
      .from(schema.routeLegs)
      .where(
        and(
          eq(schema.routeLegs.tripId, tripId),
          eq(schema.routeLegs.fromStopId, prevStop.id),
          eq(schema.routeLegs.toStopId, stop.id),
        ),
      )
      .limit(1);
    incomingMode = (leg?.travelMode as TravelMode) ?? null;
  }

  const cacheKey = `${stop.name.trim().toLowerCase()}|${prevStop?.name.trim().toLowerCase() ?? "origin"}|${incomingMode ?? "none"}`;
  const [cached] = await db
    .select()
    .from(schema.stopGuidesCache)
    .where(eq(schema.stopGuidesCache.stopKey, cacheKey))
    .limit(1);

  const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
  if (
    cached &&
    cached.source === "gemini" &&
    Date.now() - cached.updatedAt.getTime() < CACHE_TTL_MS
  ) {
    try {
      const parsedRaw = JSON.parse(cached.payloadJson) as Record<string, unknown>;
      const validated = geminiGuidePayloadSchema.safeParse(parsedRaw);
      if (validated.success) {
        return {
          stopId: stop.id,
          stopName: stop.name,
          travelSummary: validated.data.travelSummary,
          placesToVisit: validated.data.placesToVisit,
          localFoods: validated.data.localFoods,
          practicalTips: validated.data.practicalTips,
          source: "gemini",
          generatedAt:
            typeof parsedRaw.generatedAt === "string"
              ? parsedRaw.generatedAt
              : cached.updatedAt.toISOString(),
        };
      }
    } catch {
      // Fall through and regenerate if cached JSON is malformed
    }
  }

  await enforceDistributedRateLimit({
    key: `stop-guide-ip:${clientIp}`,
    limit: 12,
    windowMs: 60_000,
    message: "Too many AI stop guide requests. Please wait a moment and try again.",
  });
  await enforceDistributedRateLimit({
    key: `stop-guide-trip:${tripId}`,
    limit: 20,
    windowMs: 10 * 60_000,
    message: "AI stop guide rate limit reached for this trip. Please try again shortly.",
  });

  const guide = await generateStopGuideWithFallback({
    stopId: stop.id,
    stopName: stop.name,
    previousStopName: prevStop?.name ?? null,
    travelMode: incomingMode,
  });

  if (guide.source === "gemini") {
    try {
      await db
        .insert(schema.stopGuidesCache)
        .values({
          stopKey: cacheKey,
          payloadJson: JSON.stringify(guide),
          source: guide.source,
        })
        .onConflictDoUpdate({
          target: schema.stopGuidesCache.stopKey,
          set: {
            payloadJson: JSON.stringify(guide),
            source: guide.source,
            updatedAt: new Date(),
          },
        });
    } catch {
      // Non-fatal
    }
  }

  return guide;
}
