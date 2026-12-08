import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TripSplitDb } from "../src/server/db";

const hoisted = vi.hoisted(() => ({
  dbFactory: vi.fn(),
  geocodeStopName: vi.fn(),
  loadTripWorkspaceDTO: vi.fn(),
}));

vi.mock("@/server/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/server/db")>();
  return {
    ...actual,
    getDb: () => hoisted.dbFactory(),
  };
});

vi.mock("@/server/services/geocodeService", () => ({
  geocodeStopName: hoisted.geocodeStopName,
}));

vi.mock("@/server/services/activityLogger", () => ({
  bumpTripVersions: vi.fn(),
  recordActivity: vi.fn(),
}));

vi.mock("@/server/services/tripLoader", () => ({
  loadTripWorkspaceDTO: hoisted.loadTripWorkspaceDTO,
}));

import { requireTripAndMember } from "../src/server/services/authGuard";
import { updateStop } from "../src/server/services/stopService";
import { closeTrip } from "../src/server/services/tripService";

const TRIP_ID = "11111111-1111-4111-8111-111111111111";
const OWNER_ID = "22222222-2222-4222-8222-222222222221";
const OTHER_MEMBER_ID = "22222222-2222-4222-8222-222222222222";
const STOP_ID = "33333333-3333-4333-8333-333333333331";

function createQueryChain(rows: unknown[]) {
  const promise = Promise.resolve(rows);
  const chain = {
    where: () => chain,
    orderBy: () => chain,
    limit: () => chain,
    for: () => promise,
    then: promise.then.bind(promise),
  };
  return chain;
}

