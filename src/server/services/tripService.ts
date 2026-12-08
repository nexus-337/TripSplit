import { and, count, desc, eq, inArray } from "drizzle-orm";
import type {
  CreateTripInput,
  JoinTripInput,
  UpdateTripInput,
} from "@/contracts/schemas";
import type {
  SyncStatusDTO,
  TripMemberDTO,
  TripWorkspaceDTO,
  UserTripListItemDTO,
} from "@/contracts/types";
import { resolvePermissionsPolicy } from "@/domain/permissions";
import { getDb, schema } from "@/server/db";
import { createDemoRajasthanTrip } from "@/server/db/fixtures/rajasthanDemo";
import { ensureUserAccount } from "./accountService";
import { bumpTripVersions, recordActivity } from "./activityLogger";
import { type AuthContext, requireTripAndMember } from "./authGuard";
import { AppError, isUniqueViolationFor } from "./errors";
import { geocodeStopName } from "./geocodeService";
import { generateInviteCode, pickAvatarColor } from "./helpers";
import { mapMemberRow } from "./mappers";
import { updateTripMember, verifyDemoSwitchMember } from "./memberService";
import { loadTripWorkspaceDTO } from "./tripLoader";

export { createDemoRajasthanTrip, updateTripMember, verifyDemoSwitchMember };

export async function createTrip(
  input: CreateTripInput,
  sessionUserId: string,
): Promise<{ tripId: string; inviteCode: string; secretCode: string }> {
  const db = getDb();

  const [originCoords, destCoords] = await Promise.all([
    input.originLat != null && input.originLng != null
      ? Promise.resolve({ lat: input.originLat, lng: input.originLng })
      : geocodeStopName(input.origin),
    input.destinationLat != null && input.destinationLng != null
      ? Promise.resolve({ lat: input.destinationLat, lng: input.destinationLng })
      : geocodeStopName(input.destination),
  ]);

  const resolvedPolicy = resolvePermissionsPolicy(
    input.permissionPreset,
    input.permissionsPolicy,
  );

  for (let attempt = 0; attempt < 5; attempt++) {
    const inviteCode = generateInviteCode("TRP");
    try {
      return await db.transaction(async (tx) => {
        const [trip] = await tx
          .insert(schema.trips)
          .values({
            name: input.name,
            origin: input.origin,
            destination: input.destination,
            startDate: input.startDate,
            endDate: input.endDate,
            baseCurrency: input.baseCurrency,
            timezone: input.timezone,
            tripType: input.tripType,
            permissionPreset: input.permissionPreset,
            permissionsPolicy: resolvedPolicy,
            budgetMinor: input.budgetMinor ?? null,
            inviteCode,
            status: "ACTIVE",
            isDemo: false,
          })
          .returning();

        const [creator] = await tx
          .insert(schema.tripMembers)
          .values({
            tripId: trip.id,
            userId: sessionUserId,
            displayName: input.creatorName,
            email: input.creatorEmail || null,
            upiId: input.creatorUpiId || null,
            avatarColor: pickAvatarColor(0),
            role: "ADMIN",
            isCreator: true,
            status: "ACTIVE",
            joinedAt: new Date(),
          })
          .returning();

        const stopInputs: Array<typeof schema.routeStops.$inferInsert> = [
          {
            tripId: trip.id,
            name: input.origin,
            stopRole: "ORIGIN",
            legPhase: "OUTBOUND",
            orderIndex: 0,
            lat: originCoords?.lat ?? null,
            lng: originCoords?.lng ?? null,
          },
          {
            tripId: trip.id,
            name: input.destination,
            stopRole: "DESTINATION",
            legPhase: "OUTBOUND",
            orderIndex: 1,
            lat: destCoords?.lat ?? null,
            lng: destCoords?.lng ?? null,
          },
        ];
        if (input.tripType === "ROUND_TRIP") {
          stopInputs.push({
            tripId: trip.id,
            name: input.origin,
            stopRole: "RETURN_HOME",
            legPhase: "RETURN",
            orderIndex: 2,
            lat: originCoords?.lat ?? null,
            lng: originCoords?.lng ?? null,
          });
        }

        const insertedStops = await tx
          .insert(schema.routeStops)
          .values(stopInputs)
          .returning();

        const legInputs: Array<typeof schema.routeLegs.$inferInsert> = [
          {
            tripId: trip.id,
            fromStopId: insertedStops[0].id,
            toStopId: insertedStops[1].id,
            legPhase: "OUTBOUND",
            travelMode: input.initialTravelMode,
          },
        ];
        if (input.tripType === "ROUND_TRIP" && insertedStops[2]) {
          legInputs.push({
            tripId: trip.id,
            fromStopId: insertedStops[1].id,
            toStopId: insertedStops[2].id,
            legPhase: "RETURN",
            travelMode: input.returnTravelMode,
          });
        }
        await tx.insert(schema.routeLegs).values(legInputs);

        const account = await ensureUserAccount(tx, sessionUserId);
        await recordActivity(tx, {
          tripId: trip.id,
          actorMemberId: creator.id,
          actorName: creator.displayName,
          action: "TRIP_CREATED",
          summary: `${creator.displayName} created ${input.tripType === "ROUND_TRIP" ? "round trip" : "trip"} "${trip.name}" (${trip.origin} → ${trip.destination})`,
        });

        return {
          tripId: trip.id,
          inviteCode: trip.inviteCode,
          secretCode: account.secretCode,
        };
      });
    } catch (err) {
      if (attempt < 4 && isUniqueViolationFor(err, "invite_code")) {
        continue;
      }
      throw err;
    }
  }

  throw new AppError(
    500,
    "INVITE_GENERATION_FAILED",
    "Could not allocate a unique invite code",
  );
}

