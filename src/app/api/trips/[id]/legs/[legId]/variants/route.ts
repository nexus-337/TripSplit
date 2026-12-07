import { NextResponse } from "next/server";
import { upsertLegVariantSchema } from "@/contracts/schemas";
import {
  handleApiError,
  parseJsonBody,
  readAuthContext,
  requireUuidParam,
} from "@/server/http/routeHandler";
import { upsertLegVariant } from "@/server/services/routeService";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; legId: string }> },
) {
  try {
    const { id, legId } = await context.params;
    requireUuidParam(id, "trip ID");
    requireUuidParam(legId, "leg ID");
    const auth = await readAuthContext(request, id);
    const input = await parseJsonBody(request, upsertLegVariantSchema);
    const workspace = await upsertLegVariant(id, legId, input, auth);
    return NextResponse.json(workspace);
  } catch (err) {
    return handleApiError(err);
  }
}
