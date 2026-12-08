import { NextResponse } from "next/server";
import { upsertLegVariantSchema } from "@/contracts/schemas";
import { parseJsonBody, withTripRoute } from "@/server/http/routeHandler";
import { upsertLegVariant } from "@/server/services/legService";

export const dynamic = "force-dynamic";

export const POST = withTripRoute<{ id: string; legId: string }>(
  async ({ request, params, auth }) => {
    const input = await parseJsonBody(request, upsertLegVariantSchema);
    const workspace = await upsertLegVariant(params.id, params.legId, input, auth);
    return NextResponse.json(workspace);
  },
  ["legId"],
);
