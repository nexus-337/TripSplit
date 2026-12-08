import { and, eq, ne } from "drizzle-orm";
import { isValidUuid, type UpdateMemberInput } from "@/contracts/schemas";
import type { TripMemberDTO, TripWorkspaceDTO } from "@/contracts/types";
import type { EvaluatedTripPermissions } from "@/domain/permissions";
import { getDb, schema } from "@/server/db";
import { bumpTripVersions, recordActivity } from "./activityLogger";
import { type AuthContext, type DbOrTx, requireTripAndMember } from "./authGuard";
import { AppError } from "./errors";
import { mapMemberRow } from "./mappers";
import { loadTripWorkspaceDTO } from "./tripLoader";

function assertMemberUpdatePermissions(params: {
  tripStatus: string;
  isSelf: boolean;
  isEffectiveAdmin: boolean;
  target: typeof schema.tripMembers.$inferSelect;
  input: UpdateMemberInput;
}): void {
  const { tripStatus, isSelf, isEffectiveAdmin, target, input } = params;

  if (!isSelf && !isEffectiveAdmin) {
    throw new AppError(
      403,
      "ADMIN_REQUIRED",
      "Only an active Trip Admin can edit other members.",
    );
  }

  const wantsParticipationOrRoleMutation =
    input.role !== undefined ||
    input.status !== undefined ||
    input.joinedAt !== undefined ||
    input.leftAt !== undefined ||
    input.entryStopId !== undefined ||
    input.exitStopId !== undefined;

  if (tripStatus !== "ACTIVE" && wantsParticipationOrRoleMutation) {
    throw new AppError(
      400,
      "TRIP_CLOSED",
      "This trip is closed. Reopen it as Admin before changing roles, participation status, or stop windows.",
    );
  }

  if (isEffectiveAdmin) return;

  const wantsSelfLeave = isSelf && input.status === "LEFT";
  const adminOnlyBlocked =
    input.role !== undefined ||
    input.joinedAt !== undefined ||
    input.entryStopId !== undefined ||
    input.status === "ACTIVE";

  if (adminOnlyBlocked) {
    throw new AppError(
      403,
      "ADMIN_REQUIRED",
      "Only an active Trip Admin can change roles, join windows, or reactivate members.",
    );
  }

  if (
    (input.leftAt !== undefined || input.exitStopId !== undefined) &&
    !wantsSelfLeave
  ) {
    throw new AppError(
      403,
      "ADMIN_REQUIRED",
      "Only an active Trip Admin can edit exit bounds without leaving.",
    );
  }

  if (wantsSelfLeave && target.status === "LEFT") {
    throw new AppError(400, "ALREADY_LEFT", "You have already left this trip.");
  }
}

async function assertCreatorAndAdminInvariants(params: {
  tx: DbOrTx;
  tripId: string;
  target: typeof schema.tripMembers.$inferSelect;
  input: UpdateMemberInput;
}): Promise<void> {
  const { tx, tripId, target, input } = params;

  if (target.isCreator) {
    if (input.role === "MEMBER") {
      throw new AppError(
        403,
        "CREATOR_IMMUTABLE",
        "The Trip Creator cannot be demoted from Admin.",
      );
    }
    if (input.status === "LEFT") {
      throw new AppError(
        403,
        "CREATOR_IMMUTABLE",
        "The Trip Creator cannot be marked as Left.",
      );
    }
  }

  if (input.role === "MEMBER" && target.role === "ADMIN") {
    const otherAdmins = await tx
      .select({ id: schema.tripMembers.id })
      .from(schema.tripMembers)
      .where(
        and(
          eq(schema.tripMembers.tripId, tripId),
          eq(schema.tripMembers.role, "ADMIN"),
          eq(schema.tripMembers.status, "ACTIVE"),
          ne(schema.tripMembers.id, target.id),
        ),
      );
    if (otherAdmins.length === 0) {
      throw new AppError(
        400,
        "LAST_ADMIN",
        "Cannot demote the only remaining Trip Admin.",
      );
    }
  }
}

