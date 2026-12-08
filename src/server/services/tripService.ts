import { and, count, desc, eq, inArray, ne } from "drizzle-orm";
import {
  isValidUuid,
  type CreateTripInput,
  type JoinTripInput,
  type UpdateMemberInput,
  type UpdateTripInput,
} from "@/contracts/schemas";
import type {
  PermissionPreset,
  SyncStatusDTO,
  TripMemberDTO,
  TripPermissionsPolicy,
  TripType,
  TripWorkspaceDTO,
  UserTripListItemDTO,
} from "@/contracts/types";
import { resolvePermissionsPolicy } from "@/domain/permissions";
import { getDb, schema } from "@/server/db";
import { ensureUserAccount } from "./accountService";
import { AppError } from "./errors";
import { geocodeStopName } from "./geocodeService";
import {
  type AuthContext,
  bumpTripVersions,
  generateInviteCode,
  loadTripWorkspaceDTO,
  mapMemberRow,
  pickAvatarColor,
  recordActivity,
  requireTripAndMember,
} from "./helpers";

function isInviteCodeUniqueViolation(err: unknown): boolean {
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
  return (
    constraint.includes("invite_code") ||
    detail.includes("invite_code") ||
    constraint === ""
  );
}

export async function createTrip(
  input: CreateTripInput,
  sessionUserId: string,
): Promise<{ tripId: string; inviteCode: string; secretCode: string }> {
  const db = getDb();

  const [originCoords, destCoords] = await Promise.all([
    input.originLat != null && input.originLng != null
      ? Promise.resolve({ lat: input.originLat, lng: input.originLng })
      : geocodeStopName(input.origin),
    input.destinationLat != null && input.destinationLng != null
      ? Promise.resolve({ lat: input.destinationLat, lng: input.destinationLng })
      : geocodeStopName(input.destination),
  ]);

  const resolvedPolicy = resolvePermissionsPolicy(
    input.permissionPreset,
    input.permissionsPolicy,
  );

  for (let attempt = 0; attempt < 5; attempt++) {
    const inviteCode = generateInviteCode("TRP");
    try {
      return await db.transaction(async (tx) => {
        const [trip] = await tx
          .insert(schema.trips)
          .values({
            name: input.name,
            origin: input.origin,
            destination: input.destination,
            startDate: input.startDate,
            endDate: input.endDate,
            baseCurrency: input.baseCurrency,
            timezone: input.timezone,
            tripType: input.tripType,
            permissionPreset: input.permissionPreset,
            permissionsPolicy: resolvedPolicy,
            budgetMinor: input.budgetMinor ?? null,
            inviteCode,
            status: "ACTIVE",
            isDemo: false,
          })
          .returning();

        const [creator] = await tx
          .insert(schema.tripMembers)
          .values({
            tripId: trip.id,
            userId: sessionUserId,
            displayName: input.creatorName,
            email: input.creatorEmail || null,
            upiId: input.creatorUpiId || null,
            avatarColor: pickAvatarColor(0),
            role: "ADMIN",
            isCreator: true,
            status: "ACTIVE",
            joinedAt: new Date(),
          })
          .returning();

        if (input.tripType === "ROUND_TRIP") {
          const [originStop, destStop, returnHomeStop] = await tx
            .insert(schema.routeStops)
            .values([
              {
                tripId: trip.id,
                name: input.origin,
                stopRole: "ORIGIN",
                legPhase: "OUTBOUND",
                orderIndex: 0,
                lat: originCoords?.lat ?? null,
                lng: originCoords?.lng ?? null,
              },
              {
                tripId: trip.id,
                name: input.destination,
                stopRole: "DESTINATION",
                legPhase: "OUTBOUND",
                orderIndex: 1,
                lat: destCoords?.lat ?? null,
                lng: destCoords?.lng ?? null,
              },
              {
                tripId: trip.id,
                name: input.origin,
                stopRole: "RETURN_HOME",
                legPhase: "RETURN",
                orderIndex: 2,
                lat: originCoords?.lat ?? null,
                lng: originCoords?.lng ?? null,
              },
            ])
            .returning();

          await tx.insert(schema.routeLegs).values([
            {
              tripId: trip.id,
              fromStopId: originStop.id,
              toStopId: destStop.id,
              legPhase: "OUTBOUND",
              travelMode: input.initialTravelMode,
            },
            {
              tripId: trip.id,
              fromStopId: destStop.id,
              toStopId: returnHomeStop.id,
              legPhase: "RETURN",
              travelMode: input.returnTravelMode,
            },
          ]);
        } else {
          const [originStop, destStop] = await tx
            .insert(schema.routeStops)
            .values([
              {
                tripId: trip.id,
                name: input.origin,
                stopRole: "ORIGIN",
                legPhase: "OUTBOUND",
                orderIndex: 0,
                lat: originCoords?.lat ?? null,
                lng: originCoords?.lng ?? null,
              },
              {
                tripId: trip.id,
                name: input.destination,
                stopRole: "DESTINATION",
                legPhase: "OUTBOUND",
                orderIndex: 1,
                lat: destCoords?.lat ?? null,
                lng: destCoords?.lng ?? null,
              },
            ])
            .returning();

          await tx.insert(schema.routeLegs).values({
            tripId: trip.id,
            fromStopId: originStop.id,
            toStopId: destStop.id,
            legPhase: "OUTBOUND",
            travelMode: input.initialTravelMode,
          });
        }

        const account = await ensureUserAccount(tx, sessionUserId);

        await recordActivity(tx, {
          tripId: trip.id,
          actorMemberId: creator.id,
          actorName: creator.displayName,
          action: "TRIP_CREATED",
          summary: `${creator.displayName} created ${input.tripType === "ROUND_TRIP" ? "round trip" : "trip"} "${trip.name}" (${trip.origin} → ${trip.destination})`,
        });

        return {
          tripId: trip.id,
          inviteCode: trip.inviteCode,
          secretCode: account.secretCode,
        };
      });
    } catch (err) {
      if (attempt < 4 && isInviteCodeUniqueViolation(err)) {
        continue;
      }
      throw err;
    }
  }

  throw new AppError(500, "INVITE_GENERATION_FAILED", "Could not allocate a unique invite code");
}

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

    // Showcase independent parallel travel: Karan rides Bike on Delhi -> Jaipur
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
      if (attempt < maxAttempts - 1 && isInviteCodeUniqueViolation(err)) {
        continue;
      }
      throw err;
    }
  }

  throw new AppError(500, "INVITE_GENERATION_FAILED", "Could not allocate demo invite code");
}

