import { NextResponse } from "next/server";
import { updateLegSchema } from "@/contracts/schemas";
import {
  handleApiError,
  parseJsonBody,
  readAuthContext,
  requireUuidParam,
} from "@/server/http/routeHandler";
import { updateLeg } from "@/server/services/routeService";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; legId: string }> },
) {
  try {
    const { id, legId } = await context.params;
    requireUuidParam(id, "trip ID");
    requireUuidParam(legId, "leg ID");
    const auth = await readAuthContext(request, id);
    const input = await parseJsonBody(request, updateLegSchema);
    const workspace = await updateLeg(id, legId, input, auth);
    return NextResponse.json(workspace);
  } catch (err) {
    return handleApiError(err);
  }
}
