import { describe, expect, it } from "vitest";
import {
  convertMinorToBase,
  formatCurrency,
  majorToMinor,
  minorToMajorString,
  rateToMicros,
} from "../src/domain/currency";
import {
  evaluateGroupEligibility,
  evaluateMemberEligibility,
  formatDateTimeInputInZone,
  formatLocalDateInZone,
  getTripDayNumber,
  zonedDateTimeInputToUtcIso,
} from "../src/domain/eligibility";
import {
  computeDirectPairwiseBalances,
  computeExpenseSplits,
  computeMemberBalances,
  computeSimplifiedPersonalSummary,
  computeTripAnalytics,
  simplifyDebts,
} from "../src/domain/finance";
import {
  computeCurrentTripStage,
  findNearestStop,
  planRouteReorder,
  planStopDeletion,
  planStopInsertion,
} from "../src/domain/route";
import { PRESET_POLICIES } from "../src/domain/permissions";
import type {
  ExpenseDTO,
  SettlementPaymentDTO,
  TripMemberDTO,
  TripSummaryDTO,
} from "../src/contracts/types";

describe("currency domain", () => {
  it("parses decimal strings into minor units without float drift", () => {
    expect(majorToMinor("19.99", "INR")).toBe(1999);
    expect(majorToMinor("1000", "JPY")).toBe(1000);
    expect(majorToMinor("12.345", "KWD")).toBe(12345);
    expect(minorToMajorString(1999, "INR")).toBe("19.99");
    expect(minorToMajorString(1000, "JPY")).toBe("1000");
    expect(minorToMajorString(12345, "KWD")).toBe("12.345");
  });

  it("scales zero-decimal JPY to two-decimal INR accurately (no 100x bug)", () => {
    const baseMinor = convertMinorToBase({
      originalAmountMinor: 1000, // ¥1,000
      originalCurrency: "JPY",
      baseCurrency: "INR",
      fxRateMicros: rateToMicros(0.55), // 1 JPY = 0.55 INR
    });
    expect(baseMinor).toBe(55_000); // ₹550.00 = 55,000 paise
  });

  it("scales 3-decimal KWD to 2-decimal INR and 2-decimal INR to 0-decimal JPY", () => {
    const kwdToInr = convertMinorToBase({
      originalAmountMinor: 10_000, // 10.000 KWD
      originalCurrency: "KWD",
      baseCurrency: "INR",
      fxRateMicros: rateToMicros(277),
    });
    expect(kwdToInr).toBe(277_000); // ₹2,770.00

    const inrToJpy = convertMinorToBase({
      originalAmountMinor: 55_000, // ₹550.00
      originalCurrency: "INR",
      baseCurrency: "JPY",
      fxRateMicros: rateToMicros(1 / 0.55),
    });
    expect(inrToJpy).toBe(1000); // ¥1,000
  });

  it("formats negative currencies cleanly", () => {
    expect(formatCurrency(-290_000, "INR")).toContain("-");
  });

  it("parses leading-dot, trailing-dot, scientific notation, and -0.00 safely", () => {
    expect(majorToMinor(".50", "INR")).toBe(50);
    expect(majorToMinor("5.", "INR")).toBe(500);
    expect(majorToMinor(1e-2, "INR")).toBe(1);
    expect(majorToMinor("1e5", "JPY")).toBe(100_000);
    expect(Object.is(majorToMinor("-0.00", "INR"), 0)).toBe(true);
    expect(() => majorToMinor(".", "INR")).toThrow();
  });
});

