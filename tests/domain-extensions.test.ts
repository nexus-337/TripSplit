import { describe, expect, it } from "vitest";
import type {
  ActivityLogDTO,
  ExpenseDTO,
  SettlementPaymentDTO,
  TripMemberDTO,
} from "../src/contracts/types";
import { convertMinorToBase } from "../src/domain/currency";
import { buildPersonalActivityEntries } from "../src/domain/finance";
import {
  canDeleteStopFromRoute,
  canMoveStopInDirection,
  computeCurrentTripStage,
  planConvertToOneWay,
} from "../src/domain/route";
import {
  formatDateTimeInputInZone,
  formatLocalDateInZone,
  isValidIanaTimeZone,
  localDateTimeToUtcIso,
  zonedDateTimeInputToUtcIso,
} from "../src/domain/timezone";

function makeMember(
  id: string,
  displayName: string,
  role: "ADMIN" | "MEMBER" = "MEMBER",
): TripMemberDTO {
  return {
    id,
    tripId: "trip-1",
    displayName,
    email: null,
    avatarColor: "#22d3ee",
    role,
    isCreator: role === "ADMIN",
    status: "ACTIVE",
    joinedAt: "2026-12-01T00:00:00.000Z",
    leftAt: null,
    entryStopId: null,
    exitStopId: null,
    upiId: null,
  };
}

describe("route helper extensions", () => {
  it("enforces round-trip anchor and phase boundaries when moving stops", () => {
    const roundTripStops = [
      { stopRole: "ORIGIN" as const, legPhase: "OUTBOUND" as const },
      { stopRole: "INTERMEDIATE" as const, legPhase: "OUTBOUND" as const },
      { stopRole: "INTERMEDIATE" as const, legPhase: "OUTBOUND" as const },
      { stopRole: "DESTINATION" as const, legPhase: "OUTBOUND" as const },
      { stopRole: "RETURN_STOP" as const, legPhase: "RETURN" as const },
      { stopRole: "RETURN_STOP" as const, legPhase: "RETURN" as const },
      { stopRole: "RETURN_HOME" as const, legPhase: "RETURN" as const },
    ];

    // Anchors are always locked in ROUND_TRIP
    expect(
      canMoveStopInDirection({
        stops: roundTripStops,
        index: 0,
        delta: 1,
        tripType: "ROUND_TRIP",
      }),
    ).toBe(false);
    expect(
      canMoveStopInDirection({
        stops: roundTripStops,
        index: 3,
        delta: -1,
        tripType: "ROUND_TRIP",
      }),
    ).toBe(false);
    expect(
      canMoveStopInDirection({
        stops: roundTripStops,
        index: 6,
        delta: -1,
        tripType: "ROUND_TRIP",
      }),
    ).toBe(false);

    // Outbound intermediate stops stay inside (ORIGIN, DESTINATION)
    expect(
      canMoveStopInDirection({
        stops: roundTripStops,
        index: 1,
        delta: -1,
        tripType: "ROUND_TRIP",
      }),
    ).toBe(false);
    expect(
      canMoveStopInDirection({
        stops: roundTripStops,
        index: 1,
        delta: 1,
        tripType: "ROUND_TRIP",
      }),
    ).toBe(true);
    expect(
      canMoveStopInDirection({
        stops: roundTripStops,
        index: 2,
        delta: 1,
        tripType: "ROUND_TRIP",
      }),
    ).toBe(false);

    // Return stops stay inside (DESTINATION, RETURN_HOME)
    expect(
      canMoveStopInDirection({
        stops: roundTripStops,
        index: 4,
        delta: -1,
        tripType: "ROUND_TRIP",
      }),
    ).toBe(false);
    expect(
      canMoveStopInDirection({
        stops: roundTripStops,
        index: 4,
        delta: 1,
        tripType: "ROUND_TRIP",
      }),
    ).toBe(true);
    expect(
      canMoveStopInDirection({
        stops: roundTripStops,
        index: 5,
        delta: 1,
        tripType: "ROUND_TRIP",
      }),
    ).toBe(false);
  });

  it("enforces stop deletion rules for 2-stop routes and round-trip anchors", () => {
    expect(
      canDeleteStopFromRoute({
        totalStops: 2,
        stopRole: "INTERMEDIATE",
        tripType: "ONE_WAY",
      }),
    ).toBe(false);
    expect(
      canDeleteStopFromRoute({
        totalStops: 4,
        stopRole: "DESTINATION",
        tripType: "ROUND_TRIP",
      }),
    ).toBe(false);
    expect(
      canDeleteStopFromRoute({
        totalStops: 4,
        stopRole: "RETURN_STOP",
        tripType: "ROUND_TRIP",
      }),
    ).toBe(true);
  });

  it("plans clean one-way conversion while preserving untouched outbound legs", () => {
    const plan = planConvertToOneWay({
      outboundStops: [{ id: "s1" }, { id: "s2" }, { id: "s3" }],
      existingLegs: [
        {
          fromStopId: "s1",
          toStopId: "s2",
          legPhase: "OUTBOUND",
          travelMode: "TRAIN",
          estimatedMinutes: 120,
          notes: "Shatabdi",
        },
        {
          fromStopId: "s2",
          toStopId: "s3",
          legPhase: "OUTBOUND",
          travelMode: "CAR",
          estimatedMinutes: null,
          notes: null,
        },
      ],
    });

    expect(plan.orderedStops.map((s) => s.stopRole)).toEqual([
      "ORIGIN",
      "INTERMEDIATE",
      "DESTINATION",
    ]);
    expect(plan.legs).toHaveLength(2);
    expect(plan.legs[0].travelMode).toBe("TRAIN");
    expect(plan.legs[0].notes).toBe("Shatabdi");
  });
});

