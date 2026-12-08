import { NextResponse } from "next/server";
import { createDemoRajasthanTrip } from "@/server/db/fixtures/rajasthanDemo";
import { enforceDistributedRateLimit, getClientIp } from "@/server/http/rateLimit";
import {
  attachSessionCookie,
  ensureAuthContext,
  withApiHandler,
} from "@/server/http/routeHandler";

export const dynamic = "force-dynamic";

export const POST = withApiHandler(async (request) => {
  await enforceDistributedRateLimit({
    key: `launch-demo:${getClientIp(request)}`,
    limit: 15,
    windowMs: 60_000,
    message: "Too many demo trip launches. Please wait a minute and try again.",
  });

  const { auth, cookieToSet } = await ensureAuthContext(request);
  const created = await createDemoRajasthanTrip(auth.sessionUserId!);
  const res = NextResponse.json(created, { status: 201 });
  return attachSessionCookie(res, cookieToSet);
});
