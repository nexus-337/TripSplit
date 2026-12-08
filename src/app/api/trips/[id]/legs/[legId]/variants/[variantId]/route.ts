import { NextResponse } from "next/server";
import { deleteLegVariantSchema } from "@/contracts/schemas";
import { parseDeletePayload, withTripRoute } from "@/server/http/routeHandler";
import { deleteLegVariant } from "@/server/services/legService";

export const dynamic = "force-dynamic";

export const DELETE = withTripRoute<{
  id: string;
  legId: string;
  variantId: string;
}>(
  async ({ request, params, auth }) => {
    const input = await parseDeletePayload(request, deleteLegVariantSchema);
    const workspace = await deleteLegVariant(
      params.id,
      params.legId,
      params.variantId,
      input.expectedRouteVersion,
      auth,
    );
    return NextResponse.json(workspace);
  },
  ["legId", "variantId"],
);
