import { describe, expect, it } from "vitest";
import {
  evaluateTripPermissions,
  PRESET_POLICIES,
  resolvePermissionsPolicy,
} from "../src/domain/permissions";
import { evaluateMemberEligibility } from "../src/domain/eligibility";
import {
  buildGoogleMapsLegUrl,
  buildGoogleMapsRouteUrls,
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
    expect(closedCreator.canToggleTripStatus).toBe(true);
    expect(closedCreator.canEditTripSettings).toBe(false);
    expect(closedCreator.canEditPermissionsPolicy).toBe(false);
    expect(closedCreator.canManageMembers).toBe(false);
    expect(
      closedCreator.canRecordSettlement({ fromMemberId: "karan", toMemberId: "aman" }),
    ).toBe(true);
  });

  it("evaluates canLeaveSelf and canSendMessage correctly across roles and statuses", () => {
    const activeCreator = evaluateTripPermissions({
      tripStatus: "ACTIVE",
      preset: "BALANCED",
      member: creator,
    });
    expect(activeCreator.canLeaveSelf).toBe(false);
    expect(activeCreator.canSendMessage).toBe(true);

    const activeMember = evaluateTripPermissions({
      tripStatus: "ACTIVE",
      preset: "BALANCED",
      member,
    });
    expect(activeMember.canLeaveSelf).toBe(true);
    expect(activeMember.canSendMessage).toBe(true);

    const activeAdmin = evaluateTripPermissions({
      tripStatus: "ACTIVE",
      preset: "BALANCED",
      member: admin,
    });
    expect(activeAdmin.canLeaveSelf).toBe(true);
    expect(activeAdmin.canSendMessage).toBe(true);

    const leftMember = evaluateTripPermissions({
      tripStatus: "ACTIVE",
      preset: "BALANCED",
      member: leftAdmin,
    });
    expect(leftMember.canLeaveSelf).toBe(false);
    expect(leftMember.canSendMessage).toBe(true);

    const closedMember = evaluateTripPermissions({
      tripStatus: "CLOSED",
      preset: "BALANCED",
      member,
    });
    expect(closedMember.canLeaveSelf).toBe(false);
    expect(closedMember.canSendMessage).toBe(true);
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

  it("builds valid Google Maps single-leg and multi-stop URLs with phase and waypoint limits", () => {
    const legUrl = buildGoogleMapsLegUrl({
      from: { name: "Delhi", lat: 28.6139, lng: 77.209 },
      to: { name: "Jaipur", lat: null, lng: null },
      travelMode: "BIKE",
    });
    const parsedLeg = new URL(legUrl);
    expect(parsedLeg.searchParams.get("origin")).toBe("28.6139,77.209");
    expect(parsedLeg.searchParams.get("destination")).toBe("Jaipur");
    expect(parsedLeg.searchParams.get("travelmode")).toBe("two-wheeler");

    const trainLeg = new URL(
      buildGoogleMapsLegUrl({
        from: { name: "Delhi", lat: 28.6139, lng: 77.209 },
        to: { name: "Jaipur", lat: 26.9124, lng: 75.7873 },
        travelMode: "TRAIN",
      }),
    );
    expect(trainLeg.searchParams.get("travelmode")).toBe("transit");

    const roundStops = [
      { id: "s1", name: "Delhi", lat: 28.6, lng: 77.2, legPhase: "OUTBOUND" as const, stopRole: "ORIGIN" as const },
      { id: "s2", name: "Jaipur", lat: 26.9, lng: 75.7, legPhase: "OUTBOUND" as const, stopRole: "INTERMEDIATE" as const },
      { id: "s3", name: "Udaipur", lat: 24.5, lng: 73.7, legPhase: "OUTBOUND" as const, stopRole: "DESTINATION" as const },
      { id: "s4", name: "Kota", lat: 25.2, lng: 75.8, legPhase: "RETURN" as const, stopRole: "RETURN_STOP" as const },
      { id: "s5", name: "Delhi", lat: 28.6, lng: 77.2, legPhase: "RETURN" as const, stopRole: "RETURN_HOME" as const },
    ];
    const roundLegs = [
      { fromStopId: "s1", toStopId: "s2", legPhase: "OUTBOUND" as const, travelMode: "TRAIN" as const },
      { fromStopId: "s2", toStopId: "s3", legPhase: "OUTBOUND" as const, travelMode: "CAR" as const },
      { fromStopId: "s3", toStopId: "s4", legPhase: "RETURN" as const, travelMode: "CAR" as const },
      { fromStopId: "s4", toStopId: "s5", legPhase: "RETURN" as const, travelMode: "BUS" as const },
    ];

    const returnUrls = buildGoogleMapsRouteUrls({
      stops: roundStops,
      legs: roundLegs,
      phaseFilter: "RETURN",
    });
    expect(returnUrls).toHaveLength(1);
    const parsedReturn = new URL(returnUrls[0].url);
    expect(parsedReturn.searchParams.get("origin")).toBe("24.5,73.7");
    expect(parsedReturn.searchParams.get("waypoints")).toBe("25.2,75.8");
    expect(parsedReturn.searchParams.get("destination")).toBe("28.6,77.2");
    expect(parsedReturn.searchParams.get("travelmode")).toBe("driving");

    // 13 stops should split into 2 overlapping Google Maps URLs (max 11 stops per link)
    const longStops = Array.from({ length: 13 }, (_, idx) => ({
      id: `p${idx + 1}`,
      name: `Stop ${idx + 1}`,
      lat: null,
      lng: null,
      legPhase: "OUTBOUND" as const,
      stopRole: idx === 0 ? ("ORIGIN" as const) : idx === 12 ? ("DESTINATION" as const) : ("INTERMEDIATE" as const),
    }));
    const longLinks = buildGoogleMapsRouteUrls({ stops: longStops, legs: [] });
    expect(longLinks).toHaveLength(2);
    expect(longLinks[0].stopCount).toBe(11);
    expect(longLinks[1].stopCount).toBe(3);
  });
});
