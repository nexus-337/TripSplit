import { config } from "dotenv";
import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "./index";
import { createDemoRajasthanTrip } from "@/server/services/tripService";

config({ path: ".env.local" });
config({ path: ".env" });

async function backfillCreators() {
  const db = getDb();
  const allTrips = await db.select({ id: schema.trips.id }).from(schema.trips);

  for (const t of allTrips) {
    const members = await db
      .select()
      .from(schema.tripMembers)
      .where(eq(schema.tripMembers.tripId, t.id))
      .orderBy(asc(schema.tripMembers.joinedAt));

    if (members.length === 0 || members.some((m) => m.isCreator)) {
      continue;
    }

    const firstAdmin = members.find((m) => m.role === "ADMIN") ?? members[0];
    await db
      .update(schema.tripMembers)
      .set({ isCreator: true, role: "ADMIN" })
      .where(eq(schema.tripMembers.id, firstAdmin.id));
  }
}

async function seed() {
  const db = getDb();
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
    process.exit(0);
  }

  const created = await createDemoRajasthanTrip("demo-canonical-seed", {
    fixedInviteCode: "RAJDEMO",
  });
  console.log(
    `Seeded Rajasthan Demo Trip: id=${created.tripId}, inviteCode=${created.inviteCode}`,
  );
  process.exit(0);
}

seed().catch((err) => {
  console.error("Failed to seed database:", err);
  process.exit(1);
});
