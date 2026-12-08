import { describe, expect, it } from "vitest";
import {
  createExpenseSchema,
  createStopSchema,
  createTripSchema,
  MAX_FX_RATE_MICROS,
  MAX_MONEY_MINOR,
  recordSettlementSchema,
  recoverSessionSchema,
  sendTripMessageSchema,
  syncQuerySchema,
  updateStopSchema,
  updateTripSchema,
} from "../src/contracts/schemas";

describe("API request Zod contracts", () => {
  it("rejects trips where endDate precedes startDate", () => {
    const res = createTripSchema.safeParse({
      name: "Bad Dates",
      origin: "Delhi",
      destination: "Jaipur",
      startDate: "2026-12-10",
      endDate: "2026-12-05",
      creatorName: "Aman",
    });
    expect(res.success).toBe(false);
  });

  it("rejects invalid IANA timezones and accepts valid ones", () => {
    for (const badTz of ["IST", "UTC+5:30", "Mars/Olympus"]) {
      expect(
        createTripSchema.safeParse({
          name: "Bad TZ",
          origin: "Delhi",
          destination: "Jaipur",
          startDate: "2026-12-05",
          endDate: "2026-12-10",
          timezone: badTz,
          creatorName: "Aman",
        }).success,
      ).toBe(false);

      expect(
        updateTripSchema.safeParse({ timezone: badTz }).success,
      ).toBe(false);
    }

    expect(
      createTripSchema.safeParse({
        name: "Valid TZ",
        origin: "Delhi",
        destination: "Jaipur",
        startDate: "2026-12-05",
        endDate: "2026-12-10",
        timezone: "America/New_York",
        creatorName: "Aman",
      }).success,
    ).toBe(true);
  });

  it("enforces PostgreSQL 64-bit safe upper bounds on money and FX rates", () => {
    const tooLargeMoney = MAX_MONEY_MINOR + 1;
    expect(
      createTripSchema.safeParse({
        name: "Huge Budget",
        origin: "Delhi",
        destination: "Jaipur",
        startDate: "2026-12-05",
        endDate: "2026-12-10",
        budgetMinor: tooLargeMoney,
        creatorName: "Aman",
      }).success,
    ).toBe(false);

    expect(
      createExpenseSchema.safeParse({
        title: "Chai",
        category: "FOOD",
        originalAmountMinor: tooLargeMoney,
        originalCurrency: "INR",
        incurredAt: "2026-12-07T10:00:00.000Z",
        paidByMemberId: "11111111-1111-4111-8111-111111111111",
        splitType: "EQUAL",
        participants: [{ memberId: "11111111-1111-4111-8111-111111111111" }],
      }).success,
    ).toBe(false);

    expect(
      createExpenseSchema.safeParse({
        title: "Chai",
        category: "FOOD",
        originalAmountMinor: 1000,
        originalCurrency: "USD",
        fxRateMicros: MAX_FX_RATE_MICROS + 1,
        incurredAt: "2026-12-07T10:00:00.000Z",
        paidByMemberId: "11111111-1111-4111-8111-111111111111",
        splitType: "EQUAL",
        participants: [{ memberId: "11111111-1111-4111-8111-111111111111" }],
      }).success,
    ).toBe(false);

    expect(
      recordSettlementSchema.safeParse({
        fromMemberId: "11111111-1111-4111-8111-111111111111",
        toMemberId: "22222222-2222-4222-8222-222222222222",
        amountMinor: tooLargeMoney,
      }).success,
    ).toBe(false);
  });

  it("rejects zero or negative expense amounts and empty participant lists", () => {
    const resZero = createExpenseSchema.safeParse({
      title: "Chai",
      category: "FOOD",
      originalAmountMinor: 0,
      originalCurrency: "INR",
      incurredAt: "2026-12-07T10:00:00.000Z",
      paidByMemberId: "11111111-1111-4111-8111-111111111111",
      splitType: "EQUAL",
      participants: [{ memberId: "11111111-1111-4111-8111-111111111111" }],
    });
    expect(resZero.success).toBe(false);

    const resEmpty = createExpenseSchema.safeParse({
      title: "Chai",
      category: "FOOD",
      originalAmountMinor: 5000,
      originalCurrency: "INR",
      incurredAt: "2026-12-07T10:00:00.000Z",
      paidByMemberId: "11111111-1111-4111-8111-111111111111",
      splitType: "EQUAL",
      participants: [],
    });
    expect(resEmpty.success).toBe(false);
  });

  it("rejects self-settlement transfers", () => {
    const sameId = "11111111-1111-4111-8111-111111111111";
    const res = recordSettlementSchema.safeParse({
      fromMemberId: sameId,
      toMemberId: sameId,
      amountMinor: 1000,
    });
    expect(res.success).toBe(false);
  });

  it("validates stop insertion payload with expectedRouteVersion", () => {
    const res = createStopSchema.safeParse({
      name: "Ajmer",
      insertAfterStopId: "11111111-1111-4111-8111-111111111111",
      expectedRouteVersion: 1,
      incomingTravelMode: "TRAIN",
      outgoingTravelMode: "CAR",
    });
    expect(res.success).toBe(true);
  });

  it("validates collaborative chat messages and secret login codes", () => {
    expect(sendTripMessageSchema.safeParse({ body: "   " }).success).toBe(false);
    expect(sendTripMessageSchema.safeParse({ body: "x".repeat(1501) }).success).toBe(false);
    expect(sendTripMessageSchema.safeParse({ body: "Meet at station gate 2" }).success).toBe(true);

    expect(recoverSessionSchema.safeParse({ secretCode: "abc" }).success).toBe(false);
    expect(recoverSessionSchema.safeParse({ secretCode: "TSK-ABCD-EFGH-JKLM" }).success).toBe(true);
  });

  it("enforces UPI VPA format and rejects duplicate categoryBudgets", () => {
    expect(
      createTripSchema.safeParse({
        name: "UPI Check",
        origin: "Delhi",
        destination: "Jaipur",
        startDate: "2026-12-05",
        endDate: "2026-12-10",
        creatorName: "Aman",
        creatorUpiId: "evil@upi&am=50000",
      }).success,
    ).toBe(false);

    expect(
      createTripSchema.safeParse({
        name: "UPI Check",
        origin: "Delhi",
        destination: "Jaipur",
        startDate: "2026-12-05",
        endDate: "2026-12-10",
        creatorName: "Aman",
        creatorUpiId: "aman.tripsplit@okicici",
      }).success,
    ).toBe(true);

    expect(
      updateTripSchema.safeParse({
        categoryBudgets: [
          { category: "FOOD", limitMinor: 5000 },
          { category: "FOOD", limitMinor: 10000 },
        ],
      }).success,
    ).toBe(false);
  });

  it("rejects nonexistent calendar dates, half-coords, inverted stop schedules, and invalid sync versions", () => {
    expect(
      createTripSchema.safeParse({
        name: "Bad Dates",
        origin: "Delhi",
        destination: "Jaipur",
        startDate: "2026-02-31",
        endDate: "2026-03-02",
        creatorName: "Aman",
      }).success,
    ).toBe(false);

    expect(
      createTripSchema.safeParse({
        name: "Half Coords",
        origin: "Delhi",
        originLat: 28.61,
        destination: "Jaipur",
        startDate: "2026-12-05",
        endDate: "2026-12-10",
        creatorName: "Aman",
      }).success,
    ).toBe(false);

    expect(
      createStopSchema.safeParse({
        name: "Jaipur",
        expectedRouteVersion: 1,
        arrivalAt: "2026-12-03T14:00:00.000Z",
        departureAt: "2026-12-03T10:00:00.000Z",
      }).success,
    ).toBe(false);

    expect(
      updateStopSchema.safeParse({
        expectedVersion: 1,
        lat: 26.9,
      }).success,
    ).toBe(false);

    expect(syncQuerySchema.parse({}).since).toBe(0);
    expect(syncQuerySchema.parse({ since: "12" }).since).toBe(12);
    expect(syncQuerySchema.safeParse({ since: "abc" }).success).toBe(false);
    expect(syncQuerySchema.safeParse({ since: "-1" }).success).toBe(false);
  });
});
