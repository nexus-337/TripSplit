import crypto from "node:crypto";
import { cookies } from "next/headers";
import { isValidUuid } from "@/contracts/schemas";

export const SESSION_COOKIE_NAME = "tripsplit_sid";
export const DEMO_ACTOR_COOKIE_NAME = "tripsplit_demo_actor";
export const MAX_DEMO_ACTOR_COOKIE_ENTRIES = 12;
export const DEFAULT_SESSION_TTL_SECONDS = 60 * 60 * 24 * 60;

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

function deriveSubkey(info: string): Buffer {
  return Buffer.from(
    crypto.hkdfSync("sha256", Buffer.from(getSecret(), "utf8"), Buffer.alloc(0), info, 32),
  );
}

function getLegacyEncryptionKey(): Buffer {
  return crypto
    .createHash("sha256")
    .update(`tripsplit-secret-code-aes256:${getSecret()}`)
    .digest();
}

function signWithSubkey(value: string, info: string): string {
  return crypto
    .createHmac("sha256", deriveSubkey(info))
    .update(value)
    .digest("hex");
}

function verifyWithSubkey(token: string, info: string): string | null {
  const dotIdx = token.lastIndexOf(".");
  if (dotIdx <= 0) return null;
  const payload = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  const expected = signWithSubkey(payload, info);
  const sigBuf = Buffer.from(sig, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  return payload;
}

function signValue(value: string): string {
  return crypto
    .createHmac("sha256", getSecret())
    .update(value)
    .digest("hex");
}

export function hashSecretLoginCode(rawCode: string): string {
  const normalized = normalizeSecretLoginCode(rawCode);
  return crypto
    .createHmac("sha256", getSecret())
    .update(`secret-code-lookup:${normalized}`)
    .digest("hex");
}

export function encryptSecretLoginCode(rawCode: string): string {
  const normalized = normalizeSecretLoginCode(rawCode);
  const iv = crypto.randomBytes(12);
  const key = deriveSubkey("tripsplit-secret-code-aes256-v2");
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(normalized, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `v2.${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptSecretLoginCode(packed: string): string {
  const parts = packed.split(".");
  let key: Buffer;
  let ivB64: string;
  let tagB64: string;
  let dataB64: string;

  if (parts.length === 4 && parts[0] === "v2") {
    [, ivB64, tagB64, dataB64] = parts;
    key = deriveSubkey("tripsplit-secret-code-aes256-v2");
  } else if (parts.length === 3) {
    [ivB64, tagB64, dataB64] = parts;
    key = getLegacyEncryptionKey();
  } else {
    throw new Error("Invalid encrypted secret code format");
  }

  const iv = Buffer.from(ivB64, "base64url");
  const tag = Buffer.from(tagB64, "base64url");
  const data = Buffer.from(dataB64, "base64url");
  if (iv.length !== 12 || tag.length !== 16) {
    throw new Error("Invalid AES-GCM IV or authentication tag length");
  }

  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return decrypted.toString("utf8");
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

export interface SessionTokenClaims {
  userId: string;
  tokenVersion: number;
  exp: number;
}

export function createSessionToken(
  userId: string,
  tokenVersion = 1,
  ttlSeconds = DEFAULT_SESSION_TTL_SECONDS,
): string {
  const exp = Date.now() + ttlSeconds * 1000;
  const encodedPayload = Buffer.from(
    JSON.stringify({ uid: userId, ver: tokenVersion, exp }),
    "utf8",
  ).toString("base64url");
  return createSignedToken(encodedPayload);
}

export function verifySessionToken(
  token: string | undefined,
): SessionTokenClaims | null {
  const rawPayload = verifySignedToken(token);
  if (!rawPayload) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(rawPayload, "base64url").toString("utf8"),
    ) as { uid?: unknown; ver?: unknown; exp?: unknown };

    if (
      typeof parsed.uid !== "string" ||
      !parsed.uid ||
      typeof parsed.ver !== "number" ||
      !Number.isInteger(parsed.ver) ||
      parsed.ver < 1 ||
      typeof parsed.exp !== "number" ||
      parsed.exp <= Date.now()
    ) {
      return null;
    }

    return {
      userId: parsed.uid,
      tokenVersion: parsed.ver,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export async function getSessionAuth(): Promise<SessionTokenClaims | null> {
  const store = await cookies();
  const raw = store.get(SESSION_COOKIE_NAME)?.value;
  return verifySessionToken(raw);
}

export async function getSessionUserId(): Promise<string | null> {
  const auth = await getSessionAuth();
  return auth?.userId ?? null;
}

export function signDemoActorMap(map: Record<string, string>): string {
  const encoded = Buffer.from(JSON.stringify(map), "utf8").toString("base64url");
  return `${encoded}.${signWithSubkey(encoded, "tripsplit-demo-actor-hmac-v2")}`;
}

export function parseSignedDemoActorMap(
  raw: string | undefined,
): Record<string, string> {
  if (!raw) return {};
  const verifiedPayload = verifyWithSubkey(raw, "tripsplit-demo-actor-hmac-v2");
  if (!verifiedPayload) return {};
  try {
    const parsed = JSON.parse(
      Buffer.from(verifiedPayload, "base64url").toString("utf8"),
    );
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const sanitized: Record<string, string> = {};
      for (const [tripId, memberId] of Object.entries(
        parsed as Record<string, unknown>,
      )) {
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

export async function getDemoActorCookieMap(): Promise<Record<string, string>> {
  const store = await cookies();
  return parseSignedDemoActorMap(store.get(DEMO_ACTOR_COOKIE_NAME)?.value);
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

export function buildCookieOptions(maxAgeSeconds = DEFAULT_SESSION_TTL_SECONDS) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: maxAgeSeconds,
  };
}
