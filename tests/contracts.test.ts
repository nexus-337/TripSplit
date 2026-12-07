import { describe, expect, it } from "vitest";
import {
  createExpenseSchema,
  createStopSchema,
  createTripSchema,
  recordSettlementSchema,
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
});
