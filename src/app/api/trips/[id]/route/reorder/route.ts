import { NextResponse } from "next/server";
import { reorderRouteSchema } from "@/contracts/schemas";
import { parseJsonBody, withTripRoute } from "@/server/http/routeHandler";
import { reorderRoute } from "@/server/services/routeTopologyService";

export const dynamic = "force-dynamic";

export const PUT = withTripRoute(async ({ request, params, auth }) => {
  const input = await parseJsonBody(request, reorderRouteSchema);
  const workspace = await reorderRoute(params.id, input, auth);
  return NextResponse.json(workspace);
});
