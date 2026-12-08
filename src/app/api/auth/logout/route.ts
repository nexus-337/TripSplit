import { NextResponse } from "next/server";
import {
  DEMO_ACTOR_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from "@/server/auth/session";
import { readAuthContext, withApiHandler } from "@/server/http/routeHandler";
import { revokeUserSessions } from "@/server/services/accountService";

export const dynamic = "force-dynamic";

export const POST = withApiHandler(async (request) => {
  const auth = await readAuthContext(request);
  if (auth.sessionUserId) {
    await revokeUserSessions(auth.sessionUserId);
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(SESSION_COOKIE_NAME);
  res.cookies.delete(DEMO_ACTOR_COOKIE_NAME);
  return res;
});
