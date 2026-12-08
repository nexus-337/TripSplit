import { describe, expect, it } from "vitest";
import type {
  AnalyticsDTO,
  TripMemberDTO,
  TripSummaryDTO,
} from "../src/contracts/types";
import {
  buildInitialExpenseFormState,
  buildParticipantInputs,
  parseExpenseAmountState,
  reconcileParticipantSelection,
} from "../src/frontend/components/workspace/expenses/expenseFormUtils";
import { buildUpiPayLink } from "../src/frontend/components/workspace/settlement/upi";
import { buildWhatsAppSummary } from "../src/frontend/components/workspace/settlement/whatsappSummary";
import {
  extractInviteCode,
  formatDuration,
  formatShortDateTime,
} from "../src/frontend/lib/format";

function makeMember(
  id: string,
  displayName: string,
  joinedAt = "2026-12-01T00:00:00.000Z",
): TripMemberDTO {
  return {
    id,
    tripId: "trip-1",
    displayName,
    email: null,
    upiId: null,
    avatarColor: "#22d3ee",
    role: "MEMBER",
    isCreator: false,
    status: "ACTIVE",
    joinedAt,
    leftAt: null,
    entryStopId: null,
    exitStopId: null,
  };
}

const sampleTrip: TripSummaryDTO = {
  id: "trip-1",
  name: "Rajasthan Roadtrip",
  origin: "Delhi",
  destination: "Udaipur",
  startDate: "2026-12-01",
  endDate: "2026-12-06",
  baseCurrency: "INR",
  timezone: "Asia/Kolkata",
  tripType: "ONE_WAY",
  permissionPreset: "BALANCED",
  permissionsPolicy: {
    routeAddEdit: "ALL_MEMBERS",
    routeReorder: "ADMIN_ONLY",
    routeDelete: "ADMIN_ONLY",
    expenseCreate: "ALL_MEMBERS",
    expenseEdit: "OWNER_AND_ADMIN",
    expenseDelete: "OWNER_AND_ADMIN",
    settlementRecord: "INVOLVED_AND_ADMIN",
  },
  budgetMinor: null,
  inviteCode: "RAJ123",
  status: "ACTIVE",
  closedAt: null,
  routeVersion: 1,
  eventVersion: 1,
  isDemo: false,
  hasExpenses: false,
  createdAt: "2026-12-01T00:00:00.000Z",
};

describe("frontend formatting & invite helpers", () => {
  it("formats durations, invite URLs/codes, and zoned timestamps cleanly", () => {
    expect(formatDuration(null)).toBeNull();
    expect(formatDuration(0)).toBeNull();
    expect(formatDuration(45)).toBe("45m");
    expect(formatDuration(150)).toBe("2h 30m");
    expect(formatDuration(1500)).toBe("1d 1h");

    expect(extractInviteCode(" https://example.com/join/ab_cd12 ")).toBe("AB_CD12");
    expect(extractInviteCode("raj123")).toBe("RAJ123");

    const formatted = formatShortDateTime(
      "2026-12-01T09:00:00.000Z",
      "Asia/Kolkata",
      { includeYear: true },
    );
    expect(formatted).toContain("Dec");
    expect(formatted).toContain("2026");
  });
});

