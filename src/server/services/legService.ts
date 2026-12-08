import { and, eq, inArray, notInArray } from "drizzle-orm";
import {
  isValidUuid,
  type UpdateLegInput,
  type UpsertLegVariantInput,
} from "@/contracts/schemas";
import type { TripWorkspaceDTO } from "@/contracts/types";
import { getDb, schema } from "@/server/db";
import { bumpTripVersions, recordActivity } from "./activityLogger";
import { type AuthContext, requireTripAndMember } from "./authGuard";
import { AppError } from "./errors";
import { assertRouteVersion } from "./routeHelpers";
import { loadTripWorkspaceDTO } from "./tripLoader";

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
    assertRouteVersion(
      trip.routeVersion,
      input.expectedRouteVersion,
      "The route changed while you were updating transport mode. Synced latest route.",
    );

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
    assertRouteVersion(
      trip.routeVersion,
      input.expectedRouteVersion,
      "The route changed while updating parallel travel. Synced latest route.",
    );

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

    const isUpdate = Boolean(input.variantId);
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
      summary: `${member.displayName} ${isUpdate ? "updated" : "added"} ${input.travelMode} option ("${input.label}") for ${uniqueMemberIds.length} member(s)`,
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
    assertRouteVersion(
      trip.routeVersion,
      expectedRouteVersion,
      "The route changed while removing parallel travel. Synced latest route.",
    );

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