export async function listTripsForSession(
  sessionUserId: string | null,
): Promise<UserTripListItemDTO[]> {
  if (!sessionUserId) return [];
  const db = getDb();

  const memberships = await db
    .select({
      trip: schema.trips,
      member: schema.tripMembers,
    })
    .from(schema.tripMembers)
    .innerJoin(schema.trips, eq(schema.tripMembers.tripId, schema.trips.id))
    .where(eq(schema.tripMembers.userId, sessionUserId))
    .orderBy(desc(schema.trips.createdAt));

  if (memberships.length === 0) return [];

  const tripIds = [...new Set(memberships.map((m) => m.trip.id))];
  const memberCounts = await db
    .select({
      tripId: schema.tripMembers.tripId,
      memberCount: count(schema.tripMembers.id),
    })
    .from(schema.tripMembers)
    .where(inArray(schema.tripMembers.tripId, tripIds))
    .groupBy(schema.tripMembers.tripId);

  const countByTripId = new Map(
    memberCounts.map((row) => [row.tripId, Number(row.memberCount)]),
  );

  return memberships.map((row) => ({
    tripId: row.trip.id,
    name: row.trip.name,
    origin: row.trip.origin,
    destination: row.trip.destination,
    startDate: row.trip.startDate,
    endDate: row.trip.endDate,
    baseCurrency: row.trip.baseCurrency as UserTripListItemDTO["baseCurrency"],
    tripType: row.trip.tripType as TripType,
    status: row.trip.status as UserTripListItemDTO["status"],
    inviteCode: row.trip.inviteCode,
    isDemo: row.trip.isDemo,
    memberRole: row.member.role as UserTripListItemDTO["memberRole"],
    isCreator: row.member.isCreator,
    memberStatus: row.member.status as UserTripListItemDTO["memberStatus"],
    displayName: row.member.displayName,
    memberCount: countByTripId.get(row.trip.id) ?? 1,
  }));
}

