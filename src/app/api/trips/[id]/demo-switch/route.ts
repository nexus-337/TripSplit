import { NextResponse } from "next/server";
import { demoSwitchSchema } from "@/contracts/schemas";
import {
  buildCookieOptions,
  DEMO_ACTOR_COOKIE_NAME,
  getDemoActorCookieMap,
  signDemoActorMap,
  upsertBoundedDemoActorMap,
} from "@/server/auth/session";
import { enforceDistributedRateLimit, getClientIp } from "@/server/http/rateLimit";
import { parseJsonBody, withTripRoute } from "@/server/http/routeHandler";
import { verifyDemoSwitchMember } from "@/server/services/memberService";

export const dynamic = "force-dynamic";

export const POST = withTripRoute(async ({ request, params, auth }) => {
  await enforceDistributedRateLimit({
    key: `demo-switch:${getClientIp(request)}:${params.id}`,
    limit: 30,
    windowMs: 60_000,
    message: "Too many demo role switches. Please wait a moment.",
  });

  const { memberId } = await parseJsonBody(request, demoSwitchSchema);
  const member = await verifyDemoSwitchMember(params.id, memberId, auth);
  const existingMap = await getDemoActorCookieMap();
  const updatedMap = upsertBoundedDemoActorMap(existingMap, params.id, member.id);

  const res = NextResponse.json({ member });
  res.cookies.set(
    DEMO_ACTOR_COOKIE_NAME,
    signDemoActorMap(updatedMap),
    buildCookieOptions(60 * 60 * 24 * 7),
  );
  return res;
});
