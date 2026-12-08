import { and, eq } from "drizzle-orm";
import { isValidUuid } from "@/contracts/schemas";
import {
  evaluateTripPermissions,
  type EvaluatedTripPermissions,
} from "@/domain/permissions";
import { schema, type TripSplitDb } from "@/server/db";
import { AppError } from "./errors";

export type DbOrTx =
  | TripSplitDb
  | Parameters<Parameters<TripSplitDb["transaction"]>[0]>[0];

export interface AuthContext {
  sessionUserId: string | null;
  demoActorMemberId?: string | null;
}

async function resolveDemoMembership(
  db: DbOrTx,
  tripId: string,
  auth: AuthContext,
): Promise<typeof schema.tripMembers.$inferSelect | undefined> {
  if (!auth.sessionUserId) {
    throw new AppError(
      401,
      "UNAUTHENTICATED",
      "Launch a live demo trip from Home or join with an invite link to continue.",
    );
  }

  const [sessionMember] = await db
    .select()
    .from(schema.tripMembers)
    .where(
      and(
        eq(schema.tripMembers.tripId, tripId),
        eq(schema.tripMembers.userId, auth.sessionUserId),
      ),
    )
    .limit(1);

  if (!sessionMember) {
    throw new AppError(
      403,
      "NOT_A_MEMBER",
      "You do not have access to this demo sandbox. Launch your own demo from Home or join using the invite code.",
    );
  }

  // Only the active sandbox Admin/Creator may preview other member roles via demoActorMemberId
  if (
    sessionMember.role === "ADMIN" &&
    sessionMember.status === "ACTIVE" &&
    auth.demoActorMemberId &&
    isValidUuid(auth.demoActorMemberId)
  ) {
    const [foundDemo] = await db
      .select()
      .from(schema.tripMembers)
      .where(
        and(
          eq(schema.tripMembers.id, auth.demoActorMemberId),
          eq(schema.tripMembers.tripId, tripId),
        ),
      )
      .limit(1);
    if (foundDemo) return foundDemo;
  }

  return sessionMember;
}

/**
 * Loads the trip (optionally row-locked via `forUpdate`) and resolves the caller's membership
 * and evaluated permissions. Throws structured HTTP `AppError`s on missing/unauthorized access.
 */
export async function requireTripAndMember(
  db: DbOrTx,
  tripId: string,
  auth: AuthContext,
  options?: { requireActiveTrip?: boolean; forUpdate?: boolean },
): Promise<{
  trip: typeof schema.trips.$inferSelect;
  member: typeof schema.tripMembers.$inferSelect;
  permissions: EvaluatedTripPermissions;
}> {
  if (!isValidUuid(tripId)) {
    throw new AppError(400, "INVALID_ID", "Invalid trip ID format");
  }

  const tripQuery = db
    .select()
    .from(schema.trips)
    .where(eq(schema.trips.id, tripId))
    .limit(1);
  const [trip] = options?.forUpdate
    ? await tripQuery.for("update")
    : await tripQuery;

  if (!trip) {
    throw new AppError(404, "TRIP_NOT_FOUND", "Trip not found");
  }

  if (options?.requireActiveTrip && trip.status !== "ACTIVE") {
    throw new AppError(
      400,
      "TRIP_CLOSED",
      "This trip is closed. Reopen it as Admin to make edits.",
    );
  }

  let member: typeof schema.tripMembers.$inferSelect | undefined;
  if (trip.isDemo) {
    member = await resolveDemoMembership(db, tripId, auth);
  } else {
    if (!auth.sessionUserId) {
      throw new AppError(
        401,
        "UNAUTHENTICATED",
        "Join this trip with your name or invite link to collaborate.",
      );
    }
    const [found] = await db
      .select()
      .from(schema.tripMembers)
      .where(
        and(
          eq(schema.tripMembers.tripId, tripId),
          eq(schema.tripMembers.userId, auth.sessionUserId),
        ),
      )
      .limit(1);
    member = found;
  }

  if (!member) {
    throw new AppError(
      403,
      "NOT_A_MEMBER",
      "You are not a member of this trip yet. Join using the invite code.",
    );
  }

  const permissions = evaluateTripPermissions({
    tripStatus: trip.status,
    preset: trip.permissionPreset,
    policy: trip.permissionsPolicy,
    member: {
      id: member.id,
      role: member.role,
      isCreator: member.isCreator,
      status: member.status,
    },
  });

  return { trip, member, permissions };
}
