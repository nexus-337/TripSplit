import { describe, expect, it } from "vitest";
import {
  evaluateTripPermissions,
  PRESET_POLICIES,
  resolvePermissionsPolicy,
} from "../src/domain/permissions";
import { evaluateMemberEligibility } from "../src/domain/eligibility";
import {
  computeCurrentTripStage,
  findNearestStop,
  planRouteReorder,
  planStopDeletion,
  planStopInsertion,
} from "../src/domain/route";
import type { RouteStopDTO } from "../src/contracts/types";

describe("permissions domain (RBAC & lifecycle overrides)", () => {
  const creator = {
    id: "aman",
    role: "ADMIN" as const,
    isCreator: true,
    status: "ACTIVE" as const,
  };
  const admin = {
    id: "riya",
    role: "ADMIN" as const,
    isCreator: false,
    status: "ACTIVE" as const,
  };
  const member = {
    id: "karan",
    role: "MEMBER" as const,
    isCreator: false,
    status: "ACTIVE" as const,
  };
  const leftAdmin = {
    id: "ex-admin",
    role: "ADMIN" as const,
    isCreator: false,
    status: "LEFT" as const,
  };

  it("gives only the Creator permission to edit permission policies", () => {
    expect(
      evaluateTripPermissions({
        tripStatus: "ACTIVE",
        preset: "BALANCED",
        member: creator,
      }).canEditPermissionsPolicy,
    ).toBe(true);

    expect(
      evaluateTripPermissions({
        tripStatus: "ACTIVE",
        preset: "BALANCED",
        member: admin,
      }).canEditPermissionsPolicy,
    ).toBe(false);
  });

  it("enforces BALANCED preset (own expenses only, no stop delete for members, involved settlements)", () => {
    const perms = evaluateTripPermissions({
      tripStatus: "ACTIVE",
      preset: "BALANCED",
      member,
    });

    expect(perms.canAddEditRoute).toBe(true);
    expect(perms.canReorderRoute).toBe(true);
    expect(perms.canDeleteStop).toBe(false);

    expect(
      perms.canEditExpense({ createdByMemberId: "karan", paidByMemberId: "aman" }),
    ).toBe(true);
    expect(
      perms.canEditExpense({ createdByMemberId: "aman", paidByMemberId: "karan" }),
    ).toBe(true);
    expect(
      perms.canEditExpense({ createdByMemberId: "aman", paidByMemberId: "riya" }),
    ).toBe(false);

    expect(
      perms.canRecordSettlement({ fromMemberId: "karan", toMemberId: "aman" }),
    ).toBe(true);
    expect(
      perms.canRecordSettlement({ fromMemberId: "riya", toMemberId: "aman" }),
    ).toBe(false);
  });

  it("strips Admin powers when marked LEFT and respects ADMIN_ONLY settlements", () => {
    const balancedLeft = evaluateTripPermissions({
      tripStatus: "ACTIVE",
      preset: "BALANCED",
      member: leftAdmin,
    });
    expect(balancedLeft.isEffectiveAdmin).toBe(false);
    expect(balancedLeft.canEditTripSettings).toBe(false);
    expect(balancedLeft.canManageMembers).toBe(false);
    expect(balancedLeft.canCreateExpense).toBe(false);
    expect(
      balancedLeft.canRecordSettlement({ fromMemberId: "ex-admin", toMemberId: "aman" }),
    ).toBe(true);
    expect(
      balancedLeft.canRecordSettlement({ fromMemberId: "karan", toMemberId: "aman" }),
    ).toBe(false);

    const adminOnlySettlement = evaluateTripPermissions({
      tripStatus: "ACTIVE",
      preset: "CUSTOM",
      policy: { ...PRESET_POLICIES.BALANCED, settlementRecord: "ADMIN_ONLY" },
      member: leftAdmin,
    });
    expect(
      adminOnlySettlement.canRecordSettlement({
        fromMemberId: "ex-admin",
        toMemberId: "aman",
      }),
    ).toBe(false);
  });

  it("blocks route & expense edits on CLOSED trips while keeping settlements active", () => {
    const closedCreator = evaluateTripPermissions({
      tripStatus: "CLOSED",
      preset: "BALANCED",
      member: creator,
    });
    expect(closedCreator.canAddEditRoute).toBe(false);
    expect(closedCreator.canCreateExpense).toBe(false);
    expect(closedCreator.canEditTripSettings).toBe(true);
    expect(
      closedCreator.canRecordSettlement({ fromMemberId: "karan", toMemberId: "aman" }),
    ).toBe(true);
  });

  it("resolves CUSTOM policies safely with BALANCED fallback fields", () => {
    const resolved = resolvePermissionsPolicy("CUSTOM", {
      routeDelete: "ALL_MEMBERS",
    });
    expect(resolved.routeDelete).toBe("ALL_MEMBERS");
    expect(resolved.expenseEdit).toBe("OWNER_AND_ADMIN");
  });
});