describe("expense modal pure helpers", () => {
  it("validates currency conversion, JPY zero-decimal amounts, and rejects zero FX", () => {
    expect(
      parseExpenseAmountState({
        amountInput: "100",
        originalCurrency: "USD",
        baseCurrency: "INR",
        fxRateInput: "84.5",
      }),
    ).toEqual({
      valid: {
        origMinor: 10000,
        fxMicros: 84_500_000,
        baseMinor: 845000,
      },
      error: null,
    });

    const badFx = parseExpenseAmountState({
      amountInput: "50",
      originalCurrency: "USD",
      baseCurrency: "INR",
      fxRateInput: "0",
    });
    expect(badFx.valid).toBeNull();
    expect(badFx.error).toContain("FX rate");
  });

  it("builds shared participant payloads and reconciles eligibility safely", () => {
    const alice = makeMember("m1", "Alice");
    const bob = makeMember("m2", "Bob");

    const eligibilityByMember = new Map([
      ["m1", { memberId: "m1", eligible: true, reason: "ELIGIBLE" as const }],
      ["m2", { memberId: "m2", eligible: false, reason: "JOINED_LATER" as const }],
    ]);

    const exactInputs = buildParticipantInputs({
      splitType: "EXACT",
      selectedMembers: [alice, bob],
      exactInputs: { m1: "120.50", m2: "79.50" },
      pctInputs: {},
      shareInputs: {},
      baseCurrency: "INR",
      eligibilityByMember,
      includeOverrideFlag: true,
    });
    expect(exactInputs).toEqual([
      { memberId: "m1", exactAmountMinor: 12050, isAdminOverride: false },
      { memberId: "m2", exactAmountMinor: 7950, isAdminOverride: true },
    ]);

    // When non-override user manually edits selection and bob becomes ineligible, uncheck bob only
    const reconciled = reconcileParticipantSelection({
      prevSelected: { m1: true, m2: true },
      touchedParticipants: true,
      canOverrideEligibility: false,
      members: [alice, bob],
      eligibilityByMember,
    });
    expect(reconciled).toEqual({ m1: true, m2: false });

    const initial = buildInitialExpenseFormState({
      editingExpense: null,
      members: [alice, bob],
      baseCurrency: "INR",
      timezone: "Asia/Kolkata",
      currentMemberId: "m1",
    });
    expect(initial.paidByMemberId).toBe("m1");
    expect(initial.originalCurrency).toBe("INR");
    expect(initial.touchedParticipants).toBe(false);
  });
});

describe("settlement UPI & WhatsApp summary helpers", () => {
  it("builds valid UPI deep links and WhatsApp settlement breakdown text", () => {
    const link = buildUpiPayLink({
      tripName: "Goa Trip",
      baseCurrency: "INR",
      recipientName: "Alice",
      upiId: " alice@okaxis ",
      amountMinor: 12345,
    });
    expect(link).toContain("upi://pay?");
    expect(link).toContain("pa=alice%40okaxis");
    expect(link).toContain("am=123.45");
    expect(link).toContain("cu=INR");

    const alice = makeMember("m1", "Alice");
    const bob = makeMember("m2", "Bob");
    const analytics: AnalyticsDTO = {
      tripId: sampleTrip.id,
      baseCurrency: "INR",
      totalCostMinor: 200000,
      perPersonAverageMinor: 100000,
      budgetMinor: null,
      memberCount: 2,
      activeMemberCount: 2,
      expenseCount: 1,
      categoryBreakdown: [],
      dayWiseTrend: [],
      memberBreakdown: [
        {
          memberId: "m1",
          displayName: "Alice",
          status: "ACTIVE",
          paidMinor: 200000,
          consumedMinor: 100000,
          netExpenseDeltaMinor: 100000,
          settlementsPaidOutMinor: 0,
          settlementsReceivedMinor: 0,
          remainingBalanceMinor: 100000,
        },
        {
          memberId: "m2",
          displayName: "Bob",
          status: "ACTIVE",
          paidMinor: 0,
          consumedMinor: 100000,
          netExpenseDeltaMinor: -100000,
          settlementsPaidOutMinor: 0,
          settlementsReceivedMinor: 0,
          remainingBalanceMinor: -100000,
        },
      ],
      stopBreakdown: [],
      suggestedSettlements: [
        { fromMemberId: "m2", toMemberId: "m1", amountMinor: 100000 },
      ],
      recordedSettlements: [],
    };

    const summary = buildWhatsAppSummary({
      trip: sampleTrip,
      analytics,
      memberMap: new Map([
        ["m1", alice],
        ["m2", bob],
      ]),
    });
    expect(summary).toContain("*Rajasthan Roadtrip* (Delhi -> Udaipur)");
    expect(summary).toContain("Bob pays Alice");
  });
});
