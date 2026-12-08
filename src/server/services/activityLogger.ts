import { eq, sql } from "drizzle-orm";
import type { ActivityLogMetadata } from "@/contracts/types";
import { schema } from "@/server/db";
import type { DbOrTx } from "./authGuard";
import { AppError } from "./errors";

export async function bumpTripVersions(
  tx: DbOrTx,
  tripId: string,
  options?: { bumpRoute?: boolean },
): Promise<{ eventVersion: number; routeVersion: number }> {
  const updates = options?.bumpRoute
    ? {
        eventVersion: sql`${schema.trips.eventVersion} + 1`,
        routeVersion: sql`${schema.trips.routeVersion} + 1`,
      }
    : {
        eventVersion: sql`${schema.trips.eventVersion} + 1`,
      };

  const [updated] = await tx
    .update(schema.trips)
    .set(updates)
    .where(eq(schema.trips.id, tripId))
    .returning({
      eventVersion: schema.trips.eventVersion,
      routeVersion: schema.trips.routeVersion,
    });

  if (!updated) {
    throw new AppError(404, "TRIP_NOT_FOUND", "Trip not found");
  }
  return updated;
}

export async function recordActivity(
  tx: DbOrTx,
  params: {
    tripId: string;
    actorMemberId: string | null;
    actorName: string;
    action: string;
    summary: string;
    involvedMemberIds?: string[] | null;
    metadata?: ActivityLogMetadata | null;
  },
): Promise<void> {
  await tx.insert(schema.activityLogs).values({
    tripId: params.tripId,
    actorMemberId: params.actorMemberId,
    actorName: params.actorName,
    action: params.action,
    summary: params.summary,
    involvedMemberIds: params.involvedMemberIds
      ? [...new Set(params.involvedMemberIds)]
      : null,
    metadata: params.metadata ?? null,
  });
}
