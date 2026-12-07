import { NextResponse } from "next/server";
import {
  handleApiError,
  readAuthContext,
  requireUuidParam,
} from "@/server/http/routeHandler";
import { getTripAnalytics } from "@/server/services/settlementService";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    requireUuidParam(id, "trip ID");
    const auth = await readAuthContext(request, id);
    const analytics = await getTripAnalytics(id, auth);
    return NextResponse.json(analytics);
  } catch (err) {
    return handleApiError(err);
  }
}
