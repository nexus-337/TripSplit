import { NextResponse } from "next/server";
import {
  handleApiError,
  readAuthContext,
  requireUuidParam,
} from "@/server/http/routeHandler";
import { reopenTrip } from "@/server/services/tripService";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    requireUuidParam(id, "trip ID");
    const auth = await readAuthContext(request, id);
    const workspace = await reopenTrip(id, auth);
    return NextResponse.json(workspace);
  } catch (err) {
    return handleApiError(err);
  }
}
