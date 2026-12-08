import { NextResponse } from "next/server";
import { enforceDistributedRateLimit, getClientIp } from "@/server/http/rateLimit";
import {
  attachSessionCookie,
  ensureAuthContext,
  handleApiError,
} from "@/server/http/routeHandler";
import { createDemoRajasthanTrip } from "@/server/services/tripService";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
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
  } catch (err) {
    return handleApiError(err);
  }
}