async function validateMemberStopBounds(params: {
  tx: DbOrTx;
  tripId: string;
  nextEntryStopId: string | null;
  nextExitStopId: string | null;
}): Promise<void> {
  const { tx, tripId, nextEntryStopId, nextExitStopId } = params;
  if (!nextEntryStopId && !nextExitStopId) return;

  const stops = await tx
    .select({ id: schema.routeStops.id, orderIndex: schema.routeStops.orderIndex })
    .from(schema.routeStops)
    .where(eq(schema.routeStops.tripId, tripId));
  const orderById = new Map(stops.map((s) => [s.id, s.orderIndex]));

  if (nextEntryStopId && !orderById.has(nextEntryStopId)) {
    throw new AppError(400, "INVALID_STOP", "Entry stop does not belong to this trip");
  }
  if (nextExitStopId && !orderById.has(nextExitStopId)) {
    throw new AppError(400, "INVALID_STOP", "Exit stop does not belong to this trip");
  }
  if (nextEntryStopId && nextExitStopId) {
    const entryOrder = orderById.get(nextEntryStopId)!;
    const exitOrder = orderById.get(nextExitStopId)!;
    if (exitOrder < entryOrder) {
      throw new AppError(
        400,
        "INVALID_STOP_RANGE",
        "Exit stop cannot be earlier in the route than entry stop.",
      );
    }
  }
}

function resolveParticipationDates(
  target: typeof schema.tripMembers.$inferSelect,
  input: UpdateMemberInput,
): { nextStatus: "ACTIVE" | "LEFT"; nextJoinedAt: Date; nextLeftAt: Date | null } {
  const nextStatus = input.status ?? target.status;
  let nextLeftAt: Date | null;
  if (nextStatus === "ACTIVE") {
    nextLeftAt = null;
  } else {
    if (input.leftAt === null) {
      throw new AppError(
        400,
        "INVALID_MEMBER_DATES",
        "Members marked as LEFT must have a leave timestamp.",
      );
    }
    nextLeftAt =
      input.leftAt !== undefined
        ? new Date(input.leftAt)
        : (target.leftAt ?? new Date());
  }

  const nextJoinedAt = input.joinedAt ? new Date(input.joinedAt) : target.joinedAt;
  if (nextLeftAt && nextLeftAt.getTime() < nextJoinedAt.getTime()) {
    throw new AppError(
      400,
      "INVALID_MEMBER_DATES",
      "Exit timestamp cannot be earlier than join timestamp.",
    );
  }

  return { nextStatus, nextJoinedAt, nextLeftAt };
}

function buildMemberUpdateSummary(params: {
  actorName: string;
  targetName: string;
  targetPrevStatus: string;
  targetPrevRole: string;
  isSelf: boolean;
  input: UpdateMemberInput;
}): string {
  const { actorName, targetName, targetPrevStatus, targetPrevRole, isSelf, input } =
    params;
  if (input.status === "LEFT" && targetPrevStatus !== "LEFT") {
    return isSelf
      ? `${targetName} left the trip early (excluded from subsequent expenses)`
      : `${actorName} marked ${targetName} as left (excluded from subsequent expenses)`;
  }
  if (input.status === "ACTIVE" && targetPrevStatus === "LEFT") {
    return `${actorName} marked ${targetName} active again`;
  }
  if (input.role && input.role !== targetPrevRole) {
    return `${actorName} changed ${targetName}'s role to ${input.role}`;
  }
  return `${actorName} updated ${targetName}'s profile`;
}

