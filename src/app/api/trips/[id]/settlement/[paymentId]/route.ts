import { NextResponse } from "next/server";
import {
  handleApiError,
  readAuthContext,
  requireUuidParam,
} from "@/server/http/routeHandler";
import { voidSettlementPayment } from "@/server/services/settlementService";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string; paymentId: string }> },
) {
  try {
    const { id, paymentId } = await context.params;
    requireUuidParam(id, "trip ID");
    requireUuidParam(paymentId, "payment ID");
    const auth = await readAuthContext(request, id);
    const workspace = await voidSettlementPayment(id, paymentId, auth);
    return NextResponse.json(workspace);
  } catch (err) {
    return handleApiError(err);
  }
}
