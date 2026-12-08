import { NextResponse } from "next/server";
import { recoverSessionSchema } from "@/contracts/schemas";
import {
  createSessionToken,
  DEMO_ACTOR_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from "@/server/auth/session";
import { getClientIp } from "@/server/http/rateLimit";
import {
  attachSessionCookie,
  handleApiError,
  parseJsonBody,
} from "@/server/http/routeHandler";
import { recoverAccountBySecretCode } from "@/server/services/accountService";
import { listTripsForSession } from "@/server/services/tripService";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const input = await parseJsonBody(request, recoverSessionSchema);
    const recovered = await recoverAccountBySecretCode(
      input.secretCode,
      getClientIp(request),
    );
    const trips = await listTripsForSession(recovered.sessionUserId);
    const res = NextResponse.json({
      secretCode: recovered.secretCode,
      trips,
    });
    res.cookies.delete(DEMO_ACTOR_COOKIE_NAME);
    return attachSessionCookie(res, {
      name: SESSION_COOKIE_NAME,
      value: createSessionToken(recovered.sessionUserId, recovered.tokenVersion),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
