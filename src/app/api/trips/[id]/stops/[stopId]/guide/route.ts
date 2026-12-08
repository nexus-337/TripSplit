import { NextResponse } from "next/server";
import { getClientIp } from "@/server/http/rateLimit";
import { withTripRoute } from "@/server/http/routeHandler";
import { getOrGenerateStopGuide } from "@/server/services/aiService";

export const dynamic = "force-dynamic";

export const POST = withTripRoute<{ id: string; stopId: string }>(
  async ({ request, params, auth }) => {
    const guide = await getOrGenerateStopGuide(
      params.id,
      params.stopId,
      auth,
      getClientIp(request),
    );
    return NextResponse.json(guide);
  },
  ["stopId"],
);
