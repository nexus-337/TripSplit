import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { isValidUuid } from "@/contracts/schemas";
import {
  buildCookieOptions,
  createSessionToken,
  getDemoActorCookieMap,
  getSessionAuth,
  SESSION_COOKIE_NAME,
} from "@/server/auth/session";
import { verifyAccountTokenVersion } from "@/server/services/accountService";
import type { AuthContext } from "@/server/services/authGuard";
import { AppError, getPgErrorInfo, isAppError } from "@/server/services/errors";

export function requireUuidParam(value: string, label = "ID"): string {
  if (!isValidUuid(value)) {
    throw new AppError(400, "INVALID_ID", `Invalid ${label} format`);
  }
  return value;
}

async function resolveDemoActorId(
  request: Request,
  tripId?: string,
): Promise<string | null> {
  const headerDemoId = request.headers.get("x-demo-member-id");
  if (isValidUuid(headerDemoId)) {
    return headerDemoId;
  }
  if (tripId && isValidUuid(tripId)) {
    const map = await getDemoActorCookieMap();
    const cookieVal = map[tripId];
    if (isValidUuid(cookieVal)) {
      return cookieVal;
    }
  }
  return null;
}

export async function readAuthContext(
  request: Request,
  tripId?: string,
): Promise<AuthContext & { tokenVersion: number | null }> {
  const claims = await getSessionAuth();
  let sessionUserId: string | null = null;
  let tokenVersion: number | null = null;

  if (claims) {
    const valid = await verifyAccountTokenVersion(claims.userId, claims.tokenVersion);
    if (valid) {
      sessionUserId = claims.userId;
      tokenVersion = claims.tokenVersion;
    }
  }

  const demoActorMemberId = await resolveDemoActorId(request, tripId);
  return { sessionUserId, tokenVersion, demoActorMemberId };
}

export async function ensureAuthContext(
  request: Request,
  tripId?: string,
): Promise<{
  auth: AuthContext & { tokenVersion: number };
  cookieToSet: { name: string; value: string } | null;
}> {
  const existing = await readAuthContext(request, tripId);
  if (existing.sessionUserId && existing.tokenVersion != null) {
    return {
      auth: {
        sessionUserId: existing.sessionUserId,
        tokenVersion: existing.tokenVersion,
        demoActorMemberId: existing.demoActorMemberId,
      },
      cookieToSet: null,
    };
  }

  const freshId = crypto.randomUUID();
  return {
    auth: {
      sessionUserId: freshId,
      tokenVersion: 1,
      demoActorMemberId: existing.demoActorMemberId,
    },
    cookieToSet: {
      name: SESSION_COOKIE_NAME,
      value: createSessionToken(freshId, 1),
    },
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
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.includes("application/json")) {
    throw new AppError(
      415,
      "UNSUPPORTED_MEDIA_TYPE",
      "Content-Type must be application/json",
    );
  }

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

/**
 * Parses DELETE parameters preferring URL query parameters (so proxies stripping DELETE bodies
 * still work reliably), falling back to JSON body when `Content-Type: application/json` is sent.
 */
export async function parseDeletePayload<T>(
  request: Request,
  schema: { parse: (val: unknown) => T },
): Promise<T> {
  const { searchParams } = new URL(request.url);
  if (searchParams.has("expectedRouteVersion")) {
    const rawVersion = searchParams.get("expectedRouteVersion");
    const bridgedMode = searchParams.get("bridgedTravelMode");
    return schema.parse({
      expectedRouteVersion:
        rawVersion !== null && rawVersion.trim() !== ""
          ? Number(rawVersion)
          : undefined,
      ...(bridgedMode ? { bridgedTravelMode: bridgedMode } : {}),
    });
  }
  return parseJsonBody(request, schema);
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

  const { code: pgCode } = getPgErrorInfo(err);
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
  if (pgCode === "23505") {
    return NextResponse.json(
      {
        error: {
          code: "DUPLICATE_CONFLICT",
          message: "A duplicate record already exists for this operation.",
        },
      },
      { status: 409 },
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

export function assertSameOrigin(request: Request): void {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return;
  }

  const origin = request.headers.get("origin");
  if (origin) {
    let originHost: string;
    try {
      originHost = new URL(origin).host.toLowerCase();
    } catch {
      throw new AppError(403, "FORBIDDEN", "Invalid request origin");
    }
    const rawExpectedHost =
      request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
      request.headers.get("host")?.trim() ||
      (() => {
        try {
          return new URL(request.url).host;
        } catch {
          return "";
        }
      })();
    const expectedHost = rawExpectedHost.toLowerCase();
    if (!expectedHost || originHost !== expectedHost) {
      throw new AppError(403, "FORBIDDEN", "Cross-origin request blocked");
    }
    return;
  }

  const secFetchSite = request.headers.get("sec-fetch-site")?.toLowerCase();
  if (secFetchSite === "cross-site") {
    throw new AppError(403, "FORBIDDEN", "Cross-site mutation blocked");
  }
}

/**
 * Wraps a Next.js App Router route handler with same-origin CSRF checks and uniform `handleApiError` error mapping.
 */
export function withApiHandler<TContext = { params: Promise<Record<string, string>> }>(
  handler: (request: Request, context: TContext) => Promise<NextResponse>,
) {
  return async (request: Request, context: TContext): Promise<NextResponse> => {
    try {
      assertSameOrigin(request);
      return await handler(request, context);
    } catch (err) {
      return handleApiError(err);
    }
  };
}

/**
 * Wraps a `/api/trips/[id]/...` route handler: validates UUID params, resolves `AuthContext`,
 * and catches/formats all `ZodError`, `AppError`, and PostgreSQL errors consistently.
 */
export function withTripRoute<
  TParams extends Record<string, string> & { id: string } = { id: string },
>(
  handler: (ctx: {
    request: Request;
    params: TParams;
    auth: AuthContext & { tokenVersion: number | null };
  }) => Promise<NextResponse>,
  extraUuidParams: Array<Exclude<keyof TParams, "id">> = [],
) {
  return withApiHandler<{ params: Promise<TParams> }>(async (request, context) => {
    const params = await context.params;
    requireUuidParam(params.id, "trip ID");
    for (const key of extraUuidParams) {
      const label = String(key).replace(/Id$/, " ID");
      requireUuidParam(params[key], label);
    }
    const auth = await readAuthContext(request, params.id);
    return handler({ request, params, auth });
  });
}
