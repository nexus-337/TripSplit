import { NextResponse } from "next/server";
import { updateLegSchema } from "@/contracts/schemas";
import { parseJsonBody, withTripRoute } from "@/server/http/routeHandler";
import { updateLeg } from "@/server/services/legService";

export const dynamic = "force-dynamic";

export const PATCH = withTripRoute<{ id: string; legId: string }>(
  async ({ request, params, auth }) => {
    const input = await parseJsonBody(request, updateLegSchema);
    const workspace = await updateLeg(params.id, params.legId, input, auth);
    return NextResponse.json(workspace);
  },
  ["legId"],
);