export async function getInvitePreview(inviteCode: string) {
  const db = getDb();
  const normalized = inviteCode.trim().toUpperCase();
  const [trip] = await db
    .select()
    .from(schema.trips)
    .where(eq(schema.trips.inviteCode, normalized))
    .limit(1);

  if (!trip) {
    throw new AppError(404, "INVITE_NOT_FOUND", "No trip found for that invite code");
  }

  const [{ memberCount }] = await db
    .select({ memberCount: count(schema.tripMembers.id) })
    .from(schema.tripMembers)
    .where(eq(schema.tripMembers.tripId, trip.id));

  return {
    tripId: trip.id,
    name: trip.name,
    origin: trip.origin,
    destination: trip.destination,
    startDate: trip.startDate,
    endDate: trip.endDate,
    baseCurrency: trip.baseCurrency,
    tripType: trip.tripType,
    status: trip.status,
    isDemo: trip.isDemo,
    memberCount: Number(memberCount),
  };
}

export async function joinTripByInviteCode(
  input: JoinTripInput,
  sessionUserId: string,
): Promise<{
  tripId: string;
  member: TripMemberDTO;
  alreadyMember: boolean;
  secretCode: string;
}> {
  const db = getDb();
  const normalized = input.inviteCode.trim().toUpperCase();

  return db.transaction(async (tx) => {
    const account = await ensureUserAccount(tx, sessionUserId);
    const [trip] = await tx
      .select()
      .from(schema.trips)
      .where(eq(schema.trips.inviteCode, normalized))
      .limit(1)
      .for("update");

    if (!trip) {
      throw new AppError(404, "INVITE_NOT_FOUND", "Invalid invite code");
    }

    const [existing] = await tx
      .select()
      .from(schema.tripMembers)
      .where(
        and(
          eq(schema.tripMembers.tripId, trip.id),
          eq(schema.tripMembers.userId, sessionUserId),
        ),
      )
      .limit(1);

    if (existing) {
      return {
        tripId: trip.id,
        member: mapMemberRow(existing),
        alreadyMember: true,
        secretCode: account.secretCode,
      };
    }

    if (trip.status !== "ACTIVE") {
      throw new AppError(
        400,
        "TRIP_CLOSED",
        "This trip is already closed and no longer accepting new members.",
      );
    }

    const currentMembers = await tx
      .select({ id: schema.tripMembers.id })
      .from(schema.tripMembers)
      .where(eq(schema.tripMembers.tripId, trip.id));

    const [created] = await tx
      .insert(schema.tripMembers)
      .values({
        tripId: trip.id,
        userId: sessionUserId,
        displayName: input.displayName,
        email: input.email || null,
        upiId: input.upiId || null,
        avatarColor: pickAvatarColor(currentMembers.length),
        role: "MEMBER",
        isCreator: false,
        status: "ACTIVE",
        joinedAt: new Date(),
      })
      .onConflictDoNothing()
      .returning();

    if (!created) {
      const [concurrentExisting] = await tx
        .select()
        .from(schema.tripMembers)
        .where(
          and(
            eq(schema.tripMembers.tripId, trip.id),
            eq(schema.tripMembers.userId, sessionUserId),
          ),
        )
        .limit(1);
      if (concurrentExisting) {
        return {
          tripId: trip.id,
          member: mapMemberRow(concurrentExisting),
          alreadyMember: true,
          secretCode: account.secretCode,
        };
      }
      throw new AppError(409, "JOIN_CONFLICT", "Could not join trip due to a concurrent update.");
    }

    await bumpTripVersions(tx, trip.id);
    await recordActivity(tx, {
      tripId: trip.id,
      actorMemberId: created.id,
      actorName: created.displayName,
      action: "MEMBER_JOINED",
      summary: `${created.displayName} joined the trip via invite link`,
    });

    return {
      tripId: trip.id,
      member: mapMemberRow(created),
      alreadyMember: false,
      secretCode: account.secretCode,
    };
  });
}

export async function getTripWorkspace(
  tripId: string,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  return loadTripWorkspaceDTO(tripId, auth);
}

