import { lt, sql } from "drizzle-orm";
import { getDb, schema } from "@/server/db";
import { AppError } from "@/server/services/errors";

interface RateBucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, RateBucket>();
const MAX_BUCKETS = 5_000;
let distributedOpsCount = 0;
let lastDistributedCleanupAtMs = 0;
const CLEANUP_INTERVAL_MS = 5 * 60_000;

function extractRightmostHeaderIp(headerVal: string | null): string | null {
  if (!headerVal) return null;
  const parts = headerVal
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.at(-1) ?? null;
}

/**
 * Extracts client IP respecting `TRUSTED_PROXY_PLATFORM` (`vercel`, `cloudflare`,
 * `nginx`/`reverse-proxy`, `forwarded`, `none`) to prevent untrusted proxy-header spoofing.
 */
export function getClientIp(request: Request): string {
  const platform =
    process.env.TRUSTED_PROXY_PLATFORM?.trim().toLowerCase() ||
    (process.env.VERCEL === "1" ? "vercel" : "forwarded");

  if (platform === "none") {
    return "unknown";
  }

  if (platform === "vercel") {
    const vercelIp = extractRightmostHeaderIp(
      request.headers.get("x-vercel-forwarded-for"),
    );
    if (vercelIp) return vercelIp;
  }

  if (platform === "cloudflare") {
    const cfIp = request.headers.get("cf-connecting-ip")?.trim();
    if (cfIp) return cfIp;
  }

  if (platform === "nginx" || platform === "reverse-proxy") {
    const realIp = request.headers.get("x-real-ip")?.trim();
    if (realIp) return realIp;
  }

  const forwarded = extractRightmostHeaderIp(
    request.headers.get("x-forwarded-for"),
  );
  if (forwarded) return forwarded;

  return "unknown";
}

export function enforceRateLimit(params: {
  key: string;
  limit: number;
  windowMs: number;
  message?: string;
}): void {
  const { key, limit, windowMs, message } = params;
  const now = Date.now();

  if (buckets.size >= MAX_BUCKETS) {
    for (const [k, b] of buckets.entries()) {
      if (b.resetAt <= now) {
        buckets.delete(k);
      }
    }
    if (buckets.size >= MAX_BUCKETS) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey !== undefined) {
        buckets.delete(oldestKey);
      }
    }
  }

  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }

  if (existing.count >= limit) {
    const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    throw new AppError(
      429,
      "RATE_LIMITED",
      message ?? `Too many requests. Please wait ${retryAfterSec}s and try again.`,
      { retryAfterSec },
    );
  }

  existing.count += 1;
}

/**
 * Distributed PostgreSQL-backed rate limiter safe across serverless cold starts and instances.
 * Falls back to in-memory limiting when `DATABASE_URL` is unconfigured.
 */
export async function enforceDistributedRateLimit(params: {
  key: string;
  limit: number;
  windowMs: number;
  message?: string;
}): Promise<void> {
  if (!process.env.DATABASE_URL?.trim()) {
    enforceRateLimit(params);
    return;
  }

  const { key, limit, windowMs, message } = params;
  const db = getDb();
  const nextResetAt = new Date(Date.now() + windowMs);

  const [row] = await db
    .insert(schema.rateLimits)
    .values({
      key,
      count: 1,
      resetAt: nextResetAt,
    })
    .onConflictDoUpdate({
      target: schema.rateLimits.key,
      set: {
        count: sql`CASE WHEN ${schema.rateLimits.resetAt} <= NOW() THEN 1 ELSE ${schema.rateLimits.count} + 1 END`,
        resetAt: sql`CASE WHEN ${schema.rateLimits.resetAt} <= NOW() THEN ${nextResetAt.toISOString()}::timestamptz ELSE ${schema.rateLimits.resetAt} END`,
      },
    })
    .returning({
      count: schema.rateLimits.count,
      resetAt: schema.rateLimits.resetAt,
    });

  distributedOpsCount += 1;
  const nowMs = Date.now();
  if (
    distributedOpsCount % 100 === 0 ||
    nowMs - lastDistributedCleanupAtMs >= CLEANUP_INTERVAL_MS
  ) {
    lastDistributedCleanupAtMs = nowMs;
    void db
      .delete(schema.rateLimits)
      .where(lt(schema.rateLimits.resetAt, new Date(nowMs)))
      .catch(() => {});
  }

  if (row && row.count > limit) {
    const retryAfterSec = Math.max(
      1,
      Math.ceil((row.resetAt.getTime() - Date.now()) / 1000),
    );
    throw new AppError(
      429,
      "RATE_LIMITED",
      message ?? `Too many requests. Please wait ${retryAfterSec}s and try again.`,
      { retryAfterSec },
    );
  }
}