export async function updateTripMember(
  tripId: string,
  targetMemberId: string,
  input: UpdateMemberInput,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  if (!isValidUuid(targetMemberId)) {
    throw new AppError(400, "INVALID_ID", "Invalid member ID format");
  }
  const db = getDb();

  await db.transaction(async (tx) => {
    const {
      trip,
      member: actor,
      permissions,
    }: {
      trip: typeof schema.trips.$inferSelect;
      member: typeof schema.tripMembers.$inferSelect;
      permissions: EvaluatedTripPermissions;
    } = await requireTripAndMember(tx, tripId, auth, { forUpdate: true });

    const isSelf = actor.id === targetMemberId;

    const [target] = await tx
      .select()
      .from(schema.tripMembers)
      .where(
        and(
          eq(schema.tripMembers.id, targetMemberId),
          eq(schema.tripMembers.tripId, tripId),
        ),
      )
      .limit(1);

    if (!target) {
      throw new AppError(404, "MEMBER_NOT_FOUND", "Trip member not found");
    }

    assertMemberUpdatePermissions({
      tripStatus: trip.status,
      isSelf,
      isEffectiveAdmin: permissions.isEffectiveAdmin,
      target,
      input,
    });
    await assertCreatorAndAdminInvariants({ tx, tripId, target, input });

    const nextEntryStopId =
      input.entryStopId !== undefined ? input.entryStopId : target.entryStopId;
    const nextExitStopId =
      input.exitStopId !== undefined ? input.exitStopId : target.exitStopId;
    await validateMemberStopBounds({
      tx,
      tripId,
      nextEntryStopId,
      nextExitStopId,
    });

    const { nextStatus, nextJoinedAt, nextLeftAt } = resolveParticipationDates(
      target,
      input,
    );

    await tx
      .update(schema.tripMembers)
      .set({
        displayName: input.displayName ?? target.displayName,
        role: input.role ?? target.role,
        status: nextStatus,
        joinedAt: nextJoinedAt,
        leftAt: nextLeftAt,
        entryStopId: nextEntryStopId,
        exitStopId: nextExitStopId,
        upiId: input.upiId !== undefined ? input.upiId?.trim() || null : target.upiId,
      })
      .where(eq(schema.tripMembers.id, targetMemberId));

    await bumpTripVersions(tx, tripId);
    await recordActivity(tx, {
      tripId,
      actorMemberId: actor.id,
      actorName: actor.displayName,
      action: "MEMBER_UPDATED",
      summary: buildMemberUpdateSummary({
        actorName: actor.displayName,
        targetName: target.displayName,
        targetPrevStatus: target.status,
        targetPrevRole: target.role,
        isSelf,
        input,
      }),
    });
  });

  return loadTripWorkspaceDTO(tripId, auth);
}

export async function verifyDemoSwitchMember(
  tripId: string,
  memberId: string,
  auth: AuthContext,
): Promise<TripMemberDTO> {
  if (!isValidUuid(tripId) || !isValidUuid(memberId)) {
    throw new AppError(400, "INVALID_ID", "Invalid trip or member ID format");
  }
  const db = getDb();
  const { trip, member: sessionOwner } = await requireTripAndMember(db, tripId, {
    sessionUserId: auth.sessionUserId,
    demoActorMemberId: null,
  });

  if (!trip.isDemo) {
    throw new AppError(
      403,
      "DEMO_ONLY",
      "Role switching is strictly limited to demo sandbox trips.",
    );
  }
  if (sessionOwner.role !== "ADMIN" || sessionOwner.status !== "ACTIVE") {
    throw new AppError(
      403,
      "ADMIN_REQUIRED",
      "Only an active demo sandbox owner can switch demo member views.",
    );
  }

  const [member] = await db
    .select()
    .from(schema.tripMembers)
    .where(
      and(
        eq(schema.tripMembers.id, memberId),
        eq(schema.tripMembers.tripId, tripId),
      ),
    )
    .limit(1);

  if (!member) {
    throw new AppError(404, "MEMBER_NOT_FOUND", "Demo member not found");
  }

  return mapMemberRow(member);
}
