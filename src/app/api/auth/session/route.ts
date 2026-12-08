import { NextResponse } from "next/server";
import {
  createSessionToken,
  SESSION_COOKIE_NAME,
} from "@/server/auth/session";
import { enforceDistributedRateLimit, getClientIp } from "@/server/http/rateLimit";
import {
  attachSessionCookie,
  ensureAuthContext,
  readAuthContext,
  withApiHandler,
} from "@/server/http/routeHandler";
import { getSessionInfo } from "@/server/services/accountService";

export const dynamic = "force-dynamic";

export const GET = withApiHandler(async (request) => {
  const auth = await readAuthContext(request);
  const info = await getSessionInfo(auth.sessionUserId);
  const res = NextResponse.json({
    authenticated: info.authenticated,
    secretCode: info.secretCode,
    tripCount: info.tripCount,
  });
  if (auth.sessionUserId && info.tokenVersion != null) {
    return attachSessionCookie(res, {
      name: SESSION_COOKIE_NAME,
      value: createSessionToken(auth.sessionUserId, info.tokenVersion),
    });
  }
  return res;
});

export const POST = withApiHandler(async (request) => {
  await enforceDistributedRateLimit({
    key: `auth-session:${getClientIp(request)}`,
    limit: 20,
    windowMs: 60_000,
    message: "Too many session creation requests. Please wait a moment.",
  });

  const { auth, cookieToSet } = await ensureAuthContext(request);
  const info = await getSessionInfo(auth.sessionUserId);
  const res = NextResponse.json(
    {
      authenticated: info.authenticated,
      secretCode: info.secretCode,
      tripCount: info.tripCount,
    },
    { status: 201 },
  );
  return attachSessionCookie(
    res,
    cookieToSet ?? {
      name: SESSION_COOKIE_NAME,
      value: createSessionToken(
        auth.sessionUserId!,
        info.tokenVersion ?? auth.tokenVersion,
      ),
    },
  );
});
