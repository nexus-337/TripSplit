import { NextResponse } from "next/server";
import { withTripRoute } from "@/server/http/routeHandler";
import { voidSettlementPayment } from "@/server/services/settlementService";

export const dynamic = "force-dynamic";

export const DELETE = withTripRoute<{ id: string; paymentId: string }>(
  async ({ params, auth }) => {
    const workspace = await voidSettlementPayment(params.id, params.paymentId, auth);
    return NextResponse.json(workspace);
  },
  ["paymentId"],
);
