import { NextResponse } from "next/server";
import {
  handleApiError,
  readAuthContext,
  requireUuidParam,
} from "@/server/http/routeHandler";
import { getSyncStatus } from "@/server/services/tripService";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    requireUuidParam(id, "trip ID");
    const auth = await readAuthContext(request, id);
    const { searchParams } = new URL(request.url);
    const since = Number(searchParams.get("since") ?? "0") || 0;
    const status = await getSyncStatus(id, since, auth);
    return NextResponse.json(status);
  } catch (err) {
    return handleApiError(err);
  }
}
