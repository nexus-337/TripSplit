import { NextResponse } from "next/server";
import { getClientIp } from "@/server/http/rateLimit";
import {
  handleApiError,
  readAuthContext,
  requireUuidParam,
} from "@/server/http/routeHandler";
import { getOrGenerateStopGuide } from "@/server/services/routeService";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; stopId: string }> },
) {
  try {
    const { id, stopId } = await context.params;
    requireUuidParam(id, "trip ID");
    requireUuidParam(stopId, "stop ID");
    const auth = await readAuthContext(request, id);
    const guide = await getOrGenerateStopGuide(
      id,
      stopId,
      auth,
      getClientIp(request),
    );
    return NextResponse.json(guide);
  } catch (err) {
    return handleApiError(err);
  }
}
