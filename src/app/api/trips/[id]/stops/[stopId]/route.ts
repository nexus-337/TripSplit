import { NextResponse } from "next/server";
import { deleteStopSchema, updateStopSchema } from "@/contracts/schemas";
import {
  handleApiError,
  parseJsonBody,
  readAuthContext,
  requireUuidParam,
} from "@/server/http/routeHandler";
import { deleteStop, updateStop } from "@/server/services/routeService";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; stopId: string }> },
) {
  try {
    const { id, stopId } = await context.params;
    requireUuidParam(id, "trip ID");
    requireUuidParam(stopId, "stop ID");
    const auth = await readAuthContext(request, id);
    const input = await parseJsonBody(request, updateStopSchema);
    const workspace = await updateStop(id, stopId, input, auth);
    return NextResponse.json(workspace);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string; stopId: string }> },
) {
  try {
    const { id, stopId } = await context.params;
    requireUuidParam(id, "trip ID");
    requireUuidParam(stopId, "stop ID");
    const auth = await readAuthContext(request, id);
    const input = await parseJsonBody(request, deleteStopSchema);
    const workspace = await deleteStop(id, stopId, input, auth);
    return NextResponse.json(workspace);
  } catch (err) {
    return handleApiError(err);
  }
}