describe("eligibility domain (timezone & same-day precision)", () => {
  const karan = {
    id: "karan",
    joinedAt: "2026-12-07T05:10:00.000Z", // 10:40 AM IST on 2026-12-07
    leftAt: null,
  };

  it("includes Karan on a date-only expense logged for the day he joined (no midnight bug)", () => {
    const res = evaluateMemberEligibility(karan, {
      incurredAt: "2026-12-07T00:00:00.000Z", // midnight UTC (05:30 AM IST on Dec 7)
      incurredPrecision: "DATE",
      timeZone: "Asia/Kolkata",
    });
    expect(res.eligible).toBe(true);
  });

  it("handles UTC vs IST day boundary cleanly (20:30 UTC = 02:00 AM next day IST)", () => {
    expect(
      formatLocalDateInZone("2026-12-07T20:30:00.000Z", "Asia/Kolkata"),
    ).toBe("2026-12-08");
    expect(
      getTripDayNumber("2026-12-07T20:30:00.000Z", "2026-12-05", "Asia/Kolkata"),
    ).toBe(4);
  });

  it("distinguishes sequential same-day TIMESTAMP expenses vs join time", () => {
    const neha = {
      id: "neha",
      joinedAt: "2026-12-07T04:47:00.000Z", // 10:17 IST
      leftAt: "2026-12-09T12:00:00.000Z",
    };

    const beforeJoin = evaluateMemberEligibility(neha, {
      incurredAt: "2026-12-07T04:45:00.000Z", // 10:15 IST
      incurredPrecision: "TIMESTAMP",
      timeZone: "Asia/Kolkata",
    });
    expect(beforeJoin).toEqual({
      memberId: "neha",
      eligible: false,
      reason: "JOINED_LATER",
    });

    const afterJoin = evaluateMemberEligibility(neha, {
      incurredAt: "2026-12-07T04:48:00.000Z", // 10:18 IST
      incurredPrecision: "TIMESTAMP",
      timeZone: "Asia/Kolkata",
    });
    expect(afterJoin.eligible).toBe(true);

    const afterLeave = evaluateMemberEligibility(neha, {
      incurredAt: "2026-12-10T06:00:00.000Z",
      incurredPrecision: "DATE",
      timeZone: "Asia/Kolkata",
    });
    expect(afterLeave).toEqual({
      memberId: "neha",
      eligible: false,
      reason: "LEFT_EARLY",
    });
  });

  it("evaluates mixed group join/leave windows accurately", () => {
    const group = [
      { id: "aman", joinedAt: "2026-12-01T00:00:00.000Z", leftAt: null },
      {
        id: "riya",
        joinedAt: "2026-12-01T00:00:00.000Z",
        leftAt: "2026-12-03T18:00:00.000Z",
      },
      { id: "neha", joinedAt: "2026-12-04T06:00:00.000Z", leftAt: null },
    ];
    const day4 = evaluateGroupEligibility(group, {
      incurredAt: "2026-12-04T10:00:00.000Z",
      incurredPrecision: "TIMESTAMP",
      timeZone: "Asia/Kolkata",
    });
    expect(day4.map((r) => [r.memberId, r.eligible])).toEqual([
      ["aman", true],
      ["riya", false],
      ["neha", true],
    ]);
  });

  it("round-trips datetime-local inputs in trip timezone regardless of host timezone", () => {
    const utcIso = zonedDateTimeInputToUtcIso("2026-12-07T14:30", "Asia/Kolkata");
    expect(utcIso).toBe("2026-12-07T09:00:00.000Z");
    expect(formatDateTimeInputInZone(utcIso, "Asia/Kolkata")).toBe(
      "2026-12-07T14:30",
    );

    const nyIso = zonedDateTimeInputToUtcIso("2026-07-15T10:15", "America/New_York");
    expect(nyIso).toBe("2026-07-15T14:15:00.000Z");
    expect(formatDateTimeInputInZone(nyIso, "America/New_York")).toBe(
      "2026-07-15T10:15",
    );
  });
});

