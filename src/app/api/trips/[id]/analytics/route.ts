import { NextResponse } from "next/server";
import { withTripRoute } from "@/server/http/routeHandler";
import { getTripAnalytics } from "@/server/services/settlementService";

export const dynamic = "force-dynamic";

export const GET = withTripRoute(async ({ params, auth }) => {
  const analytics = await getTripAnalytics(params.id, auth);
  return NextResponse.json(analytics);
});
