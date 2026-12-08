import { sql } from "drizzle-orm";
import { getDb, schema } from "@/server/db";
import { AppError } from "@/server/services/errors";

interface RateBucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, RateBucket>();
const MAX_BUCKETS = 5_000;

/**
 * Extracts client IP preferring platform-injected proxy headers over client-spoofable
 * leftmost X-Forwarded-For entries (uses rightmost hop on X-Forwarded-For fallback).
 */
export function getClientIp(request: Request): string {
  const vercelForwarded = request.headers.get("x-vercel-forwarded-for");
  if (vercelForwarded) {
    const parts = vercelForwarded
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const ip = parts.at(-1);
    if (ip) return ip;
  }

  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;

  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;

  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const parts = forwarded
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const rightmost = parts.at(-1);
    if (rightmost) return rightmost;
  }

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
 * Falls back to in-memory limiting only if DATABASE_URL is unconfigured.
 */
export async function enforceDistributedRateLimit(params: {
  key: string;
  limit: number;
  windowMs: number;
  message?: string;
}): Promise<void> {
  const { key, limit, windowMs, message } = params;
  enforceRateLimit(params);

  if (!process.env.DATABASE_URL?.trim()) {
    return;
  }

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
        resetAt: sql`CASE WHEN ${schema.rateLimits.resetAt} <= NOW() THEN ${nextResetAt} ELSE ${schema.rateLimits.resetAt} END`,
      },
    })
    .returning({
      count: schema.rateLimits.count,
      resetAt: schema.rateLimits.resetAt,
    });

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
