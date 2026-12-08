import { NextResponse } from "next/server";
import { recordSettlementSchema } from "@/contracts/schemas";
import { parseJsonBody, withTripRoute } from "@/server/http/routeHandler";
import { recordSettlementPayment } from "@/server/services/settlementService";

export const dynamic = "force-dynamic";

export const POST = withTripRoute(async ({ request, params, auth }) => {
  const input = await parseJsonBody(request, recordSettlementSchema);
  const workspace = await recordSettlementPayment(params.id, input, auth);
  return NextResponse.json(workspace, { status: 201 });
});
