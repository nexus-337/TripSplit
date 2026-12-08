import { and, asc, eq } from "drizzle-orm";
import {
  isValidUuid,
  type CreateStopInput,
  type DeleteStopInput,
  type UpdateStopInput,
} from "@/contracts/schemas";
import type { TripWorkspaceDTO } from "@/contracts/types";
import {
  computeDurationMinutes,
  planStopDeletion,
  planStopInsertion,
} from "@/domain/route";
import { getDb, schema } from "@/server/db";
import { bumpTripVersions, recordActivity } from "./activityLogger";
import { type AuthContext, requireTripAndMember } from "./authGuard";
import { AppError } from "./errors";
import { geocodeStopName } from "./geocodeService";
import {
  applyStopOrderBulkTwoPhase,
  assertNoMembersBoundToStops,
  assertRouteVersion,
  preflightRouteEdit,
  syncRouteLegsDiff,
  syncTripOriginAndDestination,
} from "./routeHelpers";
import { loadTripWorkspaceDTO } from "./tripLoader";

export async function addOrInsertStop(
  tripId: string,
  input: CreateStopInput,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  await preflightRouteEdit(tripId, auth, input.expectedRouteVersion);

  const coords =
    input.lat != null && input.lng != null
      ? { lat: input.lat, lng: input.lng }
      : await geocodeStopName(input.name);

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
        "Your trip permission policy restricts adding or editing stops to Trip Admins.",
      );
    }
    assertRouteVersion(trip.routeVersion, input.expectedRouteVersion);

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
        tripType: trip.tripType,
        existingStops: existingStops.map((s) => ({
          id: s.id,
          legPhase: s.legPhase,
          stopRole: s.stopRole,
        })),
        existingLegs: existingLegs.map((l) => ({
          fromStopId: l.fromStopId,
          toStopId: l.toStopId,
          legPhase: l.legPhase,
          travelMode: l.travelMode,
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

  await preflightRouteEdit(tripId, auth);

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

  const renameWithoutCoords =
    Boolean(input.name && input.name !== existingStop.name) &&
    input.lat == null &&
    input.lng == null;

  let coords: { lat: number | null; lng: number | null } = {
    lat: input.lat !== undefined ? input.lat : existingStop.lat,
    lng: input.lng !== undefined ? input.lng : existingStop.lng,
  };
  if (renameWithoutCoords && input.name) {
    coords = (await geocodeStopName(input.name)) ?? { lat: null, lng: null };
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

    if (nextArrival && nextDeparture && nextDeparture.getTime() < nextArrival.getTime()) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Departure time cannot be earlier than arrival time",
      );
    }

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
    assertRouteVersion(trip.routeVersion, input.expectedRouteVersion);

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

    const target = existingStops.find((s) => s.id === stopId);
    if (!target) {
      throw new AppError(404, "STOP_NOT_FOUND", "Stop not found");
    }

    let planned;
    try {
      planned = planStopDeletion({
        tripType: trip.tripType,
        existingStops: existingStops.map((s) => ({
          id: s.id,
          legPhase: s.legPhase,
          stopRole: s.stopRole,
        })),
        existingLegs: existingLegs.map((l) => ({
          fromStopId: l.fromStopId,
          toStopId: l.toStopId,
          legPhase: l.legPhase,
          travelMode: l.travelMode,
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
