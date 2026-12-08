import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "../src/server/services/errors";

const hoisted = vi.hoisted(() => ({
  requireTripAndMember: vi.fn(),
  loadTripWorkspaceDTO: vi.fn(),
  bumpTripVersions: vi.fn(),
  recordActivity: vi.fn(),
  txFactory: vi.fn(),
}));

vi.mock("@/server/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/server/db")>();
  return {
    ...actual,
    getDb: () => ({
      transaction: async <T>(fn: (tx: unknown) => Promise<T>) =>
        fn(hoisted.txFactory()),
    }),
  };
});

vi.mock("@/server/services/authGuard", () => ({
  requireTripAndMember: hoisted.requireTripAndMember,
}));

vi.mock("@/server/services/activityLogger", () => ({
  bumpTripVersions: hoisted.bumpTripVersions,
  recordActivity: hoisted.recordActivity,
}));

vi.mock("@/server/services/tripLoader", () => ({
  loadTripWorkspaceDTO: hoisted.loadTripWorkspaceDTO,
}));

import {
  createExpense,
  updateExpense,
} from "../src/server/services/expenseService";
import { updateTripMember } from "../src/server/services/memberService";
import { reorderRoute } from "../src/server/services/routeTopologyService";
import { recordSettlementPayment } from "../src/server/services/settlementService";
import { deleteStop } from "../src/server/services/stopService";

const TRIP_ID = "11111111-1111-4111-8111-111111111111";
const ADMIN_ID = "22222222-2222-4222-8222-222222222221";
const MEMBER_ID = "22222222-2222-4222-8222-222222222222";
const LATE_MEMBER_ID = "22222222-2222-4222-8222-222222222223";
const STOP_1_ID = "33333333-3333-4333-8333-333333333331";
const STOP_2_ID = "33333333-3333-4333-8333-333333333332";
const STOP_3_ID = "33333333-3333-4333-8333-333333333333";
const EXPENSE_ID = "44444444-4444-4444-8444-444444444441";

const AUTH = { sessionUserId: "user-1", demoActorMemberId: null };

function createSelectChain(rows: unknown[]) {
  const promise = Promise.resolve(rows);
  const chain = {
    where: () => chain,
    orderBy: () => chain,
    limit: () => promise,
    then: promise.then.bind(promise),
  };
  return chain;
}

function makeMockTx(selectResponses: unknown[][]) {
  let selectIdx = 0;
  return {
    select: () => ({
      from: () => {
        const rows = selectResponses[selectIdx++] ?? [];
        return createSelectChain(rows);
      },
    }),
    insert: () => ({
      values: () => ({
        returning: async () => [{ id: "created-1" }],
      }),
    }),
    update: () => ({
      set: () => ({
        where: () => ({
          returning: async () => [],
        }),
      }),
    }),
    delete: () => ({
      where: async () => [],
    }),
  };
}

const baseTrip = {
  id: TRIP_ID,
  name: "Rajasthan Trip",
  status: "ACTIVE" as const,
  tripType: "ONE_WAY" as const,
  baseCurrency: "INR" as const,
  timezone: "Asia/Kolkata",
  routeVersion: 2,
  eventVersion: 5,
};

beforeEach(() => {
  vi.clearAllMocks();
  hoisted.loadTripWorkspaceDTO.mockResolvedValue({ trip: baseTrip } as never);
});