export async function updateTripSettings(
  tripId: string,
  input: UpdateTripInput,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  const db = getDb();

  await db.transaction(async (tx) => {
    const { trip, member, permissions } = await requireTripAndMember(
      tx,
      tripId,
      auth,
      { requireActiveTrip: true, forUpdate: true },
    );

    if (!permissions.canEditTripSettings) {
      throw new AppError(
        403,
        "ADMIN_REQUIRED",
        "Only an active Trip Admin can edit trip settings.",
      );
    }

    const wantsPolicyChange =
      input.permissionPreset !== undefined || input.permissionsPolicy !== undefined;
    if (wantsPolicyChange && !permissions.canEditPermissionsPolicy) {
      throw new AppError(
        403,
        "CREATOR_ONLY",
        "Only the Trip Creator can modify the trip permission policy.",
      );
    }

    if (input.baseCurrency && input.baseCurrency !== trip.baseCurrency) {
      const existingExp = await tx
        .select({ id: schema.expenses.id })
        .from(schema.expenses)
        .where(eq(schema.expenses.tripId, tripId))
        .limit(1);
      if (existingExp.length > 0) {
        throw new AppError(
          400,
          "CURRENCY_LOCKED",
          "Base currency cannot be changed after expenses have been logged.",
        );
      }
    }

    const nextStart = input.startDate ?? trip.startDate;
    const nextEnd = input.endDate ?? trip.endDate;
    if (nextEnd < nextStart) {
      throw new AppError(400, "INVALID_DATES", "End date must be on or after start date");
    }

    const nextPreset = (input.permissionPreset ??
      trip.permissionPreset) as PermissionPreset;
    const nextPolicy = resolvePermissionsPolicy(
      nextPreset,
      input.permissionsPolicy ??
        (trip.permissionsPolicy as TripPermissionsPolicy),
    );

    await tx
      .update(schema.trips)
      .set({
        name: input.name ?? trip.name,
        startDate: nextStart,
        endDate: nextEnd,
        baseCurrency: input.baseCurrency ?? trip.baseCurrency,
        timezone: input.timezone ?? trip.timezone,
        permissionPreset: nextPreset,
        permissionsPolicy: nextPolicy,
        budgetMinor:
          input.budgetMinor !== undefined ? input.budgetMinor : trip.budgetMinor,
      })
      .where(eq(schema.trips.id, tripId));

    if (input.categoryBudgets !== undefined) {
      await tx
        .delete(schema.categoryBudgets)
        .where(eq(schema.categoryBudgets.tripId, tripId));
      if (input.categoryBudgets.length > 0) {
        await tx.insert(schema.categoryBudgets).values(
          input.categoryBudgets.map((b) => ({
            tripId,
            category: b.category,
            limitMinor: b.limitMinor,
          })),
        );
      }
    }

    await bumpTripVersions(tx, tripId);
    await recordActivity(tx, {
      tripId,
      actorMemberId: member.id,
      actorName: member.displayName,
      action: "TRIP_UPDATED",
      summary: wantsPolicyChange
        ? `${member.displayName} updated trip settings & permissions (${nextPreset})`
        : `${member.displayName} updated trip settings`,
    });
  });

  return loadTripWorkspaceDTO(tripId, auth);
}

export async function closeTrip(
  tripId: string,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  const db = getDb();

  await db.transaction(async (tx) => {
    const { trip, member, permissions } = await requireTripAndMember(
      tx,
      tripId,
      auth,
      { requireActiveTrip: true, forUpdate: true },
    );
    if (!permissions.canEditTripSettings) {
      throw new AppError(
        403,
        "ADMIN_REQUIRED",
        "Only an active Trip Admin can close the trip.",
      );
    }
    if (trip.status === "CLOSED") return;

    await tx
      .update(schema.trips)
      .set({ status: "CLOSED", closedAt: new Date() })
      .where(eq(schema.trips.id, tripId));

    await bumpTripVersions(tx, tripId);
    await recordActivity(tx, {
      tripId,
      actorMemberId: member.id,
      actorName: member.displayName,
      action: "TRIP_CLOSED",
      summary: `${member.displayName} closed the trip and finalized settlement`,
    });
  });

  return loadTripWorkspaceDTO(tripId, auth);
}

export async function reopenTrip(
  tripId: string,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  const db = getDb();

  await db.transaction(async (tx) => {
    const { trip, member, permissions } = await requireTripAndMember(
      tx,
      tripId,
      auth,
      { forUpdate: true },
    );
    if (!permissions.canEditTripSettings) {
      throw new AppError(
        403,
        "ADMIN_REQUIRED",
        "Only an active Trip Admin can reopen the trip.",
      );
    }
    if (trip.status === "ACTIVE") return;

    await tx
      .update(schema.trips)
      .set({ status: "ACTIVE", closedAt: null })
      .where(eq(schema.trips.id, tripId));

    await bumpTripVersions(tx, tripId);
    await recordActivity(tx, {
      tripId,
      actorMemberId: member.id,
      actorName: member.displayName,
      action: "TRIP_REOPENED",
      summary: `${member.displayName} reopened the trip for further edits`,
    });
  });

  return loadTripWorkspaceDTO(tripId, auth);
}

