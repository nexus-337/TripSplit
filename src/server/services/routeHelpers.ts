import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import type { RouteLegPlan } from "@/domain/route";
import { getDb, schema } from "@/server/db";
import { type AuthContext, type DbOrTx, requireTripAndMember } from "./authGuard";
import { AppError } from "./errors";

export function assertRouteVersion(
  actualVersion: number,
  expectedVersion: number,
  message = "The route changed while you were editing. Synced latest route.",
): void {
  if (actualVersion !== expectedVersion) {
    throw new AppError(409, "ROUTE_CONFLICT", message, {
      currentRouteVersion: actualVersion,
    });
  }
}

export async function preflightRouteEdit(
  tripId: string,
  auth: AuthContext,
  expectedRouteVersion?: number,
) {
  const db = getDb();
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
  if (expectedRouteVersion !== undefined) {
    assertRouteVersion(preflight.trip.routeVersion, expectedRouteVersion);
  }
  return preflight;
}

/**
 * Bulk two-phase order update using 2 SQL queries inside the ACID transaction
 * instead of 2N per-stop round trips, preserving UNIQUE(trip_id, order_index).
 */
export async function applyStopOrderBulkTwoPhase(
  tx: DbOrTx,
  tripId: string,
  orderedStops: Array<{ id: string; orderIndex: number; stopRole: string; legPhase: string }>,
): Promise<void> {
  if (orderedStops.length === 0) return;

  await tx
    .update(schema.routeStops)
    .set({ orderIndex: sql`-(ABS(${schema.routeStops.orderIndex}) + 10000)` })
    .where(eq(schema.routeStops.tripId, tripId));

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
 * Diff-updates `route_legs` in batched SQL statements so untouched `(fromStopId, toStopId)`
 * rows keep their primary keys and attached `route_leg_variants` intact.
 */
export async function syncRouteLegsDiff(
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

  const outboundIdsToUpdate: string[] = [];
  const returnIdsToUpdate: string[] = [];
  const legsToInsert: Array<typeof schema.routeLegs.$inferInsert> = [];

  for (const leg of plannedLegs) {
    const existing = existingByPair.get(`${leg.fromStopId}->${leg.toStopId}`);
    if (existing) {
      if (existing.legPhase !== leg.legPhase) {
        if (leg.legPhase === "RETURN") returnIdsToUpdate.push(existing.id);
        else outboundIdsToUpdate.push(existing.id);
      }
    } else {
      legsToInsert.push({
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

  if (outboundIdsToUpdate.length > 0) {
    await tx
      .update(schema.routeLegs)
      .set({ legPhase: "OUTBOUND" })
      .where(inArray(schema.routeLegs.id, outboundIdsToUpdate));
  }
  if (returnIdsToUpdate.length > 0) {
    await tx
      .update(schema.routeLegs)
      .set({ legPhase: "RETURN" })
      .where(inArray(schema.routeLegs.id, returnIdsToUpdate));
  }
  if (legsToInsert.length > 0) {
    await tx.insert(schema.routeLegs).values(legsToInsert);
  }

  return { droppedVariantsOnDeletedLegs };
}

export async function assertNoMembersBoundToStops(
  tx: DbOrTx,
  tripId: string,
  stopIdsToRemove: string[],
  stopNameById: Map<string, string>,
): Promise<void> {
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

export async function assertMembersEntryExitOrderValid(
  tx: DbOrTx,
  tripId: string,
  orderedStops: Array<{ id: string; orderIndex: number }>,
): Promise<void> {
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

export async function syncTripOriginAndDestination(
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