describe("server services domain & concurrency guards", () => {
  it("blocks non-override members from adding ineligible participants to an expense (403 ADMIN_OVERRIDE_REQUIRED)", async () => {
    hoisted.requireTripAndMember.mockResolvedValue({
      trip: baseTrip,
      member: { id: MEMBER_ID, displayName: "Bob", role: "MEMBER", isCreator: false },
      permissions: {
        canCreateExpense: true,
        canOverrideEligibility: false,
      },
    });

    const tripMembers = [
      {
        id: MEMBER_ID,
        tripId: TRIP_ID,
        displayName: "Bob",
        joinedAt: new Date("2026-12-01T00:00:00Z"),
        leftAt: null,
        entryStopId: null,
        exitStopId: null,
      },
      {
        id: LATE_MEMBER_ID,
        tripId: TRIP_ID,
        displayName: "Latecomer",
        joinedAt: new Date("2026-12-05T00:00:00Z"),
        leftAt: null,
        entryStopId: null,
        exitStopId: null,
      },
    ];
    hoisted.txFactory.mockReturnValue(makeMockTx([tripMembers, []]));

    await expect(
      createExpense(
        TRIP_ID,
        {
          title: "Day 1 Dinner",
          category: "FOOD",
          originalAmountMinor: 10000,
          originalCurrency: "INR",
          fxRateMicros: 1_000_000,
          incurredAt: "2026-12-02T12:00:00.000Z",
          incurredPrecision: "TIMESTAMP",
          isAdvanceFixed: false,
          paidByMemberId: MEMBER_ID,
          splitType: "EQUAL",
          stopId: null,
          notes: null,
          participants: [{ memberId: MEMBER_ID }, { memberId: LATE_MEMBER_ID }],
        },
        AUTH,
      ),
    ).rejects.toMatchObject({
      status: 403,
      code: "ADMIN_OVERRIDE_REQUIRED",
    } satisfies Partial<AppError>);
  });

  it("throws 409 EXPENSE_CONFLICT when updating a stale expense version", async () => {
    hoisted.requireTripAndMember.mockResolvedValue({
      trip: baseTrip,
      member: { id: ADMIN_ID, displayName: "Alice", role: "ADMIN", isCreator: true },
      permissions: { canEditExpense: () => true },
    });
    hoisted.txFactory.mockReturnValue(
      makeMockTx([
        [
          {
            id: EXPENSE_ID,
            tripId: TRIP_ID,
            version: 4,
            createdByMemberId: ADMIN_ID,
            paidByMemberId: ADMIN_ID,
          },
        ],
      ]),
    );

    await expect(
      updateExpense(
        TRIP_ID,
        EXPENSE_ID,
        {
          expectedVersion: 3,
          title: "Updated Dinner",
          category: "FOOD",
          originalAmountMinor: 10000,
          originalCurrency: "INR",
          fxRateMicros: 1_000_000,
          incurredAt: "2026-12-02T12:00:00.000Z",
          incurredPrecision: "TIMESTAMP",
          isAdvanceFixed: false,
          paidByMemberId: ADMIN_ID,
          splitType: "EQUAL",
          stopId: null,
          notes: null,
          participants: [{ memberId: ADMIN_ID }],
        },
        AUTH,
      ),
    ).rejects.toMatchObject({
      status: 409,
      code: "EXPENSE_CONFLICT",
    } satisfies Partial<AppError>);
  });

  it("rejects mismatched settlement idempotency keys with 409 and deduplicates identical retries", async () => {
    hoisted.requireTripAndMember.mockResolvedValue({
      trip: baseTrip,
      member: { id: MEMBER_ID, displayName: "Bob", role: "MEMBER", isCreator: false },
      permissions: { canRecordSettlement: () => true },
    });

    const existingPayment = {
      id: "pay-1",
      tripId: TRIP_ID,
      fromMemberId: MEMBER_ID,
      toMemberId: ADMIN_ID,
      amountMinor: 50000,
      note: "UPI",
      idempotencyKey: "key-1",
    };

    hoisted.txFactory.mockReturnValue(makeMockTx([[existingPayment]]));

    await expect(
      recordSettlementPayment(
        TRIP_ID,
        {
          fromMemberId: MEMBER_ID,
          toMemberId: ADMIN_ID,
          amountMinor: 99999,
          note: "UPI",
          idempotencyKey: "key-1",
        },
        AUTH,
      ),
    ).rejects.toMatchObject({
      status: 409,
      code: "IDEMPOTENCY_CONFLICT",
    } satisfies Partial<AppError>);

    // Identical payload should short-circuit idempotently without writing again
    hoisted.txFactory.mockReturnValue(makeMockTx([[existingPayment]]));
    const res = await recordSettlementPayment(
      TRIP_ID,
      {
        fromMemberId: MEMBER_ID,
        toMemberId: ADMIN_ID,
        amountMinor: 50000,
        note: "UPI",
        idempotencyKey: "key-1",
      },
      AUTH,
    );
    expect(res.trip.id).toBe(TRIP_ID);
    expect(hoisted.bumpTripVersions).not.toHaveBeenCalled();
  });

  it("protects Trip Creator immutability and prevents demoting the sole remaining Admin", async () => {
    hoisted.requireTripAndMember.mockResolvedValue({
      trip: baseTrip,
      member: { id: ADMIN_ID, displayName: "Alice", role: "ADMIN", isCreator: true },
      permissions: { isEffectiveAdmin: true, canManageMembers: true },
    });

    // Creator cannot be demoted
    hoisted.txFactory.mockReturnValue(
      makeMockTx([
        [
          {
            id: ADMIN_ID,
            tripId: TRIP_ID,
            displayName: "Alice",
            role: "ADMIN",
            isCreator: true,
            status: "ACTIVE",
            joinedAt: new Date("2026-12-01T00:00:00Z"),
            leftAt: null,
          },
        ],
      ]),
    );
    await expect(
      updateTripMember(TRIP_ID, ADMIN_ID, { role: "MEMBER" }, AUTH),
    ).rejects.toMatchObject({
      status: 403,
      code: "CREATOR_IMMUTABLE",
    } satisfies Partial<AppError>);

    // Non-creator sole admin cannot be demoted either
    hoisted.txFactory.mockReturnValue(
      makeMockTx([
        [
          {
            id: MEMBER_ID,
            tripId: TRIP_ID,
            displayName: "CoAdmin",
            role: "ADMIN",
            isCreator: false,
            status: "ACTIVE",
            joinedAt: new Date("2026-12-01T00:00:00Z"),
            leftAt: null,
          },
        ],
        [], // otherAdmins
      ]),
    );
    await expect(
      updateTripMember(TRIP_ID, MEMBER_ID, { role: "MEMBER" }, AUTH),
    ).rejects.toMatchObject({
      status: 400,
      code: "LAST_ADMIN",
    } satisfies Partial<AppError>);
  });

  it("blocks deleting a stop bound to a member's entry/exit window (400 STOP_IN_USE_BY_MEMBER)", async () => {
    hoisted.requireTripAndMember.mockResolvedValue({
      trip: baseTrip,
      member: { id: ADMIN_ID, displayName: "Alice", role: "ADMIN", isCreator: true },
      permissions: { canDeleteStop: true },
    });

    const stops = [
      { id: STOP_1_ID, tripId: TRIP_ID, name: "Delhi", stopRole: "ORIGIN", legPhase: "OUTBOUND", orderIndex: 0 },
      { id: STOP_2_ID, tripId: TRIP_ID, name: "Jaipur", stopRole: "INTERMEDIATE", legPhase: "OUTBOUND", orderIndex: 1 },
      { id: STOP_3_ID, tripId: TRIP_ID, name: "Udaipur", stopRole: "DESTINATION", legPhase: "OUTBOUND", orderIndex: 2 },
    ];
    const legs = [
      { fromStopId: STOP_1_ID, toStopId: STOP_2_ID, legPhase: "OUTBOUND", travelMode: "CAR", estimatedMinutes: null, notes: null },
      { fromStopId: STOP_2_ID, toStopId: STOP_3_ID, legPhase: "OUTBOUND", travelMode: "CAR", estimatedMinutes: null, notes: null },
    ];
    const affectedMembers = [
      { displayName: "Latecomer", entryStopId: STOP_2_ID, exitStopId: null },
    ];

    hoisted.txFactory.mockReturnValue(makeMockTx([stops, legs, affectedMembers]));

    await expect(
      deleteStop(TRIP_ID, STOP_2_ID, { expectedRouteVersion: 2 }, AUTH),
    ).rejects.toMatchObject({
      status: 400,
      code: "STOP_IN_USE_BY_MEMBER",
    } satisfies Partial<AppError>);
  });

  it("throws 409 ROUTE_CONFLICT when reordering with a stale routeVersion", async () => {
    hoisted.requireTripAndMember.mockResolvedValue({
      trip: { ...baseTrip, routeVersion: 7 },
      member: { id: ADMIN_ID, displayName: "Alice", role: "ADMIN", isCreator: true },
      permissions: { canReorderRoute: true },
    });
    hoisted.txFactory.mockReturnValue(makeMockTx([]));

    await expect(
      reorderRoute(
        TRIP_ID,
        {
          expectedRouteVersion: 2,
          orderedStopIds: [STOP_1_ID, STOP_2_ID],
        },
        AUTH,
      ),
    ).rejects.toMatchObject({
      status: 409,
      code: "ROUTE_CONFLICT",
    } satisfies Partial<AppError>);
  });
});