export async function updateTripMember(
  tripId: string,
  targetMemberId: string,
  input: UpdateMemberInput,
  auth: AuthContext,
): Promise<TripWorkspaceDTO> {
  if (!isValidUuid(targetMemberId)) {
    throw new AppError(400, "INVALID_ID", "Invalid member ID format");
  }
  const db = getDb();

  await db.transaction(async (tx) => {
    const { trip, member: actor, permissions } = await requireTripAndMember(
      tx,
      tripId,
      auth,
      { forUpdate: true },
    );
    const isSelf = actor.id === targetMemberId;

    if (!isSelf && !permissions.canManageMembers) {
      throw new AppError(
        403,
        "ADMIN_REQUIRED",
        "Only an active Trip Admin can edit other members.",
      );
    }

    const [target] = await tx
      .select()
      .from(schema.tripMembers)
      .where(
        and(
          eq(schema.tripMembers.id, targetMemberId),
          eq(schema.tripMembers.tripId, tripId),
        ),
      )
      .limit(1);

    if (!target) {
      throw new AppError(404, "MEMBER_NOT_FOUND", "Trip member not found");
    }

    const wantsParticipationOrRoleMutation =
      input.role !== undefined ||
      input.status !== undefined ||
      input.joinedAt !== undefined ||
      input.leftAt !== undefined ||
      input.entryStopId !== undefined ||
      input.exitStopId !== undefined;

    if (trip.status !== "ACTIVE" && wantsParticipationOrRoleMutation) {
      throw new AppError(
        400,
        "TRIP_CLOSED",
        "This trip is closed. Reopen it as Admin before changing roles, participation status, or stop windows.",
      );
    }

    const wantsSelfLeave = isSelf && input.status === "LEFT";

    if (!permissions.canManageMembers) {
      const adminOnlyAlwaysBlocked =
        input.role !== undefined ||
        input.joinedAt !== undefined ||
        input.entryStopId !== undefined ||
        input.status === "ACTIVE";

      if (adminOnlyAlwaysBlocked) {
        throw new AppError(
          403,
          "ADMIN_REQUIRED",
          "Only an active Trip Admin can change roles, join windows, or reactivate members.",
        );
      }

      if (
        (input.leftAt !== undefined || input.exitStopId !== undefined) &&
        !wantsSelfLeave
      ) {
        throw new AppError(
          403,
          "ADMIN_REQUIRED",
          "Only an active Trip Admin can edit exit bounds without leaving.",
        );
      }

      if (wantsSelfLeave && trip.status !== "ACTIVE") {
        throw new AppError(
          400,
          "TRIP_CLOSED",
          "This trip is closed. Reopen it as Admin before changing participation.",
        );
      }

      if (wantsSelfLeave && target.status === "LEFT") {
        throw new AppError(
          400,
          "ALREADY_LEFT",
          "You have already left this trip.",
        );
      }
    }

    // Immutable Trip Creator invariants
    if (target.isCreator) {
      if (input.role === "MEMBER") {
        throw new AppError(
          403,
          "CREATOR_IMMUTABLE",
          "The Trip Creator cannot be demoted from Admin.",
        );
      }
      if (input.status === "LEFT") {
        throw new AppError(
          403,
          "CREATOR_IMMUTABLE",
          "The Trip Creator cannot be marked as Left.",
        );
      }
    }

    if (input.role === "MEMBER" && target.role === "ADMIN") {
      const otherAdmins = await tx
        .select({ id: schema.tripMembers.id })
        .from(schema.tripMembers)
        .where(
          and(
            eq(schema.tripMembers.tripId, tripId),
            eq(schema.tripMembers.role, "ADMIN"),
            ne(schema.tripMembers.id, targetMemberId),
          ),
        );
      if (otherAdmins.length === 0) {
        throw new AppError(
          400,
          "LAST_ADMIN",
          "Cannot demote the only remaining Trip Admin.",
        );
      }
    }

    const nextEntryStopId =
      input.entryStopId !== undefined ? input.entryStopId : target.entryStopId;
    const nextExitStopId =
      input.exitStopId !== undefined ? input.exitStopId : target.exitStopId;

    if (nextEntryStopId || nextExitStopId) {
      const stops = await tx
        .select({ id: schema.routeStops.id, orderIndex: schema.routeStops.orderIndex })
        .from(schema.routeStops)
        .where(eq(schema.routeStops.tripId, tripId));
      const orderById = new Map(stops.map((s) => [s.id, s.orderIndex]));

      if (nextEntryStopId && !orderById.has(nextEntryStopId)) {
        throw new AppError(400, "INVALID_STOP", "Entry stop does not belong to this trip");
      }
      if (nextExitStopId && !orderById.has(nextExitStopId)) {
        throw new AppError(400, "INVALID_STOP", "Exit stop does not belong to this trip");
      }
      if (nextEntryStopId && nextExitStopId) {
        const entryOrder = orderById.get(nextEntryStopId)!;
        const exitOrder = orderById.get(nextExitStopId)!;
        if (exitOrder < entryOrder) {
          throw new AppError(
            400,
            "INVALID_STOP_RANGE",
            "Exit stop cannot be earlier in the route than entry stop.",
          );
        }
      }
    }

    const nextStatus = input.status ?? (target.status as "ACTIVE" | "LEFT");
    let nextLeftAt: Date | null;
    if (nextStatus === "ACTIVE") {
      nextLeftAt = null;
    } else {
      if (input.leftAt === null) {
        throw new AppError(
          400,
          "INVALID_MEMBER_DATES",
          "Members marked as LEFT must have a leave timestamp.",
        );
      }
      nextLeftAt =
        input.leftAt !== undefined
          ? new Date(input.leftAt)
          : (target.leftAt ?? new Date());
    }

    const nextJoinedAt = input.joinedAt ? new Date(input.joinedAt) : target.joinedAt;
    if (nextLeftAt && nextLeftAt.getTime() < nextJoinedAt.getTime()) {
      throw new AppError(
        400,
        "INVALID_MEMBER_DATES",
        "Exit timestamp cannot be earlier than join timestamp.",
      );
    }

    await tx
      .update(schema.tripMembers)
      .set({
        displayName: input.displayName ?? target.displayName,
        role: input.role ?? target.role,
        status: nextStatus,
        joinedAt: nextJoinedAt,
        leftAt: nextLeftAt,
        entryStopId: nextEntryStopId,
        exitStopId: nextExitStopId,
        upiId: input.upiId !== undefined ? input.upiId : target.upiId,
      })
      .where(eq(schema.tripMembers.id, targetMemberId));

    await bumpTripVersions(tx, tripId);

    const statusChangeMsg =
      input.status === "LEFT" && target.status !== "LEFT"
        ? isSelf
          ? `${target.displayName} left the trip early (excluded from subsequent expenses)`
          : `${actor.displayName} marked ${target.displayName} as left (excluded from subsequent expenses)`
        : input.status === "ACTIVE" && target.status === "LEFT"
          ? `${actor.displayName} marked ${target.displayName} active again`
          : input.role && input.role !== target.role
            ? `${actor.displayName} changed ${target.displayName}'s role to ${input.role}`
            : `${actor.displayName} updated ${target.displayName}'s profile`;

    await recordActivity(tx, {
      tripId,
      actorMemberId: actor.id,
      actorName: actor.displayName,
      action: "MEMBER_UPDATED",
      summary: statusChangeMsg,
    });
  });

  return loadTripWorkspaceDTO(tripId, auth);
}