export async function listTripsForSession(
  sessionUserId: string | null,
): Promise<UserTripListItemDTO[]> {
  if (!sessionUserId) return [];
  const db = getDb();

  const memberships = await db
    .select({
      trip: schema.trips,
      member: schema.tripMembers,
    })
    .from(schema.tripMembers)
    .innerJoin(schema.trips, eq(schema.tripMembers.tripId, schema.trips.id))
    .where(eq(schema.tripMembers.userId, sessionUserId))
    .orderBy(desc(schema.trips.createdAt));

  if (memberships.length === 0) return [];

  const tripIds = [...new Set(memberships.map((m) => m.trip.id))];
  const memberCounts = await db
    .select({
      tripId: schema.tripMembers.tripId,
      memberCount: count(schema.tripMembers.id),
    })
    .from(schema.tripMembers)
    .where(inArray(schema.tripMembers.tripId, tripIds))
    .groupBy(schema.tripMembers.tripId);

  const countByTripId = new Map(
    memberCounts.map((row) => [row.tripId, Number(row.memberCount)]),
  );

  return memberships.map((row) => ({
    tripId: row.trip.id,
    name: row.trip.name,
    origin: row.trip.origin,
    destination: row.trip.destination,
    startDate: row.trip.startDate,
    endDate: row.trip.endDate,
    baseCurrency: row.trip.baseCurrency,
    tripType: row.trip.tripType,
    status: row.trip.status,
    inviteCode: row.trip.inviteCode,
    isDemo: row.trip.isDemo,
    memberRole: row.member.role,
    isCreator: row.member.isCreator,
    memberStatus: row.member.status,
    displayName: row.member.displayName,
    memberCount: countByTripId.get(row.trip.id) ?? 1,
  }));
}

export async function getInvitePreview(inviteCode: string) {
  const db = getDb();
  const normalized = inviteCode.trim().toUpperCase();
  const [trip] = await db
    .select()
    .from(schema.trips)
    .where(eq(schema.trips.inviteCode, normalized))
    .limit(1);

  if (!trip) {
    throw new AppError(404, "INVITE_NOT_FOUND", "No trip found for that invite code");
  }

  const [{ memberCount }] = await db
    .select({ memberCount: count(schema.tripMembers.id) })
    .from(schema.tripMembers)
    .where(eq(schema.tripMembers.tripId, trip.id));

  return {
    tripId: trip.id,
    name: trip.name,
    origin: trip.origin,
    destination: trip.destination,
    startDate: trip.startDate,
    endDate: trip.endDate,
    baseCurrency: trip.baseCurrency,
    tripType: trip.tripType,
    status: trip.status,
    isDemo: trip.isDemo,
    memberCount: Number(memberCount),
  };
}

