import { NextResponse } from "next/server";
import { createStopSchema } from "@/contracts/schemas";
import { parseJsonBody, withTripRoute } from "@/server/http/routeHandler";
import { addOrInsertStop } from "@/server/services/stopService";

export const dynamic = "force-dynamic";

export const POST = withTripRoute(async ({ request, params, auth }) => {
  const input = await parseJsonBody(request, createStopSchema);
  const workspace = await addOrInsertStop(params.id, input, auth);
  return NextResponse.json(workspace, { status: 201 });
});