export async function verifyDemoSwitchMember(
  tripId: string,
  memberId: string,
): Promise<TripMemberDTO> {
  if (!isValidUuid(tripId) || !isValidUuid(memberId)) {
    throw new AppError(400, "INVALID_ID", "Invalid trip or member ID format");
  }
  const db = getDb();
  const [trip] = await db
    .select()
    .from(schema.trips)
    .where(eq(schema.trips.id, tripId))
    .limit(1);

  if (!trip) {
    throw new AppError(404, "TRIP_NOT_FOUND", "Trip not found");
  }
  if (!trip.isDemo) {
    throw new AppError(
      403,
      "DEMO_ONLY",
      "Role switching is strictly limited to demo sandbox trips.",
    );
  }

  const [member] = await db
    .select()
    .from(schema.tripMembers)
    .where(
      and(
        eq(schema.tripMembers.id, memberId),
        eq(schema.tripMembers.tripId, tripId),
      ),
    )
    .limit(1);

  if (!member) {
    throw new AppError(404, "MEMBER_NOT_FOUND", "Demo member not found");
  }

  return mapMemberRow(member);
}

export async function getSyncStatus(
  tripId: string,
  sinceEventVersion: number,
  auth: AuthContext,
): Promise<SyncStatusDTO> {
  const db = getDb();
  const { trip } = await requireTripAndMember(db, tripId, auth);
  return {
    changed: trip.eventVersion > sinceEventVersion,
    eventVersion: trip.eventVersion,
    routeVersion: trip.routeVersion,
  };
}
