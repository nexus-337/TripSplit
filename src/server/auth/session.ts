import crypto from "node:crypto";
import { cookies } from "next/headers";
import { isValidUuid } from "@/contracts/schemas";

export const SESSION_COOKIE_NAME = "tripsplit_sid";
export const DEMO_ACTOR_COOKIE_NAME = "tripsplit_demo_actor";
export const MAX_DEMO_ACTOR_COOKIE_ENTRIES = 12;

const SECRET_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generateSecretLoginCode(): string {
  const bytes = crypto.randomBytes(12);
  let chars = "";
  for (let i = 0; i < 12; i++) {
    chars += SECRET_CODE_ALPHABET[bytes[i] % SECRET_CODE_ALPHABET.length];
  }
  return `TSK-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

export function normalizeSecretLoginCode(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  const body = cleaned.startsWith("TSK") ? cleaned.slice(3) : cleaned;
  if (body.length === 12) {
    return `TSK-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
  }
  return raw.trim().toUpperCase();
}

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
      const sanitized: Record<string, string> = {};
      for (const [tripId, memberId] of Object.entries(parsed as Record<string, unknown>)) {
        if (isValidUuid(tripId) && isValidUuid(memberId)) {
          sanitized[tripId] = memberId;
        }
      }
      return sanitized;
    }
  } catch {
    return {};
  }
  return {};
}

/**
 * Updates the demo-actor cookie map as a bounded LRU map so it never hits the ~4 KB browser cookie limit.
 */
export function upsertBoundedDemoActorMap(
  existing: Record<string, string>,
  tripId: string,
  memberId: string,
  maxEntries = MAX_DEMO_ACTOR_COOKIE_ENTRIES,
): Record<string, string> {
  const entries = Object.entries(existing).filter(
    ([k, v]) => k !== tripId && isValidUuid(k) && isValidUuid(v),
  );
  entries.push([tripId, memberId]);
  const bounded = entries.slice(-maxEntries);
  return Object.fromEntries(bounded);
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
