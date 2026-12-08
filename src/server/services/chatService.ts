import type { SendTripMessageInput } from "@/contracts/schemas";
import type { TripWorkspaceDTO } from "@/contracts/types";
import { getDb, schema } from "@/server/db";
import { enforceRateLimit } from "@/server/http/rateLimit";
import { AppError } from "./errors";
import {
  type AuthContext,
  bumpTripVersions,
  loadTripWorkspaceDTO,
  requireTripAndMember,
} from "./helpers";

export async function sendTripMessage(
  tripId: string,
  input: SendTripMessageInput,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  const db = getDb();

  await db.transaction(async (tx) => {
    const { member, permissions } = await requireTripAndMember(tx, tripId, auth, {
      forUpdate: true,
    });

    if (!permissions.canSendMessage) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Only trip members can post messages in this group chat.",
      );
    }

    enforceRateLimit({
      key: `chat:${tripId}:${member.id}`,
      limit: 30,
      windowMs: 60_000,
      message: "You are sending messages too quickly. Please wait a moment.",
    });

    await tx.insert(schema.tripMessages).values({
      tripId,
      senderMemberId: member.id,
      body: input.body,
    });

    await bumpTripVersions(tx, tripId);
  });

  return loadTripWorkspaceDTO(tripId, auth);
}