describe("finance & debt simplification domain", () => {
  it("distributes odd minor units deterministically so sum === total", () => {
    const splits = computeExpenseSplits({
      totalAmountMinor: 10_000, // ₹100.00 across 3 people
      splitType: "EQUAL",
      participants: [
        { memberId: "m1" },
        { memberId: "m2" },
        { memberId: "m3" },
      ],
    });
    expect(splits.map((s) => s.shareAmountMinor).sort()).toEqual([3333, 3333, 3334]);
    expect(splits.reduce((a, b) => a + b.shareAmountMinor, 0)).toBe(10_000);
  });

  it("supports percentage bps and 1.5x weighted shares with exact conservation", () => {
    const pct = computeExpenseSplits({
      totalAmountMinor: 10_001,
      splitType: "PERCENTAGE",
      participants: [
        { memberId: "a", rawWeightOrBps: 3333 },
        { memberId: "b", rawWeightOrBps: 3333 },
        { memberId: "c", rawWeightOrBps: 3334 },
      ],
    });
    expect(pct.reduce((acc, s) => acc + s.shareAmountMinor, 0)).toBe(10_001);

    const weighted = computeExpenseSplits({
      totalAmountMinor: 45_000, // 1x + 1.5x + 2x = 4.5x => 10000, 15000, 20000
      splitType: "SHARES",
      participants: [
        { memberId: "a", rawWeightOrBps: 100 },
        { memberId: "b", rawWeightOrBps: 150 },
        { memberId: "c", rawWeightOrBps: 200 },
      ],
    });
    expect(weighted.map((w) => w.shareAmountMinor)).toEqual([10_000, 15_000, 20_000]);
  });

  it("rejects invalid exact split totals", () => {
    expect(() =>
      computeExpenseSplits({
        totalAmountMinor: 1000,
        splitType: "EXACT",
        participants: [
          { memberId: "a", exactAmountMinor: 400 },
          { memberId: "b", exactAmountMinor: 500 },
        ],
      }),
    ).toThrow();
  });

  it("collapses circular debts A->B->C->A to 0 transfers", () => {
    const transfers = simplifyDebts([
      { memberId: "A", netBalanceMinor: 0 },
      { memberId: "B", netBalanceMinor: 0 },
      { memberId: "C", netBalanceMinor: 0 },
    ]);
    expect(transfers).toEqual([]);
  });

  it("finds exact optimal minimum transactions using subgroup partition DP", () => {
    // Subgroup 1: A:+50, B:-50 (1 tx); Subgroup 2: C:+20, D:+30, E:-50 (2 tx) => total 3 tx
    // Compare naive greedy which could pair +50 with -50 (1 tx) or worse on +70/+30/-60/-40 vs +50/+20/-50/-20
    const transfers = simplifyDebts([
      { memberId: "A", netBalanceMinor: 7000 },
      { memberId: "B", netBalanceMinor: 3000 },
      { memberId: "C", netBalanceMinor: -5000 },
      { memberId: "D", netBalanceMinor: -2000 },
      { memberId: "E", netBalanceMinor: -3000 },
    ]);
    // Pair +3000/-3000 (1 tx), remaining +7000, -5000, -2000 (2 tx) => 3 transfers total!
    expect(transfers).toHaveLength(3);
  });

  it("handles larger groups > 12 via greedy fallback and zeroes every balance", () => {
    const nodes = Array.from({ length: 16 }, (_, idx) => ({
      memberId: `m${idx}`,
      netBalanceMinor: idx < 8 ? (idx + 1) * 100 : -(idx - 7) * 100,
    }));
    const transfers = simplifyDebts(nodes);
    expect(transfers.length).toBeLessThanOrEqual(15);

    const after = new Map(nodes.map((n) => [n.memberId, n.netBalanceMinor]));
    for (const tx of transfers) {
      after.set(tx.fromMemberId, (after.get(tx.fromMemberId) ?? 0) + tx.amountMinor);
      after.set(tx.toMemberId, (after.get(tx.toMemberId) ?? 0) - tx.amountMinor);
    }
    for (const val of after.values()) {
      expect(val).toBe(0);
    }
  });

  it("verifies Section 9 Rajasthan Trip + paid settlement carryover on trip reopen", () => {
    const trip: TripSummaryDTO = {
      id: "trip-1",
      name: "Rajasthan Trip",
      origin: "Delhi",
      destination: "Udaipur",
      startDate: "2026-12-01",
      endDate: "2026-12-06",
      baseCurrency: "INR",
      timezone: "Asia/Kolkata",
      tripType: "ONE_WAY",
      permissionPreset: "BALANCED",
      permissionsPolicy: PRESET_POLICIES.BALANCED,
      budgetMinor: null,
      inviteCode: "RAJ26X",
      status: "ACTIVE",
      closedAt: null,
      routeVersion: 1,
      eventVersion: 1,
      isDemo: true,
      hasExpenses: true,
      createdAt: "2026-12-01T06:00:00.000Z",
    };

    const members: TripMemberDTO[] = [
      {
        id: "aman",
        tripId: trip.id,
        displayName: "Aman",
        email: null,
        upiId: "aman@upi",
        avatarColor: "#10B981",
        role: "ADMIN",
        isCreator: true,
        status: "ACTIVE",
        joinedAt: "2026-12-01T06:00:00.000Z",
        leftAt: null,
        entryStopId: null,
        exitStopId: null,
      },
      {
        id: "riya",
        tripId: trip.id,
        displayName: "Riya",
        email: null,
        upiId: null,
        avatarColor: "#06B6D4",
        role: "MEMBER",
        isCreator: false,
        status: "ACTIVE",
        joinedAt: "2026-12-01T06:00:00.000Z",
        leftAt: null,
        entryStopId: null,
        exitStopId: null,
      },
      {
        id: "karan",
        tripId: trip.id,
        displayName: "Karan",
        email: null,
        upiId: null,
        avatarColor: "#6366F1",
        role: "MEMBER",
        isCreator: false,
        status: "ACTIVE",
        joinedAt: "2026-12-01T06:00:00.000Z",
        leftAt: null,
        entryStopId: null,
        exitStopId: null,
      },
      {
        id: "neha",
        tripId: trip.id,
        displayName: "Neha",
        email: null,
        upiId: null,
        avatarColor: "#F59E0B",
        role: "MEMBER",
        isCreator: false,
        status: "ACTIVE",
        joinedAt: "2026-12-04T06:00:00.000Z",
        leftAt: null,
        entryStopId: null,
        exitStopId: null,
      },
    ];

    const expenses: ExpenseDTO[] = [
      {
        id: "e1",
        tripId: trip.id,
        title: "Jaipur Hotel Booking",
        category: "STAY",
        amountMinor: 900_000,
        originalAmountMinor: 900_000,
        originalCurrency: "INR",
        fxRateMicros: 1_000_000,
        incurredAt: "2026-12-01T12:00:00.000Z",
        incurredPrecision: "DATE",
        isAdvanceFixed: true,
        paidByMemberId: "aman",
        splitType: "EQUAL",
        stopId: null,
        notes: null,
        version: 1,
        createdByMemberId: "aman",
        createdAt: "2026-12-01T06:00:00.000Z",
        splits: [
          { id: "s1", expenseId: "e1", memberId: "aman", shareAmountMinor: 300_000, rawWeightOrBps: null, isAdminOverride: false },
          { id: "s2", expenseId: "e1", memberId: "riya", shareAmountMinor: 300_000, rawWeightOrBps: null, isAdminOverride: false },
          { id: "s3", expenseId: "e1", memberId: "karan", shareAmountMinor: 300_000, rawWeightOrBps: null, isAdminOverride: false },
        ],
      },
      {
        id: "e2",
        tripId: trip.id,
        title: "Jaipur Dinner",
        category: "FOOD",
        amountMinor: 240_000,
        originalAmountMinor: 240_000,
        originalCurrency: "INR",
        fxRateMicros: 1_000_000,
        incurredAt: "2026-12-02T15:00:00.000Z",
        incurredPrecision: "TIMESTAMP",
        isAdvanceFixed: false,
        paidByMemberId: "riya",
        splitType: "EQUAL",
        stopId: null,
        notes: null,
        version: 1,
        createdByMemberId: "riya",
        createdAt: "2026-12-02T15:00:00.000Z",
        splits: [
          { id: "s4", expenseId: "e2", memberId: "aman", shareAmountMinor: 80_000, rawWeightOrBps: null, isAdminOverride: false },
          { id: "s5", expenseId: "e2", memberId: "riya", shareAmountMinor: 80_000, rawWeightOrBps: null, isAdminOverride: false },
          { id: "s6", expenseId: "e2", memberId: "karan", shareAmountMinor: 80_000, rawWeightOrBps: null, isAdminOverride: false },
        ],
      },
      {
        id: "e3",
        tripId: trip.id,
        title: "Scooter Rental",
        category: "TRANSPORT",
        amountMinor: 120_000,
        originalAmountMinor: 120_000,
        originalCurrency: "INR",
        fxRateMicros: 1_000_000,
        incurredAt: "2026-12-04T09:00:00.000Z",
        incurredPrecision: "TIMESTAMP",
        isAdvanceFixed: false,
        paidByMemberId: "karan",
        splitType: "EQUAL",
        stopId: null,
        notes: null,
        version: 1,
        createdByMemberId: "karan",
        createdAt: "2026-12-04T09:00:00.000Z",
        splits: [
          { id: "s7", expenseId: "e3", memberId: "aman", shareAmountMinor: 30_000, rawWeightOrBps: null, isAdminOverride: false },
          { id: "s8", expenseId: "e3", memberId: "riya", shareAmountMinor: 30_000, rawWeightOrBps: null, isAdminOverride: false },
          { id: "s9", expenseId: "e3", memberId: "karan", shareAmountMinor: 30_000, rawWeightOrBps: null, isAdminOverride: false },
          { id: "s10", expenseId: "e3", memberId: "neha", shareAmountMinor: 30_000, rawWeightOrBps: null, isAdminOverride: false },
        ],
      },
    ];

    const analytics = computeTripAnalytics({
      trip,
      members,
      stops: [],
      expenses,
      settlementPayments: [],
      categoryBudgets: [],
    });

    expect(analytics.totalCostMinor).toBe(1_260_000); // ₹12,600
    expect(
      analytics.memberBreakdown.map((m) => [m.memberId, m.remainingBalanceMinor]),
    ).toEqual([
      ["aman", 490_000],
      ["riya", -170_000],
      ["karan", -290_000],
      ["neha", -30_000],
    ]);
    expect(analytics.suggestedSettlements).toEqual([
      { fromMemberId: "karan", toMemberId: "aman", amountMinor: 290_000 },
      { fromMemberId: "riya", toMemberId: "aman", amountMinor: 170_000 },
      { fromMemberId: "neha", toMemberId: "aman", amountMinor: 30_000 },
    ]);

    // Karan marks ₹1,000 paid to Aman; then trip is reopened & Aman logs ₹400 snacks for Karan & Aman
    const payments: SettlementPaymentDTO[] = [
      {
        id: "p1",
        tripId: trip.id,
        fromMemberId: "karan",
        toMemberId: "aman",
        amountMinor: 100_000,
        paidAt: "2026-12-06T12:00:00.000Z",
        recordedByMemberId: "aman",
        note: "Partial UPI",
        voidedAt: null,
      },
    ];
    const reopenedAnalytics = computeTripAnalytics({
      trip,
      members,
      stops: [],
      expenses: [
        ...expenses,
        {
          id: "e4",
          tripId: trip.id,
          title: "Highway Chai",
          category: "FOOD",
          amountMinor: 40_000,
          originalAmountMinor: 40_000,
          originalCurrency: "INR",
          fxRateMicros: 1_000_000,
          incurredAt: "2026-12-06T13:00:00.000Z",
          incurredPrecision: "TIMESTAMP",
          isAdvanceFixed: false,
          paidByMemberId: "aman",
          splitType: "EQUAL",
          stopId: null,
          notes: null,
          version: 1,
          createdByMemberId: "aman",
          createdAt: "2026-12-06T13:00:00.000Z",
          splits: [
            { id: "s11", expenseId: "e4", memberId: "aman", shareAmountMinor: 20_000, rawWeightOrBps: null, isAdminOverride: false },
            { id: "s12", expenseId: "e4", memberId: "karan", shareAmountMinor: 20_000, rawWeightOrBps: null, isAdminOverride: false },
          ],
        },
      ],
      settlementPayments: payments,
      categoryBudgets: [],
    });

    // Total cost counts expenses only (₹13,000), NOT the ₹1,000 settlement transfer
    expect(reopenedAnalytics.totalCostMinor).toBe(1_300_000);
    // Aman: +490k - 100k received + 20k net new = +410k
    // Karan: -290k + 100k paid - 20k new = -210k
    const balancesAfter = computeMemberBalances({
      members,
      expenses: [
        ...expenses,
        {
          id: "e4",
          tripId: trip.id,
          title: "Highway Chai",
          category: "FOOD",
          amountMinor: 40_000,
          originalAmountMinor: 40_000,
          originalCurrency: "INR",
          fxRateMicros: 1_000_000,
          incurredAt: "2026-12-06T13:00:00.000Z",
          incurredPrecision: "TIMESTAMP",
          isAdvanceFixed: false,
          paidByMemberId: "aman",
          splitType: "EQUAL",
          stopId: null,
          notes: null,
          version: 1,
          createdByMemberId: "aman",
          createdAt: "2026-12-06T13:00:00.000Z",
          splits: [
            { id: "s11", expenseId: "e4", memberId: "aman", shareAmountMinor: 20_000, rawWeightOrBps: null, isAdminOverride: false },
            { id: "s12", expenseId: "e4", memberId: "karan", shareAmountMinor: 20_000, rawWeightOrBps: null, isAdminOverride: false },
          ],
        },
      ],
      settlementPayments: payments,
    });
    expect(balancesAfter.find((b) => b.memberId === "aman")?.netBalanceMinor).toBe(410_000);
    expect(balancesAfter.find((b) => b.memberId === "karan")?.netBalanceMinor).toBe(-210_000);

    // Direct person-to-person net balances for Riya before & after payment:
    // Hotel (-300k Aman) + Dinner (+80k Aman, +80k Karan) + Scooter (-30k Karan)
    // => Riya owes Aman 220k, receives from Karan 50k (overall net -170k)
    const riyaDirect = computeDirectPairwiseBalances({
      forMemberId: "riya",
      members,
      expenses,
      settlementPayments: [],
    });
    expect(riyaDirect.totalToGiveMinor).toBe(220_000);
    expect(riyaDirect.totalToReceiveMinor).toBe(50_000);
    expect(riyaDirect.overallNetMinor).toBe(-170_000);
    expect(riyaDirect.toGiveTransfers).toEqual([
      { fromMemberId: "riya", toMemberId: "aman", amountMinor: 220_000 },
    ]);
    expect(riyaDirect.toReceiveTransfers).toEqual([
      { fromMemberId: "karan", toMemberId: "riya", amountMinor: 50_000 },
    ]);

    const riyaAfterPartial = computeDirectPairwiseBalances({
      forMemberId: "riya",
      members,
      expenses,
      settlementPayments: [
        {
          id: "p-riya-1",
          tripId: trip.id,
          fromMemberId: "riya",
          toMemberId: "aman",
          amountMinor: 100_000,
          paidAt: "2026-12-06T14:00:00.000Z",
          recordedByMemberId: "riya",
          note: null,
          voidedAt: null,
        },
      ],
    });
    expect(riyaAfterPartial.totalToGiveMinor).toBe(120_000);
    expect(riyaAfterPartial.totalToReceiveMinor).toBe(50_000);
    expect(riyaAfterPartial.overallNetMinor).toBe(-70_000);
  });

  it("avoids 32-bit signed overflow in simplifyDebts subsetSum DP", () => {
    // 2_000_000_000 + 2_000_000_000 = 4_000_000_000 > Int32 max (2_147_483_647)
    // A false wrap to 0 (e.g. 2^32 = 4_294_967_296) would corrupt the partition.
    const transfers = simplifyDebts([
      { memberId: "A", netBalanceMinor: 2_000_000_000 },
      { memberId: "B", netBalanceMinor: 2_000_000_000 },
      { memberId: "C", netBalanceMinor: 294_967_296 },
      { memberId: "D", netBalanceMinor: -1_500_000_000 },
      { memberId: "E", netBalanceMinor: -1_500_000_000 },
      { memberId: "F", netBalanceMinor: -1_294_967_296 },
    ]);
    const netAfter = new Map<string, number>([
      ["A", 2_000_000_000],
      ["B", 2_000_000_000],
      ["C", 294_967_296],
      ["D", -1_500_000_000],
      ["E", -1_500_000_000],
      ["F", -1_294_967_296],
    ]);
    for (const tx of transfers) {
      netAfter.set(tx.fromMemberId, (netAfter.get(tx.fromMemberId) ?? 0) + tx.amountMinor);
      netAfter.set(tx.toMemberId, (netAfter.get(tx.toMemberId) ?? 0) - tx.amountMinor);
    }
    for (const v of netAfter.values()) {
      expect(v).toBe(0);
    }
  });

  it("shows zero pending payouts in computeSimplifiedPersonalSummary after simplified transitive settlement", () => {
    const members: TripMemberDTO[] = ["alice", "bob", "charlie"].map((id) => ({
      id,
      tripId: "t1",
      displayName: id,
      email: null,
      upiId: null,
      avatarColor: "#22d3ee",
      role: "MEMBER",
      isCreator: id === "alice",
      status: "ACTIVE",
      joinedAt: "2026-12-01T00:00:00.000Z",
      leftAt: null,
      entryStopId: null,
      exitStopId: null,
    }));

    const expenses: ExpenseDTO[] = [
      {
        id: "e1",
        tripId: "t1",
        title: "Bob paid for Alice",
        category: "FOOD",
        amountMinor: 10_000,
        originalAmountMinor: 10_000,
        originalCurrency: "INR",
        fxRateMicros: 1_000_000,
        incurredAt: "2026-12-01T10:00:00.000Z",
        incurredPrecision: "TIMESTAMP",
        isAdvanceFixed: false,
        paidByMemberId: "bob",
        splitType: "EXACT",
        stopId: null,
        notes: null,
        version: 1,
        createdByMemberId: "bob",
        createdAt: "2026-12-01T10:00:00.000Z",
        splits: [
          { id: "s1", expenseId: "e1", memberId: "alice", shareAmountMinor: 10_000, rawWeightOrBps: null, isAdminOverride: false },
        ],
      },
      {
        id: "e2",
        tripId: "t1",
        title: "Charlie paid for Bob",
        category: "FOOD",
        amountMinor: 10_000,
        originalAmountMinor: 10_000,
        originalCurrency: "INR",
        fxRateMicros: 1_000_000,
        incurredAt: "2026-12-01T11:00:00.000Z",
        incurredPrecision: "TIMESTAMP",
        isAdvanceFixed: false,
        paidByMemberId: "charlie",
        splitType: "EXACT",
        stopId: null,
        notes: null,
        version: 1,
        createdByMemberId: "charlie",
        createdAt: "2026-12-01T11:00:00.000Z",
        splits: [
          { id: "s2", expenseId: "e2", memberId: "bob", shareAmountMinor: 10_000, rawWeightOrBps: null, isAdminOverride: false },
        ],
      },
    ];

    // Simplified plan requires Alice -> Charlie 10_000; once recorded:
    const settlementPayments: SettlementPaymentDTO[] = [
      {
        id: "p1",
        tripId: "t1",
        fromMemberId: "alice",
        toMemberId: "charlie",
        amountMinor: 10_000,
        paidAt: "2026-12-02T10:00:00.000Z",
        recordedByMemberId: "alice",
        note: null,
        voidedAt: null,
      },
    ];

    const balances = computeMemberBalances({ members, expenses, settlementPayments });
    const suggested = simplifyDebts(
      balances.map((b) => ({ memberId: b.memberId, netBalanceMinor: b.netBalanceMinor })),
    );
    expect(suggested).toEqual([]);

    const aliceSimplified = computeSimplifiedPersonalSummary({
      forMemberId: "alice",
      balances,
      suggestedSettlements: suggested,
    });
    expect(aliceSimplified.overallNetMinor).toBe(0);
    expect(aliceSimplified.totalToGiveMinor).toBe(0);
    expect(aliceSimplified.totalToReceiveMinor).toBe(0);
    expect(aliceSimplified.toGiveTransfers).toEqual([]);
  });
});