describe("personal activity feed builder", () => {
  it("combines metadata activity logs with legacy expense & settlement backfill cleanly", () => {
    const alice = makeMember("m-alice", "Alice", "ADMIN");
    const bob = makeMember("m-bob", "Bob");
    const carol = makeMember("m-carol", "Carol");

    const expWithLog: ExpenseDTO = {
      id: "exp-1",
      tripId: "trip-1",
      title: "Jaipur Dinner",
      category: "FOOD",
      amountMinor: 300000,
      originalAmountMinor: 300000,
      originalCurrency: "INR",
      fxRateMicros: 1_000_000,
      incurredAt: "2026-12-02T14:00:00.000Z",
      incurredPrecision: "TIMESTAMP",
      isAdvanceFixed: false,
      paidByMemberId: alice.id,
      splitType: "EQUAL",
      stopId: null,
      notes: null,
      createdByMemberId: alice.id,
      version: 1,
      createdAt: "2026-12-02T14:05:00.000Z",
      splits: [
        { id: "sp-1", expenseId: "exp-1", memberId: alice.id, shareAmountMinor: 150000, rawWeightOrBps: null, isAdminOverride: false },
        { id: "sp-2", expenseId: "exp-1", memberId: bob.id, shareAmountMinor: 150000, rawWeightOrBps: null, isAdminOverride: false },
      ],
    };

    const legacyExp: ExpenseDTO = {
      ...expWithLog,
      id: "exp-legacy",
      title: "Morning Chai",
      amountMinor: 20000,
      originalAmountMinor: 20000,
      paidByMemberId: bob.id,
      createdByMemberId: bob.id,
      createdAt: "2026-12-01T08:00:00.000Z",
      splits: [
        { id: "sp-3", expenseId: "exp-legacy", memberId: alice.id, shareAmountMinor: 10000, rawWeightOrBps: null, isAdminOverride: false },
        { id: "sp-4", expenseId: "exp-legacy", memberId: bob.id, shareAmountMinor: 10000, rawWeightOrBps: null, isAdminOverride: false },
      ],
    };

    const unrelatedLog: ActivityLogDTO = {
      id: "log-unrelated",
      tripId: "trip-1",
      actorMemberId: bob.id,
      actorName: bob.displayName,
      action: "EXPENSE_ADDED",
      summary: "Bob paid Carol",
      involvedMemberIds: [bob.id, carol.id],
      metadata: {
        kind: "EXPENSE",
        event: "CREATED",
        expenseId: "exp-other",
        title: "Secret Gift",
        amountMinor: 50000,
        paidByMemberId: bob.id,
        paidByName: bob.displayName,
        splitByMember: { [bob.id]: 25000, [carol.id]: 25000 },
      },
      createdAt: "2026-12-02T15:00:00.000Z",
    };

    const aliceExpenseLog: ActivityLogDTO = {
      id: "log-exp-1",
      tripId: "trip-1",
      actorMemberId: alice.id,
      actorName: alice.displayName,
      action: "EXPENSE_ADDED",
      summary: "Alice added Jaipur Dinner",
      involvedMemberIds: [alice.id, bob.id],
      metadata: {
        kind: "EXPENSE",
        event: "CREATED",
        expenseId: expWithLog.id,
        title: expWithLog.title,
        amountMinor: expWithLog.amountMinor,
        paidByMemberId: alice.id,
        paidByName: alice.displayName,
        splitByMember: { [alice.id]: 150000, [bob.id]: 150000 },
      },
      createdAt: "2026-12-02T14:05:00.000Z",
    };

    const settlement: SettlementPaymentDTO = {
      id: "pay-1",
      tripId: "trip-1",
      fromMemberId: bob.id,
      toMemberId: alice.id,
      amountMinor: 140000,
      note: "UPI",
      recordedByMemberId: alice.id,
      paidAt: "2026-12-03T10:00:00.000Z",
      voidedAt: null,
    };

    const entries = buildPersonalActivityEntries({
      forMemberId: alice.id,
      baseCurrency: "INR",
      members: [alice, bob, carol],
      expenses: [expWithLog, legacyExp],
      settlementPayments: [settlement],
      activityLogs: [unrelatedLog, aliceExpenseLog],
    });

    expect(entries).toHaveLength(3);
    expect(entries.map((e) => e.id)).toEqual([
      "legacy-pay-pay-1",
      "log-exp-1",
      "legacy-exp-exp-legacy",
    ]);
    expect(entries[0].personalAmountLabel).toContain("Received +");
    expect(entries[1].personalAmountLabel).toContain("Owed to you +");
    expect(entries[2].personalAmountLabel).toContain("You owe");
  });

  it("preserves original creator attribution on deleted expense logs", () => {
    const alice = makeMember("m-alice", "Alice", "ADMIN");
    const bob = makeMember("m-bob", "Bob");
    const deletedLog: ActivityLogDTO = {
      id: "log-del-1",
      tripId: "trip-1",
      actorMemberId: bob.id,
      actorName: bob.displayName,
      action: "EXPENSE_DELETED",
      summary: "Bob deleted Hotel",
      involvedMemberIds: [alice.id, bob.id],
      metadata: {
        kind: "EXPENSE",
        event: "DELETED",
        expenseId: "exp-gone",
        title: "Hotel",
        amountMinor: 100000,
        createdByMemberId: alice.id,
        paidByMemberId: alice.id,
        paidByName: alice.displayName,
        splitByMember: { [alice.id]: 50000, [bob.id]: 50000 },
      },
      createdAt: "2026-12-04T12:00:00.000Z",
    };

    const entries = buildPersonalActivityEntries({
      forMemberId: bob.id,
      baseCurrency: "INR",
      members: [alice, bob],
      expenses: [],
      settlementPayments: [],
      activityLogs: [deletedLog],
    });

    expect(entries).toHaveLength(1);
    expect(entries[0].actorText).toContain("Originally created by Alice");
  });
});