function makeDbMock(selectQueue: unknown[][], updateSets: unknown[] = []) {
  let idx = 0;
  const txLike = {
    select: () => ({
      from: () => createQueryChain(selectQueue[idx++] ?? []),
    }),
    update: () => ({
      set: (values: unknown) => {
        updateSets.push(values);
        return {
          where: () => ({
            returning: async () => [{ id: STOP_ID }],
          }),
        };
      },
    }),
  };

  return {
    ...txLike,
    transaction: async <T>(fn: (tx: typeof txLike) => Promise<T>) => fn(txLike),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("demo sandbox authGuard, closeTrip idempotency & stop rename re-geocoding", () => {
  it("blocks unauthenticated and non-owner access to demo sandboxes and restricts demoActorMemberId to active Admins", async () => {
    const demoTrip = {
      id: TRIP_ID,
      name: "Demo",
      status: "ACTIVE" as const,
      isDemo: true,
      permissionPreset: "BALANCED" as const,
      permissionsPolicy: {},
      routeVersion: 1,
      eventVersion: 1,
    };

    // Unauthenticated caller must get 401 instead of Admin takeover
    hoisted.dbFactory.mockReturnValue(makeDbMock([[demoTrip]]));
    await expect(
      requireTripAndMember(
        hoisted.dbFactory() as unknown as TripSplitDb,
        TRIP_ID,
        { sessionUserId: null, demoActorMemberId: OWNER_ID },
      ),
    ).rejects.toMatchObject({ status: 401, code: "UNAUTHENTICATED" });

    // Non-member session caller must get 403
    hoisted.dbFactory.mockReturnValue(makeDbMock([[demoTrip], []]));
    await expect(
      requireTripAndMember(
        hoisted.dbFactory() as unknown as TripSplitDb,
        TRIP_ID,
        { sessionUserId: "stranger-session", demoActorMemberId: OWNER_ID },
      ),
    ).rejects.toMatchObject({ status: 403, code: "NOT_A_MEMBER" });

    // Regular MEMBER session cannot impersonate Admin via demoActorMemberId
    const nonAdminMember = {
      id: OTHER_MEMBER_ID,
      tripId: TRIP_ID,
      userId: "guest-session",
      role: "MEMBER" as const,
      isCreator: false,
      status: "ACTIVE" as const,
    };
    const dbMemberAttempt = makeDbMock([[demoTrip], [nonAdminMember]]);
    const resMember = await requireTripAndMember(
      dbMemberAttempt as unknown as TripSplitDb,
      TRIP_ID,
      { sessionUserId: "guest-session", demoActorMemberId: OWNER_ID },
    );
    expect(resMember.member.id).toBe(OTHER_MEMBER_ID);

    // Active Admin sandbox owner CAN preview another member via demoActorMemberId
    const adminOwner = {
      id: OWNER_ID,
      tripId: TRIP_ID,
      userId: "owner-session",
      role: "ADMIN" as const,
      isCreator: true,
      status: "ACTIVE" as const,
    };
    const previewTarget = {
      id: OTHER_MEMBER_ID,
      tripId: TRIP_ID,
      userId: null,
      role: "MEMBER" as const,
      isCreator: false,
      status: "ACTIVE" as const,
    };
    const dbOwnerSwitch = makeDbMock([[demoTrip], [adminOwner], [previewTarget]]);
    const resSwitched = await requireTripAndMember(
      dbOwnerSwitch as unknown as TripSplitDb,
      TRIP_ID,
      { sessionUserId: "owner-session", demoActorMemberId: OTHER_MEMBER_ID },
    );
    expect(resSwitched.member.id).toBe(OTHER_MEMBER_ID);
  });

  it("keeps closeTrip idempotent when trip is already CLOSED", async () => {
    const closedTrip = {
      id: TRIP_ID,
      name: "Closed Trip",
      status: "CLOSED" as const,
      isDemo: false,
      permissionPreset: "BALANCED" as const,
      permissionsPolicy: {},
      routeVersion: 1,
      eventVersion: 2,
    };
    const adminMember = {
      id: OWNER_ID,
      tripId: TRIP_ID,
      userId: "owner-session",
      role: "ADMIN" as const,
      isCreator: true,
      status: "ACTIVE" as const,
    };

    const updateCalls: unknown[] = [];
    hoisted.dbFactory.mockReturnValue(
      makeDbMock([[closedTrip], [adminMember]], updateCalls),
    );
    hoisted.loadTripWorkspaceDTO.mockResolvedValue({ trip: closedTrip } as never);

    const out = await closeTrip(TRIP_ID, {
      sessionUserId: "owner-session",
      demoActorMemberId: null,
    });
    expect(out.trip.status).toBe("CLOSED");
    expect(updateCalls).toHaveLength(0);
  });

  it("clears/re-geocodes stale coordinates when renaming a stop without explicit pin coords", async () => {
    const activeTrip = {
      id: TRIP_ID,
      name: "Trip",
      status: "ACTIVE" as const,
      isDemo: false,
      permissionPreset: "BALANCED" as const,
      permissionsPolicy: {},
      routeVersion: 1,
      eventVersion: 1,
    };
    const adminMember = {
      id: OWNER_ID,
      tripId: TRIP_ID,
      userId: "owner-session",
      role: "ADMIN" as const,
      isCreator: true,
      status: "ACTIVE" as const,
    };
    const oldStop = {
      id: STOP_ID,
      tripId: TRIP_ID,
      name: "Jaipur",
      lat: 26.9124,
      lng: 75.7873,
      version: 1,
      arrivalAt: null,
      departureAt: null,
      durationMinutes: null,
      notes: null,
    };

    hoisted.geocodeStopName.mockResolvedValue(null);
    hoisted.loadTripWorkspaceDTO.mockResolvedValue({ trip: activeTrip } as never);

    const updateCalls: Array<Record<string, unknown>> = [];
    // Preflight select (trip, member, stop) + tx select (trip, member, stop, syncTripOriginAndDestination stops)
    hoisted.dbFactory.mockReturnValue(
      makeDbMock(
        [
          [activeTrip],
          [adminMember],
          [oldStop],
          [activeTrip],
          [adminMember],
          [oldStop],
          [],
        ],
        updateCalls,
      ),
    );

    await updateStop(
      TRIP_ID,
      STOP_ID,
      { expectedVersion: 1, name: "Unknown Village", lat: null, lng: null },
      { sessionUserId: "owner-session", demoActorMemberId: null },
    );

    expect(hoisted.geocodeStopName).toHaveBeenCalledWith("Unknown Village");
    expect(updateCalls[0]).toMatchObject({
      name: "Unknown Village",
      lat: null,
      lng: null,
    });
  });
});