export async function joinTripByInviteCode(
  input: JoinTripInput,
  sessionUserId: string,
): Promise<{
  tripId: string;
  member: TripMemberDTO;
  alreadyMember: boolean;
  secretCode: string;
}> {
  const db = getDb();
  const normalized = input.inviteCode.trim().toUpperCase();

  return db.transaction(async (tx) => {
    const account = await ensureUserAccount(tx, sessionUserId);
    const [trip] = await tx
      .select()
      .from(schema.trips)
      .where(eq(schema.trips.inviteCode, normalized))
      .limit(1)
      .for("update");

    if (!trip) {
      throw new AppError(404, "INVITE_NOT_FOUND", "Invalid invite code");
    }

    const [existing] = await tx
      .select()
      .from(schema.tripMembers)
      .where(
        and(
          eq(schema.tripMembers.tripId, trip.id),
          eq(schema.tripMembers.userId, sessionUserId),
        ),
      )
      .limit(1);

    if (existing) {
      return {
        tripId: trip.id,
        member: mapMemberRow(existing),
        alreadyMember: true,
        secretCode: account.secretCode,
      };
    }

    if (trip.status !== "ACTIVE") {
      throw new AppError(
        400,
        "TRIP_CLOSED",
        "This trip is already closed and no longer accepting new members.",
      );
    }

    const currentMembers = await tx
      .select({ id: schema.tripMembers.id })
      .from(schema.tripMembers)
      .where(eq(schema.tripMembers.tripId, trip.id));

    const [created] = await tx
      .insert(schema.tripMembers)
      .values({
        tripId: trip.id,
        userId: sessionUserId,
        displayName: input.displayName,
        email: input.email || null,
        upiId: input.upiId || null,
        avatarColor: pickAvatarColor(currentMembers.length),
        role: "MEMBER",
        isCreator: false,
        status: "ACTIVE",
        joinedAt: new Date(),
      })
      .onConflictDoNothing()
      .returning();

    if (!created) {
      const [concurrentExisting] = await tx
        .select()
        .from(schema.tripMembers)
        .where(
          and(
            eq(schema.tripMembers.tripId, trip.id),
            eq(schema.tripMembers.userId, sessionUserId),
          ),
        )
        .limit(1);
      if (concurrentExisting) {
        return {
          tripId: trip.id,
          member: mapMemberRow(concurrentExisting),
          alreadyMember: true,
          secretCode: account.secretCode,
        };
      }
      throw new AppError(
        409,
        "JOIN_CONFLICT",
        "Could not join trip due to a concurrent update.",
      );
    }

    await bumpTripVersions(tx, trip.id);
    await recordActivity(tx, {
      tripId: trip.id,
      actorMemberId: created.id,
      actorName: created.displayName,
      action: "MEMBER_JOINED",
      summary: `${created.displayName} joined the trip via invite link`,
    });

    return {
      tripId: trip.id,
      member: mapMemberRow(created),
      alreadyMember: false,
      secretCode: account.secretCode,
    };
  });
}

export async function getTripWorkspace(
  tripId: string,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  return loadTripWorkspaceDTO(tripId, auth);
}

