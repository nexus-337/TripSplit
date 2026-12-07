import crypto from "node:crypto";
import { cookies } from "next/headers";

export const SESSION_COOKIE_NAME = "tripsplit_sid";
export const DEMO_ACTOR_COOKIE_NAME = "tripsplit_demo_actor";

function getSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (secret && secret.length >= 16) {
    return secret;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("SESSION_SECRET must be set to at least 16 characters in production");
  }
  return "dev-only-tripsplit-fallback-secret-change-me";
}

function signValue(value: string): string {
  return crypto
    .createHmac("sha256", getSecret())
    .update(value)
    .digest("hex");
}

export function verifySignedToken(token: string | undefined): string | null {
  if (!token) return null;
  const dotIdx = token.lastIndexOf(".");
  if (dotIdx <= 0) return null;
  const payload = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  const expected = signValue(payload);
  const sigBuf = Buffer.from(sig, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  return payload;
}

export function createSignedToken(payload: string): string {
  return `${payload}.${signValue(payload)}`;
}

export async function getSessionUserId(): Promise<string | null> {
  const store = await cookies();
  const raw = store.get(SESSION_COOKIE_NAME)?.value;
  return verifySignedToken(raw);
}

export async function getOrCreateSessionUserId(): Promise<{
  sessionUserId: string;
  cookieToSet: { name: string; value: string } | null;
}> {
  const existing = await getSessionUserId();
  if (existing) {
    return { sessionUserId: existing, cookieToSet: null };
  }
  const freshId = crypto.randomUUID();
  return {
    sessionUserId: freshId,
    cookieToSet: {
      name: SESSION_COOKIE_NAME,
      value: createSignedToken(freshId),
    },
  };
}

export async function getDemoActorCookieMap(): Promise<Record<string, string>> {
  const store = await cookies();
  const raw = store.get(DEMO_ACTOR_COOKIE_NAME)?.value;
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, string>;
    }
  } catch {
    return {};
  }
  return {};
}

export function buildCookieOptions(maxAgeSeconds = 60 * 60 * 24 * 60) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: maxAgeSeconds,
  };
}
