import { NextResponse } from "next/server";
import {
  attachSessionCookie,
  ensureAuthContext,
  handleApiError,
} from "@/server/http/routeHandler";
import { createDemoRajasthanTrip } from "@/server/services/tripService";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const { auth, cookieToSet } = await ensureAuthContext(request);
    const created = await createDemoRajasthanTrip(auth.sessionUserId!);
    const res = NextResponse.json(created, { status: 201 });
    return attachSessionCookie(res, cookieToSet);
  } catch (err) {
    return handleApiError(err);
  }
}
