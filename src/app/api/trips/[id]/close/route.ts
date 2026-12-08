import { NextResponse } from "next/server";
import { withTripRoute } from "@/server/http/routeHandler";
import { closeTrip } from "@/server/services/tripService";

export const dynamic = "force-dynamic";

export const POST = withTripRoute(async ({ params, auth }) => {
  const workspace = await closeTrip(params.id, auth);
  return NextResponse.json(workspace);
});
