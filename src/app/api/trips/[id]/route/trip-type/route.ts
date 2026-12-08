import { NextResponse } from "next/server";
import { convertTripTypeSchema } from "@/contracts/schemas";
import { parseJsonBody, withTripRoute } from "@/server/http/routeHandler";
import { convertTripType } from "@/server/services/routeTopologyService";

export const dynamic = "force-dynamic";

export const POST = withTripRoute(async ({ request, params, auth }) => {
  const input = await parseJsonBody(request, convertTripTypeSchema);
  const workspace = await convertTripType(params.id, input, auth);
  return NextResponse.json(workspace);
});