describe("route planning domain", () => {
  const baseStops = [
    { id: "delhi" },
    { id: "jaipur" },
    { id: "pushkar" },
    { id: "udaipur" },
  ];
  const baseLegs = [
    { fromStopId: "delhi", toStopId: "jaipur", legPhase: "OUTBOUND" as const, travelMode: "TRAIN" as const, estimatedMinutes: 270, notes: null },
    { fromStopId: "jaipur", toStopId: "pushkar", legPhase: "OUTBOUND" as const, travelMode: "CAR" as const, estimatedMinutes: 180, notes: null },
    { fromStopId: "pushkar", toStopId: "udaipur", legPhase: "OUTBOUND" as const, travelMode: "BUS" as const, estimatedMinutes: 330, notes: null },
  ];

  it("inserts Ajmer between Jaipur and Pushkar while keeping Delhi->Jaipur and Pushkar->Udaipur intact", () => {
    const res = planStopInsertion({
      existingStops: baseStops,
      existingLegs: baseLegs,
      newStopId: "ajmer",
      insertAfterStopId: "jaipur",
      incomingTravelMode: "TRAIN",
      outgoingTravelMode: "BIKE",
    });

    expect(res.orderedStops).toEqual([
      { id: "delhi", orderIndex: 0, stopRole: "ORIGIN", legPhase: "OUTBOUND" },
      { id: "jaipur", orderIndex: 1, stopRole: "INTERMEDIATE", legPhase: "OUTBOUND" },
      { id: "ajmer", orderIndex: 2, stopRole: "INTERMEDIATE", legPhase: "OUTBOUND" },
      { id: "pushkar", orderIndex: 3, stopRole: "INTERMEDIATE", legPhase: "OUTBOUND" },
      { id: "udaipur", orderIndex: 4, stopRole: "DESTINATION", legPhase: "OUTBOUND" },
    ]);

    expect(res.legs.map((l) => `${l.fromStopId}->${l.toStopId}:${l.travelMode}`)).toEqual([
      "delhi->jaipur:TRAIN",
      "jaipur->ajmer:TRAIN",
      "ajmer->pushkar:BIKE",
      "pushkar->udaipur:BUS",
    ]);
  });

  it("bridges adjacent legs when deleting an intermediate stop and guards min 2 stops", () => {
    const res = planStopDeletion({
      existingStops: baseStops,
      existingLegs: baseLegs,
      removeStopId: "pushkar",
      bridgedTravelMode: "CAR",
    });

    expect(res.orderedStops).toEqual([
      { id: "delhi", orderIndex: 0, stopRole: "ORIGIN", legPhase: "OUTBOUND" },
      { id: "jaipur", orderIndex: 1, stopRole: "INTERMEDIATE", legPhase: "OUTBOUND" },
      { id: "udaipur", orderIndex: 2, stopRole: "DESTINATION", legPhase: "OUTBOUND" },
    ]);
    expect(res.legs.map((l) => `${l.fromStopId}->${l.toStopId}:${l.travelMode}`)).toEqual([
      "delhi->jaipur:TRAIN",
      "jaipur->udaipur:CAR",
    ]);

    expect(() =>
      planStopDeletion({
        existingStops: [{ id: "delhi" }, { id: "udaipur" }],
        existingLegs: [{ fromStopId: "delhi", toStopId: "udaipur", legPhase: "OUTBOUND", travelMode: "FLIGHT", estimatedMinutes: 80, notes: null }],
        removeStopId: "delhi",
      }),
    ).toThrow();
  });

  it("reorders stops and updates ORIGIN/DESTINATION roles cleanly", () => {
    const res = planRouteReorder({
      existingStops: baseStops,
      existingLegs: baseLegs,
      orderedStopIds: ["jaipur", "delhi", "pushkar", "udaipur"],
    });
    expect(res.orderedStops[0]).toEqual({ id: "jaipur", orderIndex: 0, stopRole: "ORIGIN", legPhase: "OUTBOUND" });
    expect(res.orderedStops[3]).toEqual({ id: "udaipur", orderIndex: 3, stopRole: "DESTINATION", legPhase: "OUTBOUND" });
    expect(res.legs[2].travelMode).toBe("BUS");
  });

  it("reports At Stop for final destination with arrivalAt and null departure/duration, and handles antipodal haversine without NaN", () => {
    const stage = computeCurrentTripStage({
      trip: {
        status: "ACTIVE",
        startDate: "2026-12-01",
        endDate: "2026-12-06",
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
          arrivalAt: null,
          departureAt: "2026-12-01T06:00:00+05:30",
          durationMinutes: null,
          notes: null,
          lat: 0,
          lng: 0,
          version: 1,
          stopSpendMinor: 0,
        },
        {
          id: "s2",
          tripId: "t1",
          name: "Udaipur",
          stopRole: "DESTINATION",
          legPhase: "OUTBOUND",
          orderIndex: 1,
          arrivalAt: "2026-12-05T14:00:00+05:30",
          departureAt: null,
          durationMinutes: null,
          notes: null,
          lat: 0,
          lng: 180,
          version: 1,
          stopSpendMinor: 0,
        },
      ],
      legs: [],
      now: new Date("2026-12-05T18:00:00+05:30"),
    });
    expect(stage.statusLabel).toBe("At Stop");
    expect(stage.headline).toContain("Udaipur");

    const endedStage = computeCurrentTripStage({
      trip: {
        status: "ACTIVE",
        startDate: "2026-12-01",
        endDate: "2026-12-06",
        timezone: "Asia/Kolkata",
      },
      stops: [
        {
          id: "s2",
          tripId: "t1",
          name: "Udaipur",
          stopRole: "DESTINATION",
          legPhase: "OUTBOUND",
          orderIndex: 0,
          arrivalAt: "2026-12-05T14:00:00+05:30",
          departureAt: null,
          durationMinutes: null,
          notes: null,
          lat: 0,
          lng: 180,
          version: 1,
          stopSpendMinor: 0,
        },
      ],
      legs: [],
      now: new Date("2026-12-07T18:00:00+05:30"),
    });
    expect(endedStage.statusLabel).toBe("Schedule Ended");

    // Antipodal point (0, 0) vs (0, 180) must never produce NaN distance
    const nearest = findNearestStop({
      lat: 0,
      lng: 0,
      stops: [
        {
          id: "antipode",
          tripId: "t1",
          name: "Antipode",
          stopRole: "DESTINATION",
          legPhase: "OUTBOUND",
          orderIndex: 0,
          arrivalAt: null,
          departureAt: null,
          durationMinutes: null,
          notes: null,
          lat: 0,
          lng: 180,
          version: 1,
          stopSpendMinor: 0,
        },
      ],
      tripStartDate: "2026-12-01",
      tripEndDate: "2026-12-06",
    });
    expect(nearest).toBeNull();
  });

  it("inserts before DESTINATION on ONE_WAY when insertAfterStopId is omitted and detects stops without departureAt", () => {
    const inserted = planStopInsertion({
      tripType: "ONE_WAY",
      existingStops: [
        { id: "delhi", legPhase: "OUTBOUND", stopRole: "ORIGIN" },
        { id: "udaipur", legPhase: "OUTBOUND", stopRole: "DESTINATION" },
      ],
      existingLegs: [
        {
          fromStopId: "delhi",
          toStopId: "udaipur",
          legPhase: "OUTBOUND",
          travelMode: "TRAIN",
          estimatedMinutes: null,
          notes: null,
        },
      ],
      newStopId: "jaipur",
      incomingTravelMode: "TRAIN",
      outgoingTravelMode: "CAR",
    });
    expect(inserted.orderedStops.map((s) => `${s.id}:${s.stopRole}`)).toEqual([
      "delhi:ORIGIN",
      "jaipur:INTERMEDIATE",
      "udaipur:DESTINATION",
    ]);

    const atOrigin = computeCurrentTripStage({
      trip: {
        status: "ACTIVE",
        startDate: "2026-12-01",
        endDate: "2026-12-06",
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
          arrivalAt: null,
          departureAt: "2026-12-01T10:00:00+05:30",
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
          arrivalAt: "2026-12-01T14:00:00+05:30",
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
          arrivalAt: "2026-12-03T12:00:00+05:30",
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
      now: new Date("2026-12-01T08:00:00+05:30"),
    });
    expect(atOrigin.statusLabel).toBe("At Stop");
    expect(atOrigin.headline).toContain("Delhi");

    const atMidWithoutDep = computeCurrentTripStage({
      trip: {
        status: "ACTIVE",
        startDate: "2026-12-01",
        endDate: "2026-12-06",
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
          arrivalAt: null,
          departureAt: "2026-12-01T10:00:00+05:30",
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
          arrivalAt: "2026-12-01T14:00:00+05:30",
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
          arrivalAt: "2026-12-03T12:00:00+05:30",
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
      now: new Date("2026-12-02T12:00:00+05:30"),
    });
    expect(atMidWithoutDep.statusLabel).toBe("At Stop");
    expect(atMidWithoutDep.headline).toContain("Jaipur");
  });
});