describe("stage lookahead & currency safe integer guards", () => {
  it("advances past open-ended stops when a later stop has an arrival time", () => {
    const stage = computeCurrentTripStage({
      trip: {
        status: "ACTIVE",
        startDate: "2026-12-01",
        endDate: "2026-12-10",
        timezone: "Asia/Kolkata",
      },
      stops: [
        {
          id: "s1",
          tripId: "t1",
          name: "Delhi",
          stopRole: "ORIGIN",
          legPhase: "OUTBOUND",
          orderIndex: 0,
          arrivalAt: "2026-12-01T08:00:00+05:30",
          departureAt: null,
          durationMinutes: null,
          notes: null,
          lat: null,
          lng: null,
          version: 1,
          stopSpendMinor: 0,
        },
        {
          id: "s2",
          tripId: "t1",
          name: "Jaipur",
          stopRole: "INTERMEDIATE",
          legPhase: "OUTBOUND",
          orderIndex: 1,
          arrivalAt: null,
          departureAt: null,
          durationMinutes: null,
          notes: null,
          lat: null,
          lng: null,
          version: 1,
          stopSpendMinor: 0,
        },
        {
          id: "s3",
          tripId: "t1",
          name: "Udaipur",
          stopRole: "DESTINATION",
          legPhase: "OUTBOUND",
          orderIndex: 2,
          arrivalAt: "2026-12-05T10:00:00+05:30",
          departureAt: null,
          durationMinutes: null,
          notes: null,
          lat: null,
          lng: null,
          version: 1,
          stopSpendMinor: 0,
        },
      ],
      legs: [],
      now: new Date("2026-12-06T12:00:00+05:30"),
    });
    expect(stage.statusLabel).toBe("At Stop");
    expect(stage.headline).toContain("Udaipur");
  });

  it("throws instead of losing integer precision when FX conversion exceeds MAX_SAFE_INTEGER", () => {
    expect(() =>
      convertMinorToBase({
        originalAmountMinor: 900_000_000_000,
        originalCurrency: "JPY",
        baseCurrency: "KWD",
        fxRateMicros: 1_000_000_000,
      }),
    ).toThrow("safe integer range");
  });
});

describe("timezone formatting & cache eviction", () => {
  it("converts zoned inputs safely across more than 64 cached timezones", () => {
    expect(isValidIanaTimeZone("Asia/Kolkata")).toBe(true);
    expect(isValidIanaTimeZone("IST")).toBe(false);

    const utcIso = localDateTimeToUtcIso("2026-12-01", "14:30", "Asia/Kolkata");
    expect(utcIso).toBe("2026-12-01T09:00:00.000Z");
    expect(formatDateTimeInputInZone(utcIso, "Asia/Kolkata")).toBe(
      "2026-12-01T14:30",
    );
    expect(zonedDateTimeInputToUtcIso("2026-12-01T14:30", "Asia/Kolkata")).toBe(
      utcIso,
    );

    const zones = Intl.supportedValuesOf("timeZone").slice(0, 80);
    for (const tz of zones) {
      const dateStr = formatLocalDateInZone("2026-06-15T12:00:00.000Z", tz);
      expect(dateStr).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});
