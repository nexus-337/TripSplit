import { count, eq, sql } from "drizzle-orm";
import type { SessionInfoDTO } from "@/contracts/types";
import { getDb, schema } from "@/server/db";
import {
  decryptSecretLoginCode,
  encryptSecretLoginCode,
  generateSecretLoginCode,
  hashSecretLoginCode,
} from "@/server/auth/session";
import { enforceDistributedRateLimit } from "@/server/http/rateLimit";
import { AppError } from "./errors";
import type { DbOrTx } from "./helpers";

function isSecretCodeHashUniqueViolation(err: unknown): boolean {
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
 * Ensures a database-backed encrypted + HMAC-indexed secret recovery code exists for `userId`.
 */
export async function ensureUserAccount(
  dbOrTx: DbOrTx,
  userId: string,
): Promise<{ userId: string; secretCode: string; tokenVersion: number }> {
  const [existing] = await dbOrTx
    .select()
    .from(schema.userAccounts)
    .where(eq(schema.userAccounts.id, userId))
    .limit(1);

  if (existing) {
    return {
      userId: existing.id,
      secretCode: decryptSecretLoginCode(existing.secretCodeEncrypted),
      tokenVersion: existing.tokenVersion,
    };
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    const secretCode = generateSecretLoginCode();
    const secretCodeHash = hashSecretLoginCode(secretCode);
    const secretCodeEncrypted = encryptSecretLoginCode(secretCode);
    try {
      const [inserted] = await dbOrTx
        .insert(schema.userAccounts)
        .values({
          id: userId,
          secretCodeHash,
          secretCodeEncrypted,
          tokenVersion: 1,
          lastSeenAt: new Date(),
        })
        .onConflictDoNothing({ target: schema.userAccounts.id })
        .returning();

      if (inserted) {
        return {
          userId: inserted.id,
          secretCode,
          tokenVersion: inserted.tokenVersion,
        };
      }

      const [concurrent] = await dbOrTx
        .select()
        .from(schema.userAccounts)
        .where(eq(schema.userAccounts.id, userId))
        .limit(1);
      if (concurrent) {
        return {
          userId: concurrent.id,
          secretCode: decryptSecretLoginCode(concurrent.secretCodeEncrypted),
          tokenVersion: concurrent.tokenVersion,
        };
      }
    } catch (err) {
      if (attempt < 4 && isSecretCodeHashUniqueViolation(err)) {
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

export async function verifyAccountTokenVersion(
  userId: string,
  tokenVersion: number,
): Promise<boolean> {
  const db = getDb();
  const [row] = await db
    .select({ tokenVersion: schema.userAccounts.tokenVersion })
    .from(schema.userAccounts)
    .where(eq(schema.userAccounts.id, userId))
    .limit(1);

  if (!row) {
    return tokenVersion === 1;
  }
  return row.tokenVersion === tokenVersion;
}

export async function revokeUserSessions(userId: string): Promise<void> {
  const db = getDb();
  const updated = await db
    .update(schema.userAccounts)
    .set({
      tokenVersion: sql`${schema.userAccounts.tokenVersion} + 1`,
      lastSeenAt: new Date(),
    })
    .where(eq(schema.userAccounts.id, userId))
    .returning({ id: schema.userAccounts.id });

  if (updated.length === 0) {
    const secretCode = generateSecretLoginCode();
    await db
      .insert(schema.userAccounts)
      .values({
        id: userId,
        secretCodeHash: hashSecretLoginCode(secretCode),
        secretCodeEncrypted: encryptSecretLoginCode(secretCode),
        tokenVersion: 2,
        lastSeenAt: new Date(),
      })
      .onConflictDoUpdate({
        target: schema.userAccounts.id,
        set: {
          tokenVersion: sql`${schema.userAccounts.tokenVersion} + 1`,
          lastSeenAt: new Date(),
        },
      });
  }
}

export async function getSessionInfo(
  sessionUserId: string | null,
): Promise<SessionInfoDTO & { tokenVersion: number | null }> {
  if (!sessionUserId) {
    return {
      authenticated: false,
      secretCode: null,
      tripCount: 0,
      tokenVersion: null,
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
    tokenVersion: account.tokenVersion,
  };
}

export async function recoverAccountBySecretCode(
  rawSecretCode: string,
  clientIp = "unknown",
): Promise<{ sessionUserId: string; secretCode: string; tokenVersion: number }> {
  await enforceDistributedRateLimit({
    key: `recover-session:${clientIp}`,
    limit: 15,
    windowMs: 60_000,
    message: "Too many login code attempts. Please wait a minute and try again.",
  });

  const lookupHash = hashSecretLoginCode(rawSecretCode);
  const db = getDb();

  const [account] = await db
    .select()
    .from(schema.userAccounts)
    .where(eq(schema.userAccounts.secretCodeHash, lookupHash))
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
    secretCode: decryptSecretLoginCode(account.secretCodeEncrypted),
    tokenVersion: account.tokenVersion,
  };
}
