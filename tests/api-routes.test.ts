import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "../src/server/services/errors";

const hoisted = vi.hoisted(() => ({
  getSyncStatus: vi.fn(),
  createExpense: vi.fn(),
  deleteStop: vi.fn(),
  verifyDemoSwitchMember: vi.fn(),
  getSessionAuth: vi.fn(),
}));

vi.mock("@/server/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/server/auth/session")>();
  return {
    ...actual,
    getSessionAuth: hoisted.getSessionAuth,
    getDemoActorCookieMap: async () => ({}),
  };
});

vi.mock("@/server/services/accountService", () => ({
  verifyAccountTokenVersion: async () => true,
}));

vi.mock("@/server/services/tripService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/server/services/tripService")>();
  return {
    ...actual,
    getSyncStatus: hoisted.getSyncStatus,
  };
});

vi.mock("@/server/services/expenseService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/server/services/expenseService")>();
  return {
    ...actual,
    createExpense: hoisted.createExpense,
  };
});

vi.mock("@/server/services/stopService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/server/services/stopService")>();
  return {
    ...actual,
    deleteStop: hoisted.deleteStop,
  };
});

vi.mock("@/server/services/memberService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/server/services/memberService")>();
  return {
    ...actual,
    verifyDemoSwitchMember: hoisted.verifyDemoSwitchMember,
  };
});

import { POST as demoSwitchHandler } from "../src/app/api/trips/[id]/demo-switch/route";
import { POST as createExpenseHandler } from "../src/app/api/trips/[id]/expenses/route";
import { DELETE as deleteStopHandler } from "../src/app/api/trips/[id]/stops/[stopId]/route";
import { GET as syncHandler } from "../src/app/api/trips/[id]/sync/route";

const VALID_TRIP_ID = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  vi.clearAllMocks();
  hoisted.getSessionAuth.mockResolvedValue({ userId: "user-1", tokenVersion: 1 });
});

describe("API route wrappers (withTripRoute / syncQuerySchema / error mapping)", () => {
  it("validates trip UUID params cleanly and forwards coerced sync version", async () => {
    const badRes = await syncHandler(
      new Request("http://localhost/api/trips/bad-id/sync"),
      { params: Promise.resolve({ id: "bad-id" }) },
    );
    expect(badRes.status).toBe(400);
    expect((await badRes.json()).error.code).toBe("INVALID_ID");

    hoisted.getSyncStatus.mockResolvedValue({
      changed: false,
      eventVersion: 12,
      routeVersion: 4,
    });

    const negRes = await syncHandler(
      new Request(`http://localhost/api/trips/${VALID_TRIP_ID}/sync?since=-5`),
      { params: Promise.resolve({ id: VALID_TRIP_ID }) },
    );
    expect(negRes.status).toBe(400);
    expect((await negRes.json()).error.code).toBe("VALIDATION_ERROR");

    const alphaRes = await syncHandler(
      new Request(`http://localhost/api/trips/${VALID_TRIP_ID}/sync?since=abc`),
      { params: Promise.resolve({ id: VALID_TRIP_ID }) },
    );
    expect(alphaRes.status).toBe(400);
    expect((await alphaRes.json()).error.code).toBe("VALIDATION_ERROR");

    const defaultRes = await syncHandler(
      new Request(`http://localhost/api/trips/${VALID_TRIP_ID}/sync`),
      { params: Promise.resolve({ id: VALID_TRIP_ID }) },
    );
    expect(defaultRes.status).toBe(200);
    expect(hoisted.getSyncStatus).toHaveBeenCalledWith(
      VALID_TRIP_ID,
      0,
      expect.objectContaining({ sessionUserId: "user-1" }),
    );

    const okRes = await syncHandler(
      new Request(`http://localhost/api/trips/${VALID_TRIP_ID}/sync?since=12`),
      { params: Promise.resolve({ id: VALID_TRIP_ID }) },
    );
    expect(okRes.status).toBe(200);
    expect(hoisted.getSyncStatus).toHaveBeenLastCalledWith(
      VALID_TRIP_ID,
      12,
      expect.any(Object),
    );
  });

  it("enforces JSON content-type, schema validation, and maps service AppErrors", async () => {
    const wrongTypeRes = await createExpenseHandler(
      new Request(`http://localhost/api/trips/${VALID_TRIP_ID}/expenses`, {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: "{}",
      }),
      { params: Promise.resolve({ id: VALID_TRIP_ID }) },
    );
    expect(wrongTypeRes.status).toBe(415);
    expect((await wrongTypeRes.json()).error.code).toBe("UNSUPPORTED_MEDIA_TYPE");

    const invalidJsonRes = await createExpenseHandler(
      new Request(`http://localhost/api/trips/${VALID_TRIP_ID}/expenses`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "" }),
      }),
      { params: Promise.resolve({ id: VALID_TRIP_ID }) },
    );
    expect(invalidJsonRes.status).toBe(400);
    expect((await invalidJsonRes.json()).error.code).toBe("VALIDATION_ERROR");

    hoisted.createExpense.mockRejectedValue(
      new AppError(403, "ADMIN_OVERRIDE_REQUIRED", "Override needed"),
    );

    const forbiddenRes = await createExpenseHandler(
      new Request(`http://localhost/api/trips/${VALID_TRIP_ID}/expenses`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: "Dinner",
          category: "FOOD",
          originalAmountMinor: 50000,
          originalCurrency: "INR",
          fxRateMicros: 1_000_000,
          incurredAt: "2026-12-02T12:00:00.000Z",
          incurredPrecision: "TIMESTAMP",
          isAdvanceFixed: false,
          paidByMemberId: VALID_TRIP_ID,
          splitType: "EQUAL",
          participants: [{ memberId: VALID_TRIP_ID }],
        }),
      }),
      { params: Promise.resolve({ id: VALID_TRIP_ID }) },
    );
    expect(forbiddenRes.status).toBe(403);
    expect((await forbiddenRes.json()).error.code).toBe("ADMIN_OVERRIDE_REQUIRED");
  });

  it("supports bodyless DELETE via query params and enforces auth + signed cookies on /demo-switch", async () => {
    const stopId = "33333333-3333-4333-8333-333333333331";
    hoisted.deleteStop.mockResolvedValue({ trip: { id: VALID_TRIP_ID } });

    const delRes = await deleteStopHandler(
      new Request(
        `http://localhost/api/trips/${VALID_TRIP_ID}/stops/${stopId}?expectedRouteVersion=3&bridgedTravelMode=TRAIN`,
        { method: "DELETE" },
      ),
      { params: Promise.resolve({ id: VALID_TRIP_ID, stopId }) },
    );
    expect(delRes.status).toBe(200);
    expect(hoisted.deleteStop).toHaveBeenCalledWith(
      VALID_TRIP_ID,
      stopId,
      { expectedRouteVersion: 3, bridgedTravelMode: "TRAIN" },
      expect.any(Object),
    );

    const memberId = "22222222-2222-4222-8222-222222222222";
    hoisted.verifyDemoSwitchMember.mockResolvedValue({ id: memberId, displayName: "Riya" });
    const switchRes = await demoSwitchHandler(
      new Request(`http://localhost/api/trips/${VALID_TRIP_ID}/demo-switch`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ memberId }),
      }),
      { params: Promise.resolve({ id: VALID_TRIP_ID }) },
    );
    expect(switchRes.status).toBe(200);
    const setCookie = switchRes.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("tripsplit_demo_actor=");
    expect(setCookie).not.toContain(memberId);
  });
});
