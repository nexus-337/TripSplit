import type { SendTripMessageInput } from "@/contracts/schemas";
import type {
  MemberRole,
  MemberStatus,
  SendMessageResponseDTO,
} from "@/contracts/types";
import { getDb, schema } from "@/server/db";
import { enforceDistributedRateLimit } from "@/server/http/rateLimit";
import { AppError } from "./errors";
import {
  type AuthContext,
  bumpTripVersions,
  requireTripAndMember,
} from "./helpers";

export async function sendTripMessage(
  tripId: string,
  input: SendTripMessageInput,
  auth: AuthContext,
): Promise<SendMessageResponseDTO> {
  const db = getDb();
  const { member, permissions } = await requireTripAndMember(db, tripId, auth);

  if (!permissions.canSendMessage) {
    throw new AppError(
      403,
      "FORBIDDEN",
      "Only trip members can post messages in this group chat.",
    );
  }

  await enforceDistributedRateLimit({
    key: `chat:${tripId}:${member.id}`,
    limit: 30,
    windowMs: 60_000,
    message: "You are sending messages too quickly. Please wait a moment.",
  });

  return db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(schema.tripMessages)
      .values({
        tripId,
        senderMemberId: member.id,
        body: input.body,
      })
      .returning();

    const { eventVersion } = await bumpTripVersions(tx, tripId);

    return {
      message: {
        id: inserted.id,
        tripId: inserted.tripId,
        senderMemberId: inserted.senderMemberId,
        senderName: member.displayName,
        senderAvatarColor: member.avatarColor,
        senderRole: member.role as MemberRole,
        senderIsCreator: member.isCreator,
        senderStatus: member.status as MemberStatus,
        body: inserted.body,
        createdAt: inserted.createdAt.toISOString(),
      },
      eventVersion,
    };
  });
}
