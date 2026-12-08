import { drizzle, type NeonDatabase } from "drizzle-orm/neon-serverless";
import * as schema from "./schema";
import { AppError } from "@/server/services/errors";

export type TripSplitDb = NeonDatabase<typeof schema>;

declare global {
  var __tripsplitDb: TripSplitDb | undefined;
}

export function getDb(): TripSplitDb {
  if (globalThis.__tripsplitDb) {
    return globalThis.__tripsplitDb;
  }

  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new AppError(
      503,
      "DATABASE_NOT_CONFIGURED",
      "DATABASE_URL is not configured yet. Please add your Neon connection string to .env.local.",
    );
  }

  const db = drizzle({
    connection: {
      connectionString,
      max: 10,
      idleTimeoutMillis: 20_000,
      connectionTimeoutMillis: 10_000,
    },
    schema,
  });

  // Cache singleton unconditionally in both production and development to avoid leaking WebSocket pools
  globalThis.__tripsplitDb = db;

  return db;
}

export async function closeDb(): Promise<void> {
  const db = globalThis.__tripsplitDb as
    | (TripSplitDb & { $client?: { end?: () => Promise<void> } })
    | undefined;
  globalThis.__tripsplitDb = undefined;
  await db?.$client?.end?.();
}

export { schema };
