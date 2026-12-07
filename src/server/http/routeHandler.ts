import { NextResponse } from "next/server";
import { ZodError } from "zod";
import {
  buildCookieOptions,
  getDemoActorCookieMap,
  getOrCreateSessionUserId,
  getSessionUserId,
} from "@/server/auth/session";
import { isAppError } from "@/server/services/errors";
import type { AuthContext } from "@/server/services/helpers";

export async function readAuthContext(
  request: Request,
  tripId?: string,
): Promise<AuthContext> {
  const sessionUserId = await getSessionUserId();
  const headerDemoId = request.headers.get("x-demo-member-id");
  let demoActorMemberId: string | null = headerDemoId;
  if (!demoActorMemberId && tripId) {
    const map = await getDemoActorCookieMap();
    demoActorMemberId = map[tripId] ?? null;
  }
  return { sessionUserId, demoActorMemberId };
}

export async function ensureAuthContext(request: Request, tripId?: string): Promise<{
  auth: AuthContext;
  cookieToSet: { name: string; value: string } | null;
}> {
  const { sessionUserId, cookieToSet } = await getOrCreateSessionUserId();
  const headerDemoId = request.headers.get("x-demo-member-id");
  let demoActorMemberId: string | null = headerDemoId;
  if (!demoActorMemberId && tripId) {
    const map = await getDemoActorCookieMap();
    demoActorMemberId = map[tripId] ?? null;
  }
  return {
    auth: { sessionUserId, demoActorMemberId },
    cookieToSet,
  };
}

export function attachSessionCookie(
  response: NextResponse,
  cookieToSet: { name: string; value: string } | null,
): NextResponse {
  if (cookieToSet) {
    response.cookies.set(
      cookieToSet.name,
      cookieToSet.value,
      buildCookieOptions(),
    );
  }
  return response;
}

export async function parseJsonBody<T>(
  request: Request,
  schema: { parse: (val: unknown) => T },
): Promise<T> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw new ZodError([
      {
        code: "custom",
        path: [],
        message: "Request body must be valid JSON",
      },
    ]);
  }
  return schema.parse(raw);
}

export function handleApiError(err: unknown): NextResponse {
  if (err instanceof ZodError) {
    const firstIssue = err.issues[0];
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: firstIssue?.message ?? "Invalid request payload",
          issues: err.issues,
        },
      },
      { status: 400 },
    );
  }

  if (isAppError(err)) {
    return NextResponse.json(
      {
        error: {
          code: err.code,
          message: err.message,
          details: err.details,
        },
      },
      { status: err.status },
    );
  }

  console.error("[TripSplit API Error]", err);
  return NextResponse.json(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected server error occurred.",
      },
    },
    { status: 500 },
  );
}
