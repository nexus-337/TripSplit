import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { isValidUuid } from "@/contracts/schemas";
import {
  buildCookieOptions,
  getDemoActorCookieMap,
  getOrCreateSessionUserId,
  getSessionUserId,
} from "@/server/auth/session";
import { AppError, isAppError } from "@/server/services/errors";
import type { AuthContext } from "@/server/services/helpers";

export function requireUuidParam(value: string, label = "ID"): string {
  if (!isValidUuid(value)) {
    throw new AppError(400, "INVALID_ID", `Invalid ${label} format`);
  }
  return value;
}

export async function readAuthContext(
  request: Request,
  tripId?: string,
): Promise<AuthContext> {
  const sessionUserId = await getSessionUserId();
  const headerDemoId = request.headers.get("x-demo-member-id");
  let demoActorMemberId: string | null = isValidUuid(headerDemoId)
    ? headerDemoId
    : null;
  if (!demoActorMemberId && tripId && isValidUuid(tripId)) {
    const map = await getDemoActorCookieMap();
    const cookieVal = map[tripId];
    demoActorMemberId = isValidUuid(cookieVal) ? cookieVal : null;
  }
  return { sessionUserId, demoActorMemberId };
}

export async function ensureAuthContext(request: Request, tripId?: string): Promise<{
  auth: AuthContext;
  cookieToSet: { name: string; value: string } | null;
}> {
  const { sessionUserId, cookieToSet } = await getOrCreateSessionUserId();
  const headerDemoId = request.headers.get("x-demo-member-id");
  let demoActorMemberId: string | null = isValidUuid(headerDemoId)
    ? headerDemoId
    : null;
  if (!demoActorMemberId && tripId && isValidUuid(tripId)) {
    const map = await getDemoActorCookieMap();
    const cookieVal = map[tripId];
    demoActorMemberId = isValidUuid(cookieVal) ? cookieVal : null;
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

  const pgCode =
    (err as { code?: string; cause?: { code?: string } })?.code ??
    (err as { cause?: { code?: string } })?.cause?.code;
  if (pgCode === "22P02") {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_INPUT",
          message: "Invalid identifier or parameter format.",
        },
      },
      { status: 400 },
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
