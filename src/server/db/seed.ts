import { config } from "dotenv";
import { and, asc, eq, notExists } from "drizzle-orm";
import { createDemoRajasthanTrip } from "./fixtures/rajasthanDemo";
import { closeDb, getDb, schema } from "./index";

config({ path: ".env.local" });
config({ path: ".env" });

async function backfillCreators() {
  const db = getDb();
  const tripsMissingCreator = await db
    .select({ id: schema.trips.id })
    .from(schema.trips)
    .where(
      notExists(
        db
          .select({ id: schema.tripMembers.id })
          .from(schema.tripMembers)
          .where(
            and(
              eq(schema.tripMembers.tripId, schema.trips.id),
              eq(schema.tripMembers.isCreator, true),
            ),
          ),
      ),
    );

  for (const t of tripsMissingCreator) {
    const members = await db
      .select()
      .from(schema.tripMembers)
      .where(eq(schema.tripMembers.tripId, t.id))
      .orderBy(asc(schema.tripMembers.joinedAt));

    if (members.length === 0) continue;
    const firstAdmin = members.find((m) => m.role === "ADMIN") ?? members[0];
    await db
      .update(schema.tripMembers)
      .set({ isCreator: true, role: "ADMIN" })
      .where(eq(schema.tripMembers.id, firstAdmin.id));
  }
}

async function seed() {
  const db = getDb();
  try {
    await backfillCreators();

    const existing = await db
      .select({ id: schema.trips.id, inviteCode: schema.trips.inviteCode })
      .from(schema.trips)
      .where(eq(schema.trips.inviteCode, "RAJDEMO"))
      .limit(1);

    if (existing.length > 0) {
      console.log(
        `Canonical demo trip verified (backfilled creators): id=${existing[0].id}, inviteCode=${existing[0].inviteCode}`,
      );
      return;
    }

    const created = await createDemoRajasthanTrip("demo-canonical-seed", {
      fixedInviteCode: "RAJDEMO",
    });
    console.log(
      `Seeded Rajasthan Demo Trip: id=${created.tripId}, inviteCode=${created.inviteCode}`,
    );
  } finally {
    await closeDb();
  }
}

seed().catch((err) => {
  console.error("Failed to seed database:", err);
  process.exitCode = 1;
});
