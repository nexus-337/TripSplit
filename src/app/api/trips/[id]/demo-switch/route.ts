import { NextResponse } from "next/server";
import { demoSwitchSchema } from "@/contracts/schemas";
import {
  buildCookieOptions,
  DEMO_ACTOR_COOKIE_NAME,
  getDemoActorCookieMap,
  upsertBoundedDemoActorMap,
} from "@/server/auth/session";
import {
  handleApiError,
  parseJsonBody,
  requireUuidParam,
} from "@/server/http/routeHandler";
import { verifyDemoSwitchMember } from "@/server/services/tripService";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    requireUuidParam(id, "trip ID");
    const { memberId } = await parseJsonBody(request, demoSwitchSchema);
    const member = await verifyDemoSwitchMember(id, memberId);
    const existingMap = await getDemoActorCookieMap();
    const updatedMap = upsertBoundedDemoActorMap(existingMap, id, member.id);

    const res = NextResponse.json({ member });
    res.cookies.set(
      DEMO_ACTOR_COOKIE_NAME,
      JSON.stringify(updatedMap),
      buildCookieOptions(60 * 60 * 24 * 7),
    );
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