export async function updateTripSettings(
  tripId: string,
  input: UpdateTripInput,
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

    if (!permissions.canEditTripSettings) {
      throw new AppError(
        403,
        "ADMIN_REQUIRED",
        "Only an active Trip Admin can edit trip settings.",
      );
    }

    const wantsPolicyChange =
      input.permissionPreset !== undefined || input.permissionsPolicy !== undefined;
    if (wantsPolicyChange && !permissions.canEditPermissionsPolicy) {
      throw new AppError(
        403,
        "CREATOR_ONLY",
        "Only the Trip Creator can modify the trip permission policy.",
      );
    }

    if (input.baseCurrency && input.baseCurrency !== trip.baseCurrency) {
      const existingExp = await tx
        .select({ id: schema.expenses.id })
        .from(schema.expenses)
        .where(eq(schema.expenses.tripId, tripId))
        .limit(1);
      if (existingExp.length > 0) {
        throw new AppError(
          400,
          "CURRENCY_LOCKED",
          "Base currency cannot be changed after expenses have been logged.",
        );
      }
    }

    const nextStart = input.startDate ?? trip.startDate;
    const nextEnd = input.endDate ?? trip.endDate;
    if (nextEnd < nextStart) {
      throw new AppError(400, "INVALID_DATES", "End date must be on or after start date");
    }

    const nextPreset = input.permissionPreset ?? trip.permissionPreset;
    const nextPolicy = resolvePermissionsPolicy(
      nextPreset,
      input.permissionsPolicy ?? trip.permissionsPolicy,
    );

    await tx
      .update(schema.trips)
      .set({
        name: input.name ?? trip.name,
        startDate: nextStart,
        endDate: nextEnd,
        baseCurrency: input.baseCurrency ?? trip.baseCurrency,
        timezone: input.timezone ?? trip.timezone,
        permissionPreset: nextPreset,
        permissionsPolicy: nextPolicy,
        budgetMinor:
          input.budgetMinor !== undefined ? input.budgetMinor : trip.budgetMinor,
      })
      .where(eq(schema.trips.id, tripId));

    if (input.categoryBudgets !== undefined) {
      await tx
        .delete(schema.categoryBudgets)
        .where(eq(schema.categoryBudgets.tripId, tripId));
      if (input.categoryBudgets.length > 0) {
        await tx.insert(schema.categoryBudgets).values(
          input.categoryBudgets.map((b) => ({
            tripId,
            category: b.category,
            limitMinor: b.limitMinor,
          })),
        );
      }
    }

    await bumpTripVersions(tx, tripId);
    await recordActivity(tx, {
      tripId,
      actorMemberId: member.id,
      actorName: member.displayName,
      action: "TRIP_UPDATED",
      summary: wantsPolicyChange
        ? `${member.displayName} updated trip settings & permissions (${nextPreset})`
        : `${member.displayName} updated trip settings`,
    });
  });

  return loadTripWorkspaceDTO(tripId, auth);
}

export async function closeTrip(
  tripId: string,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  const db = getDb();

  await db.transaction(async (tx) => {
    const { trip, member, permissions } = await requireTripAndMember(
      tx,
      tripId,
      auth,
      { forUpdate: true },
    );
    if (!permissions.canToggleTripStatus) {
      throw new AppError(
        403,
        "ADMIN_REQUIRED",
        "Only an active Trip Admin can close the trip.",
      );
    }
    if (trip.status === "CLOSED") return;

    await tx
      .update(schema.trips)
      .set({ status: "CLOSED", closedAt: new Date() })
      .where(eq(schema.trips.id, tripId));

    await bumpTripVersions(tx, tripId);
    await recordActivity(tx, {
      tripId,
      actorMemberId: member.id,
      actorName: member.displayName,
      action: "TRIP_CLOSED",
      summary: `${member.displayName} closed the trip and finalized settlement`,
    });
  });

  return loadTripWorkspaceDTO(tripId, auth);
}

export async function reopenTrip(
  tripId: string,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  const db = getDb();

  await db.transaction(async (tx) => {
    const { trip, member, permissions } = await requireTripAndMember(
      tx,
      tripId,
      auth,
      { forUpdate: true },
    );
    if (!permissions.canToggleTripStatus) {
      throw new AppError(
        403,
        "ADMIN_REQUIRED",
        "Only an active Trip Admin can reopen the trip.",
      );
    }
    if (trip.status === "ACTIVE") return;

    await tx
      .update(schema.trips)
      .set({ status: "ACTIVE", closedAt: null })
      .where(eq(schema.trips.id, tripId));

    await bumpTripVersions(tx, tripId);
    await recordActivity(tx, {
      tripId,
      actorMemberId: member.id,
      actorName: member.displayName,
      action: "TRIP_REOPENED",
      summary: `${member.displayName} reopened the trip for further edits`,
    });
  });

  return loadTripWorkspaceDTO(tripId, auth);
}

export async function getSyncStatus(
  tripId: string,
  sinceEventVersion: number,
  auth: AuthContext,
): Promise<SyncStatusDTO> {
  const db = getDb();
  const { trip } = await requireTripAndMember(db, tripId, auth);
  return {
    changed: trip.eventVersion > sinceEventVersion,
    eventVersion: trip.eventVersion,
    routeVersion: trip.routeVersion,
  };
}
