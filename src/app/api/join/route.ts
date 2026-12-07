import { NextResponse } from "next/server";
import { joinTripSchema } from "@/contracts/schemas";
import {
  attachSessionCookie,
  ensureAuthContext,
  handleApiError,
  parseJsonBody,
} from "@/server/http/routeHandler";
import {
  getInvitePreview,
  joinTripByInviteCode,
} from "@/server/services/tripService";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const code = searchParams.get("code") ?? "";
    const preview = await getInvitePreview(code);
    return NextResponse.json(preview);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { auth, cookieToSet } = await ensureAuthContext(request);
    const input = await parseJsonBody(request, joinTripSchema);
    const joined = await joinTripByInviteCode(input, auth.sessionUserId!);
    const res = NextResponse.json(joined, { status: joined.alreadyMember ? 200 : 201 });
    return attachSessionCookie(res, cookieToSet);
  } catch (err) {
    return handleApiError(err);
  }
}
