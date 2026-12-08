import { NextResponse } from "next/server";
import { syncQuerySchema } from "@/contracts/schemas";
import { withTripRoute } from "@/server/http/routeHandler";
import { getSyncStatus } from "@/server/services/tripService";

export const dynamic = "force-dynamic";

export const GET = withTripRoute(async ({ request, params, auth }) => {
  const { searchParams } = new URL(request.url);
  const { since } = syncQuerySchema.parse({
    since: searchParams.get("since") ?? undefined,
  });
  const status = await getSyncStatus(params.id, since, auth);
  return NextResponse.json(status);
});
