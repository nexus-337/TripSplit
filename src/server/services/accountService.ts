import { count, eq } from "drizzle-orm";
import type { SessionInfoDTO } from "@/contracts/types";
import { getDb, schema } from "@/server/db";
import {
  generateSecretLoginCode,
  normalizeSecretLoginCode,
} from "@/server/auth/session";
import { enforceRateLimit } from "@/server/http/rateLimit";
import { AppError } from "./errors";
import type { DbOrTx } from "./helpers";

function isSecretCodeUniqueViolation(err: unknown): boolean {
  const e = err as {
    code?: string;
    constraint?: string;
    detail?: string;
    cause?: { code?: string; constraint?: string; detail?: string };
  };
  const code = e?.code ?? e?.cause?.code;
  if (code !== "23505") return false;
  const constraint = e?.constraint ?? e?.cause?.constraint ?? "";
  const detail = e?.detail ?? e?.cause?.detail ?? "";
  return constraint.includes("secret_code") || detail.includes("secret_code");
}

/**
 * Ensures a database-backed secret recovery code exists for `userId`.
 * Idempotent and safe under concurrent requests.
 */
export async function ensureUserAccount(
  dbOrTx: DbOrTx,
  userId: string,
): Promise<{ userId: string; secretCode: string }> {
  const [existing] = await dbOrTx
    .select()
    .from(schema.userAccounts)
    .where(eq(schema.userAccounts.id, userId))
    .limit(1);

  if (existing) {
    return { userId: existing.id, secretCode: existing.secretCode };
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    const secretCode = generateSecretLoginCode();
    try {
      const [inserted] = await dbOrTx
        .insert(schema.userAccounts)
        .values({
          id: userId,
          secretCode,
          lastSeenAt: new Date(),
        })
        .onConflictDoNothing({ target: schema.userAccounts.id })
        .returning();

      if (inserted) {
        return { userId: inserted.id, secretCode: inserted.secretCode };
      }

      const [concurrent] = await dbOrTx
        .select()
        .from(schema.userAccounts)
        .where(eq(schema.userAccounts.id, userId))
        .limit(1);
      if (concurrent) {
        return { userId: concurrent.id, secretCode: concurrent.secretCode };
      }
    } catch (err) {
      if (attempt < 4 && isSecretCodeUniqueViolation(err)) {
        continue;
      }
      throw err;
    }
  }

  throw new AppError(
    500,
    "SECRET_CODE_GENERATION_FAILED",
    "Could not generate a unique secret login code",
  );
}

export async function getSessionInfo(
  sessionUserId: string | null,
): Promise<SessionInfoDTO> {
  if (!sessionUserId) {
    return {
      authenticated: false,
      secretCode: null,
      tripCount: 0,
    };
  }

  const db = getDb();
  const account = await ensureUserAccount(db, sessionUserId);
  await db
    .update(schema.userAccounts)
    .set({ lastSeenAt: new Date() })
    .where(eq(schema.userAccounts.id, sessionUserId));

  const [{ tripCount }] = await db
    .select({ tripCount: count(schema.tripMembers.id) })
    .from(schema.tripMembers)
    .where(eq(schema.tripMembers.userId, sessionUserId));

  return {
    authenticated: true,
    secretCode: account.secretCode,
    tripCount: Number(tripCount),
  };
}

export async function recoverAccountBySecretCode(
  rawSecretCode: string,
  clientIp = "unknown",
): Promise<{ sessionUserId: string; secretCode: string }> {
  enforceRateLimit({
    key: `recover-session:${clientIp}`,
    limit: 15,
    windowMs: 60_000,
    message: "Too many login code attempts. Please wait a minute and try again.",
  });

  const normalized = normalizeSecretLoginCode(rawSecretCode);
  const db = getDb();

  const [account] = await db
    .select()
    .from(schema.userAccounts)
    .where(eq(schema.userAccounts.secretCode, normalized))
    .limit(1);

  if (!account) {
    throw new AppError(
      401,
      "INVALID_SECRET_CODE",
      "Invalid secret login code. Double-check the characters and try again.",
    );
  }

  await db
    .update(schema.userAccounts)
    .set({ lastSeenAt: new Date() })
    .where(eq(schema.userAccounts.id, account.id));

  return {
    sessionUserId: account.id,
    secretCode: account.secretCode,
  };
}