describe("unified stop + timestamp eligibility & round-trip domain", () => {
  it("excludes member when expense stopId falls outside [entryStopId, exitStopId]", () => {
    const stopOrderById = new Map([
      ["delhi", 0],
      ["jaipur", 1],
      ["pushkar", 2],
      ["udaipur", 3],
    ]);
    const neha = {
      id: "neha",
      joinedAt: "2026-12-01T06:00:00.000Z", // timestamp is Day 1, but entry stop is Pushkar (2)!
      leftAt: null,
      entryStopId: "pushkar",
      exitStopId: "udaipur",
    };

    const jaipurRes = evaluateMemberEligibility(neha, {
      incurredAt: "2026-12-02T12:00:00.000Z",
      incurredPrecision: "DATE",
      timeZone: "Asia/Kolkata",
      expenseStopOrderIndex: 1,
      stopOrderById,
    });
    expect(jaipurRes).toEqual({
      memberId: "neha",
      eligible: false,
      reason: "JOINED_LATER",
    });

    const pushkarRes = evaluateMemberEligibility(neha, {
      incurredAt: "2026-12-02T12:00:00.000Z",
      incurredPrecision: "DATE",
      timeZone: "Asia/Kolkata",
      expenseStopOrderIndex: 2,
      stopOrderById,
    });
    expect(pushkarRes.eligible).toBe(true);
  });

  it("handles ROUND_TRIP insertion, phase-bounded reorder, and anchor deletion guards", () => {
    const stops = [
      { id: "delhi-out", legPhase: "OUTBOUND" as const, stopRole: "ORIGIN" as const },
      { id: "jaipur", legPhase: "OUTBOUND" as const, stopRole: "INTERMEDIATE" as const },
      { id: "udaipur", legPhase: "OUTBOUND" as const, stopRole: "DESTINATION" as const },
      { id: "delhi-ret", legPhase: "RETURN" as const, stopRole: "RETURN_HOME" as const },
    ];
    const legs = [
      { fromStopId: "delhi-out", toStopId: "jaipur", legPhase: "OUTBOUND" as const, travelMode: "TRAIN" as const, estimatedMinutes: null, notes: null },
      { fromStopId: "jaipur", toStopId: "udaipur", legPhase: "OUTBOUND" as const, travelMode: "BUS" as const, estimatedMinutes: null, notes: null },
      { fromStopId: "udaipur", toStopId: "delhi-ret", legPhase: "RETURN" as const, travelMode: "FLIGHT" as const, estimatedMinutes: null, notes: null },
    ];

    const inserted = planStopInsertion({
      tripType: "ROUND_TRIP",
      existingStops: stops,
      existingLegs: legs,
      newStopId: "kota",
      insertAfterStopId: "udaipur",
      incomingTravelMode: "CAR",
      outgoingTravelMode: "TRAIN",
    });

    expect(inserted.orderedStops.map((s) => `${s.id}:${s.stopRole}:${s.legPhase}`)).toEqual([
      "delhi-out:ORIGIN:OUTBOUND",
      "jaipur:INTERMEDIATE:OUTBOUND",
      "udaipur:DESTINATION:OUTBOUND",
      "kota:RETURN_STOP:RETURN",
      "delhi-ret:RETURN_HOME:RETURN",
    ]);
    // Leg from DESTINATION -> first_return_stop must be RETURN!
    expect(inserted.legs[2]).toMatchObject({
      fromStopId: "udaipur",
      toStopId: "kota",
      legPhase: "RETURN",
      travelMode: "CAR",
    });

    // Reject moving outbound stop past DESTINATION
    expect(() =>
      planRouteReorder({
        tripType: "ROUND_TRIP",
        existingStops: inserted.orderedStops,
        existingLegs: inserted.legs,
        orderedStopIds: ["delhi-out", "udaipur", "jaipur", "kota", "delhi-ret"],
      }),
    ).toThrow();

    // Reject deleting turnaround DESTINATION in ROUND_TRIP
    expect(() =>
      planStopDeletion({
        tripType: "ROUND_TRIP",
        existingStops: inserted.orderedStops,
        existingLegs: inserted.legs,
        removeStopId: "udaipur",
      }),
    ).toThrow();
  });

  it("tie-breaks duplicate round-trip coordinates by time/phase and enforces 100 km cap", () => {
    const baseStop = (
      id: string,
      legPhase: "OUTBOUND" | "RETURN",
      arrivalAt: string,
    ): RouteStopDTO => ({
      id,
      tripId: "t1",
      name: "Jaipur",
      stopRole: legPhase === "OUTBOUND" ? "INTERMEDIATE" : "RETURN_STOP",
      legPhase,
      orderIndex: legPhase === "OUTBOUND" ? 1 : 3,
      arrivalAt,
      departureAt: null,
      durationMinutes: null,
      notes: null,
      lat: 26.9124,
      lng: 75.7873,
      version: 1,
      stopSpendMinor: 0,
    });

    const outboundJaipur = baseStop("j-out", "OUTBOUND", "2026-12-02T10:00:00Z");
    const returnJaipur = baseStop("j-ret", "RETURN", "2026-12-05T14:00:00Z");

    const day5Match = findNearestStop({
      lat: 26.913,
      lng: 75.788,
      stops: [outboundJaipur, returnJaipur],
      tripStartDate: "2026-12-01",
      tripEndDate: "2026-12-06",
      referenceInstant: new Date("2026-12-05T15:00:00Z"),
    });
    expect(day5Match?.stop.id).toBe("j-ret");

    // 1000+ km away should return null (100 km cap)
    const farMatch = findNearestStop({
      lat: 12.9716,
      lng: 77.5946,
      stops: [outboundJaipur, returnJaipur],
      tripStartDate: "2026-12-01",
      tripEndDate: "2026-12-06",
    });
    expect(farMatch).toBeNull();
  });

  it("computes schedule-inferred stage banner cleanly even when stop times are null", () => {
    const stage = computeCurrentTripStage({
      trip: {
        status: "ACTIVE",
        startDate: "2026-12-05",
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
          id: "s2",
          tripId: "t1",
          name: "Udaipur",
          stopRole: "DESTINATION",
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
      ],
      legs: [],
      now: new Date("2026-12-07T06:00:00Z"),
    });
    expect(stage.statusLabel).toBe("Day 3 of 6");
  });
});
