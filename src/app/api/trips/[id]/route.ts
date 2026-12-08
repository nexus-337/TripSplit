import { NextResponse } from "next/server";
import { updateTripSchema } from "@/contracts/schemas";
import { parseJsonBody, withTripRoute } from "@/server/http/routeHandler";
import {
  getTripWorkspace,
  updateTripSettings,
} from "@/server/services/tripService";

export const dynamic = "force-dynamic";

export const GET = withTripRoute(async ({ params, auth }) => {
  const workspace = await getTripWorkspace(params.id, auth);
  return NextResponse.json(workspace);
});

export const PATCH = withTripRoute(async ({ request, params, auth }) => {
  const input = await parseJsonBody(request, updateTripSchema);
  const workspace = await updateTripSettings(params.id, input, auth);
  return NextResponse.json(workspace);
});
