import { NextResponse } from "next/server";
import { updateMemberSchema } from "@/contracts/schemas";
import {
  handleApiError,
  parseJsonBody,
  readAuthContext,
  requireUuidParam,
} from "@/server/http/routeHandler";
import { updateTripMember } from "@/server/services/tripService";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; memberId: string }> },
) {
  try {
    const { id, memberId } = await context.params;
    requireUuidParam(id, "trip ID");
    requireUuidParam(memberId, "member ID");
    const auth = await readAuthContext(request, id);
    const input = await parseJsonBody(request, updateMemberSchema);
    const workspace = await updateTripMember(id, memberId, input, auth);
    return NextResponse.json(workspace);
  } catch (err) {
    return handleApiError(err);
  }
}
