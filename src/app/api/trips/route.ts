import { NextResponse } from "next/server";
import { createTripSchema } from "@/contracts/schemas";
import { createSessionToken, SESSION_COOKIE_NAME } from "@/server/auth/session";
import { enforceDistributedRateLimit, getClientIp } from "@/server/http/rateLimit";
import {
  attachSessionCookie,
  ensureAuthContext,
  parseJsonBody,
  readAuthContext,
  withApiHandler,
} from "@/server/http/routeHandler";
import { createTrip, listTripsForSession } from "@/server/services/tripService";

export const dynamic = "force-dynamic";

export const GET = withApiHandler(async (request) => {
  const auth = await readAuthContext(request);
  const trips = await listTripsForSession(auth.sessionUserId);
  const res = NextResponse.json({ trips });
  if (auth.sessionUserId && auth.tokenVersion != null) {
    return attachSessionCookie(res, {
      name: SESSION_COOKIE_NAME,
      value: createSessionToken(auth.sessionUserId, auth.tokenVersion),
    });
  }
  return res;
});

export const POST = withApiHandler(async (request) => {
  await enforceDistributedRateLimit({
    key: `create-trip:${getClientIp(request)}`,
    limit: 15,
    windowMs: 60_000,
    message: "Too many trips created in a short time. Please wait a minute.",
  });

  const { auth, cookieToSet } = await ensureAuthContext(request);
  const input = await parseJsonBody(request, createTripSchema);
  const created = await createTrip(input, auth.sessionUserId!);
  const res = NextResponse.json(created, { status: 201 });
  return attachSessionCookie(res, cookieToSet);
});
