import { NextResponse } from "next/server";
import { sendTripMessageSchema } from "@/contracts/schemas";
import { parseJsonBody, withTripRoute } from "@/server/http/routeHandler";
import { sendTripMessage } from "@/server/services/chatService";
import { loadTripMessagesSnapshot } from "@/server/services/tripLoader";

export const dynamic = "force-dynamic";

export const GET = withTripRoute(async ({ params, auth }) => {
  const messages = await loadTripMessagesSnapshot(params.id, auth);
  return NextResponse.json({ messages });
});

export const POST = withTripRoute(async ({ request, params, auth }) => {
  const input = await parseJsonBody(request, sendTripMessageSchema);
  const result = await sendTripMessage(params.id, input, auth);
  return NextResponse.json(result, { status: 201 });
});
