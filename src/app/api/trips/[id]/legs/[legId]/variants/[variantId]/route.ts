import { NextResponse } from "next/server";
import { deleteLegVariantSchema } from "@/contracts/schemas";
import {
  handleApiError,
  parseJsonBody,
  readAuthContext,
  requireUuidParam,
} from "@/server/http/routeHandler";
import { deleteLegVariant } from "@/server/services/routeService";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string; legId: string; variantId: string }> },
) {
  try {
    const { id, legId, variantId } = await context.params;
    requireUuidParam(id, "trip ID");
    requireUuidParam(legId, "leg ID");
    requireUuidParam(variantId, "variant ID");
    const auth = await readAuthContext(request, id);
    const input = await parseJsonBody(request, deleteLegVariantSchema);
    const workspace = await deleteLegVariant(
      id,
      legId,
      variantId,
      input.expectedRouteVersion,
      auth,
    );
    return NextResponse.json(workspace);
  } catch (err) {
    return handleApiError(err);
  }
}
