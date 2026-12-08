import { NextResponse } from "next/server";
import {
  createSignedToken,
  getSessionUserId,
  SESSION_COOKIE_NAME,
} from "@/server/auth/session";
import {
  attachSessionCookie,
  ensureAuthContext,
  handleApiError,
} from "@/server/http/routeHandler";
import { getSessionInfo } from "@/server/services/accountService";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const sessionUserId = await getSessionUserId();
    const info = await getSessionInfo(sessionUserId);
    const res = NextResponse.json(info);
    if (sessionUserId) {
      return attachSessionCookie(res, {
        name: SESSION_COOKIE_NAME,
        value: createSignedToken(sessionUserId),
      });
    }
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { auth, cookieToSet } = await ensureAuthContext(request);
    const info = await getSessionInfo(auth.sessionUserId);
    const res = NextResponse.json(info, { status: 201 });
    return attachSessionCookie(
      res,
      cookieToSet ?? {
        name: SESSION_COOKIE_NAME,
        value: createSignedToken(auth.sessionUserId!),
      },
    );
  } catch (err) {
    return handleApiError(err);
  }
}
