import { NextResponse } from "next/server";
import { sendTripMessageSchema } from "@/contracts/schemas";
import {
  handleApiError,
  parseJsonBody,
  readAuthContext,
  requireUuidParam,
} from "@/server/http/routeHandler";
import { sendTripMessage } from "@/server/services/chatService";
import { loadTripMessagesSnapshot } from "@/server/services/helpers";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    requireUuidParam(id, "trip ID");
    const auth = await readAuthContext(request, id);
    const messages = await loadTripMessagesSnapshot(id, auth);
    return NextResponse.json({ messages });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    requireUuidParam(id, "trip ID");
    const auth = await readAuthContext(request, id);
    const input = await parseJsonBody(request, sendTripMessageSchema);
    const result = await sendTripMessage(id, input, auth);
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
