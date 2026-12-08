import { resolvePermissionsPolicy } from "@/domain/permissions";
import { getDb, schema } from "@/server/db";
import { ensureUserAccount } from "@/server/services/accountService";
import { AppError, isUniqueViolationFor } from "@/server/services/errors";
import { generateInviteCode, pickAvatarColor } from "@/server/services/helpers";

export async function createDemoRajasthanTrip(
  sessionUserId: string,
  options?: { fixedInviteCode?: string },
): Promise<{ tripId: string; inviteCode: string; secretCode: string }> {
  const db = getDb();
  const maxAttempts = options?.fixedInviteCode ? 1 : 5;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const inviteCode = options?.fixedInviteCode ?? generateInviteCode("RAJ");
    try {
      return await db.transaction(async (tx) => {
        const [trip] = await tx
          .insert(schema.trips)
          .values({
            name: "Rajasthan Heritage Loop",
            origin: "Delhi",
            destination: "Udaipur",
            startDate: "2026-12-01",
            endDate: "2026-12-06",
            baseCurrency: "INR",
            timezone: "Asia/Kolkata",
            tripType: "ONE_WAY",
            permissionPreset: "BALANCED",
            permissionsPolicy: resolvePermissionsPolicy("BALANCED"),
            budgetMinor: 2_000_000,
            inviteCode,
            status: "ACTIVE",
            isDemo: true,
            routeVersion: 2,
            eventVersion: 5,
          })
          .returning();

        const [delhi, jaipur, ajmer, pushkar, udaipur] = await tx
          .insert(schema.routeStops)
          .values([
            {
              tripId: trip.id,
              name: "Delhi",
              stopRole: "ORIGIN",
              legPhase: "OUTBOUND",
              orderIndex: 0,
              departureAt: new Date("2026-12-01T06:10:00+05:30"),
              notes: "Board Ajmer Shatabdi Express from New Delhi Railway Station",
              lat: 28.6139,
              lng: 77.209,
            },
            {
              tripId: trip.id,
              name: "Jaipur",
              stopRole: "INTERMEDIATE",
              legPhase: "OUTBOUND",
              orderIndex: 1,
              arrivalAt: new Date("2026-12-01T10:45:00+05:30"),
              departureAt: new Date("2026-12-03T09:00:00+05:30"),
              durationMinutes: 2775,
              notes: "Amber Fort, Hawa Mahal & Bapu Bazaar heritage stay",
              lat: 26.9124,
              lng: 75.7873,
            },
            {
              tripId: trip.id,
              name: "Ajmer",
              stopRole: "INTERMEDIATE",
              legPhase: "OUTBOUND",
              orderIndex: 2,
              arrivalAt: new Date("2026-12-03T11:30:00+05:30"),
              departureAt: new Date("2026-12-03T17:00:00+05:30"),
              durationMinutes: 330,
              notes: "Added mid-trip! Ana Sagar Lake & Dargah stopover",
              lat: 26.4499,
              lng: 74.6399,
            },
            {
              tripId: trip.id,
              name: "Pushkar",
              stopRole: "INTERMEDIATE",
              legPhase: "OUTBOUND",
              orderIndex: 3,
              arrivalAt: new Date("2026-12-03T17:45:00+05:30"),
              departureAt: new Date("2026-12-05T08:00:00+05:30"),
              durationMinutes: 2295,
              notes: "Neha joins on Day 4! Sunset ghats & scooter ride",
              lat: 26.4897,
              lng: 74.5511,
            },
            {
              tripId: trip.id,
              name: "Udaipur",
              stopRole: "DESTINATION",
              legPhase: "OUTBOUND",
              orderIndex: 4,
              arrivalAt: new Date("2026-12-05T14:00:00+05:30"),
              departureAt: new Date("2026-12-06T20:00:00+05:30"),
              durationMinutes: 1800,
              notes: "Lake Pichola boat ride & City Palace finale",
              lat: 24.5854,
              lng: 73.7125,
            },
          ])
          .returning();

        const day1 = new Date("2026-12-01T09:00:00+05:30");
        const day4 = new Date("2026-12-04T10:30:00+05:30");

        const [aman, riya, karan, neha] = await tx
          .insert(schema.tripMembers)
          .values([
            {
              tripId: trip.id,
              userId: sessionUserId,
              displayName: "Aman",
              upiId: "aman.tripsplit@okicici",
              avatarColor: pickAvatarColor(0),
              role: "ADMIN",
              isCreator: true,
              status: "ACTIVE",
              joinedAt: day1,
            },
            {
              tripId: trip.id,
              userId: null,
              displayName: "Riya",
              upiId: "riya.tripsplit@okaxis",
              avatarColor: pickAvatarColor(1),
              role: "MEMBER",
              isCreator: false,
              status: "ACTIVE",
              joinedAt: day1,
            },
            {
              tripId: trip.id,
              userId: null,
              displayName: "Karan",
              upiId: "karan@oksbi",
              avatarColor: pickAvatarColor(2),
              role: "MEMBER",
              isCreator: false,
              status: "ACTIVE",
              joinedAt: day1,
            },
            {
              tripId: trip.id,
              userId: null,
              displayName: "Neha",
              upiId: "neha@ybl",
              avatarColor: pickAvatarColor(3),
              role: "MEMBER",
              isCreator: false,
              status: "ACTIVE",
              joinedAt: day4,
              entryStopId: pushkar.id,
            },
          ])
          .returning();

        const [leg1] = await tx
          .insert(schema.routeLegs)
          .values([
            {
              tripId: trip.id,
              fromStopId: delhi.id,
              toStopId: jaipur.id,
              legPhase: "OUTBOUND",
              travelMode: "TRAIN",
              estimatedMinutes: 275,
              notes: "Shatabdi Express",
            },
            {
              tripId: trip.id,
              fromStopId: jaipur.id,
              toStopId: ajmer.id,
              legPhase: "OUTBOUND",
              travelMode: "CAR",
              estimatedMinutes: 150,
              notes: "Shared Innova via NH48",
            },
            {
              tripId: trip.id,
              fromStopId: ajmer.id,
              toStopId: pushkar.id,
              legPhase: "OUTBOUND",
              travelMode: "CAR",
              estimatedMinutes: 40,
              notes: "Short ghat road transfer",
            },
            {
              tripId: trip.id,
              fromStopId: pushkar.id,
              toStopId: udaipur.id,
              legPhase: "OUTBOUND",
              travelMode: "BUS",
              estimatedMinutes: 340,
              notes: "Volvo AC coach",
            },
          ])
          .returning();

        const [bikeVariant] = await tx
          .insert(schema.routeLegVariants)
          .values({
            tripId: trip.id,
            legId: leg1.id,
            label: "Solo Bike Ride",
            travelMode: "BIKE",
          })
          .returning();

        await tx.insert(schema.routeLegVariantMembers).values({
          variantId: bikeVariant.id,
          legId: leg1.id,
          memberId: karan.id,
        });

        await tx.insert(schema.categoryBudgets).values([
          { tripId: trip.id, category: "STAY", limitMinor: 1_000_000 },
          { tripId: trip.id, category: "FOOD", limitMinor: 450_000 },
          { tripId: trip.id, category: "TRANSPORT", limitMinor: 350_000 },
        ]);

        const [hotelExp, dinnerExp, scooterExp] = await tx
          .insert(schema.expenses)
          .values([
            {
              tripId: trip.id,
              title: "Jaipur Heritage Hotel (Pre-booked)",
              category: "STAY",
              amountMinor: 900_000,
              originalAmountMinor: 900_000,
              originalCurrency: "INR",
              fxRateMicros: 1_000_000,
              incurredAt: new Date("2026-12-01T14:00:00+05:30"),
              incurredPrecision: "DATE",
              isAdvanceFixed: true,
              paidByMemberId: aman.id,
              splitType: "EQUAL",
              stopId: jaipur.id,
              notes: "Fixed upfront booking shared by Aman, Riya & Karan",
              createdByMemberId: aman.id,
            },
            {
              tripId: trip.id,
              title: "Chokhi Dhani Dinner (Day 2)",
              category: "FOOD",
              amountMinor: 240_000,
              originalAmountMinor: 240_000,
              originalCurrency: "INR",
              fxRateMicros: 1_000_000,
              incurredAt: new Date("2026-12-02T21:00:00+05:30"),
              incurredPrecision: "TIMESTAMP",
              isAdvanceFixed: false,
              paidByMemberId: riya.id,
              splitType: "EQUAL",
              stopId: jaipur.id,
              notes: "Neha had not joined yet (joined Day 4 at Pushkar)",
              createdByMemberId: riya.id,
            },
            {
              tripId: trip.id,
              title: "Pushkar Scooter Rentals (Day 4)",
              category: "TRANSPORT",
              amountMinor: 120_000,
              originalAmountMinor: 120_000,
              originalCurrency: "INR",
              fxRateMicros: 1_000_000,
              incurredAt: new Date("2026-12-04T14:30:00+05:30"),
              incurredPrecision: "TIMESTAMP",
              isAdvanceFixed: false,
              paidByMemberId: karan.id,
              splitType: "EQUAL",
              stopId: pushkar.id,
              notes: "Split among all 4 after Neha joined on Day 4",
              createdByMemberId: karan.id,
            },
          ])
          .returning();

        await tx.insert(schema.expenseSplits).values([
          { expenseId: hotelExp.id, memberId: aman.id, shareAmountMinor: 300_000 },
          { expenseId: hotelExp.id, memberId: riya.id, shareAmountMinor: 300_000 },
          { expenseId: hotelExp.id, memberId: karan.id, shareAmountMinor: 300_000 },

          { expenseId: dinnerExp.id, memberId: aman.id, shareAmountMinor: 80_000 },
          { expenseId: dinnerExp.id, memberId: riya.id, shareAmountMinor: 80_000 },
          { expenseId: dinnerExp.id, memberId: karan.id, shareAmountMinor: 80_000 },

          { expenseId: scooterExp.id, memberId: aman.id, shareAmountMinor: 30_000 },
          { expenseId: scooterExp.id, memberId: riya.id, shareAmountMinor: 30_000 },
          { expenseId: scooterExp.id, memberId: karan.id, shareAmountMinor: 30_000 },
          { expenseId: scooterExp.id, memberId: neha.id, shareAmountMinor: 30_000 },
        ]);

        await tx.insert(schema.activityLogs).values([
          {
            tripId: trip.id,
            actorMemberId: aman.id,
            actorName: "Aman",
            action: "EXPENSE_ADDED",
            summary: "Aman added Jaipur Heritage Hotel (₹9,000) as upfront fixed cost",
            involvedMemberIds: [aman.id, riya.id, karan.id],
            metadata: {
              kind: "EXPENSE",
              event: "CREATED",
              expenseId: hotelExp.id,
              title: hotelExp.title,
              category: "STAY",
              amountMinor: 900_000,
              paidByMemberId: aman.id,
              paidByName: "Aman",
              splitByMember: {
                [aman.id]: 300_000,
                [riya.id]: 300_000,
                [karan.id]: 300_000,
              },
            },
          },
          {
            tripId: trip.id,
            actorMemberId: riya.id,
            actorName: "Riya",
            action: "EXPENSE_ADDED",
            summary: "Riya paid ₹2,400 for Chokhi Dhani Dinner (Day 2)",
            involvedMemberIds: [riya.id, aman.id, karan.id],
            metadata: {
              kind: "EXPENSE",
              event: "CREATED",
              expenseId: dinnerExp.id,
              title: dinnerExp.title,
              category: "FOOD",
              amountMinor: 240_000,
              paidByMemberId: riya.id,
              paidByName: "Riya",
              splitByMember: {
                [aman.id]: 80_000,
                [riya.id]: 80_000,
                [karan.id]: 80_000,
              },
            },
          },
          {
            tripId: trip.id,
            actorMemberId: aman.id,
            actorName: "Aman",
            action: "STOP_INSERTED",
            summary: "Aman added intermediate stop Ajmer between Jaipur and Pushkar",
          },
          {
            tripId: trip.id,
            actorMemberId: neha.id,
            actorName: "Neha",
            action: "MEMBER_JOINED",
            summary: "Neha joined at Pushkar on Day 4 (Dec 4, 10:30 AM IST)",
          },
          {
            tripId: trip.id,
            actorMemberId: karan.id,
            actorName: "Karan",
            action: "EXPENSE_ADDED",
            summary: "Karan paid ₹1,200 for Pushkar Scooter Rentals (split across all 4)",
            involvedMemberIds: [karan.id, aman.id, riya.id, neha.id],
            metadata: {
              kind: "EXPENSE",
              event: "CREATED",
              expenseId: scooterExp.id,
              title: scooterExp.title,
              category: "TRANSPORT",
              amountMinor: 120_000,
              paidByMemberId: karan.id,
              paidByName: "Karan",
              splitByMember: {
                [aman.id]: 30_000,
                [riya.id]: 30_000,
                [karan.id]: 30_000,
                [neha.id]: 30_000,
              },
            },
          },
        ]);

        await tx.insert(schema.tripMessages).values([
          {
            tripId: trip.id,
            senderMemberId: aman.id,
            body: "Welcome to Rajasthan Heritage Loop! Check the Route tab for timings and pins.",
            createdAt: new Date("2026-12-01T09:15:00+05:30"),
          },
          {
            tripId: trip.id,
            senderMemberId: karan.id,
            body: "Taking my solo bike ride from Delhi to Jaipur — set as a parallel mode on Leg 1.",
            createdAt: new Date("2026-12-01T09:30:00+05:30"),
          },
          {
            tripId: trip.id,
            senderMemberId: riya.id,
            body: "Booked Chokhi Dhani dinner for Day 2. Neha won't be billed since she joins in Pushkar!",
            createdAt: new Date("2026-12-02T18:00:00+05:30"),
          },
          {
            tripId: trip.id,
            senderMemberId: neha.id,
            body: "Just joined at Pushkar for Day 4! Excited for the sunset ghats and scooter ride.",
            createdAt: new Date("2026-12-04T10:45:00+05:30"),
          },
        ]);

        const secretCode =
          sessionUserId === "demo-canonical-seed"
            ? ""
            : (await ensureUserAccount(tx, sessionUserId)).secretCode;
        return {
          tripId: trip.id,
          inviteCode: trip.inviteCode,
          secretCode,
        };
      });
    } catch (err) {
      if (
        attempt < maxAttempts - 1 &&
        isUniqueViolationFor(err, "invite_code", { allowBlankConstraint: true })
      ) {
        continue;
      }
      throw err;
    }
  }

  throw new AppError(
    500,
    "INVITE_GENERATION_FAILED",
    "Could not allocate demo invite code",
  );
}
