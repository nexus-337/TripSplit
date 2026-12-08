import type {
  LegPhase,
  StopRole,
  TravelMode,
} from "@/contracts/types";

export interface RouteStopNode {
  id: string;
  orderIndex: number;
  stopRole: StopRole;
  legPhase: LegPhase;
}

export interface RouteLegPlan {
  fromStopId: string;
  toStopId: string;
  legPhase: LegPhase;
  travelMode: TravelMode;
  estimatedMinutes: number | null;
  notes: string | null;
}

export interface RouteStopInput {
  id: string;
  legPhase?: LegPhase;
  stopRole?: StopRole;
}

/**
 * Derives the semantic `StopRole` from a stop's position, phase, and trip type.
 */
export function deriveStopRole(
  index: number,
  totalStops: number,
  legPhase: LegPhase = "OUTBOUND",
  tripType: "ONE_WAY" | "ROUND_TRIP" = "ONE_WAY",
  outboundLastIndex?: number,
): StopRole {
  if (tripType === "ONE_WAY") {
    if (index === 0) return "ORIGIN";
    if (index === totalStops - 1) return "DESTINATION";
    return "INTERMEDIATE";
  }

  if (index === 0) return "ORIGIN";
  if (index === totalStops - 1) return "RETURN_HOME";
  if (legPhase === "OUTBOUND") {
    if (outboundLastIndex != null && index === outboundLastIndex) {
      return "DESTINATION";
    }
    return "INTERMEDIATE";
  }
  return "RETURN_STOP";
}

/**
 * Recomputes normalized `orderIndex`, `legPhase`, and `stopRole` across an ordered stop list.
 */
export function assignRolesAndPhases(
  orderedItems: Array<{ id: string; legPhase: LegPhase }>,
  tripType: "ONE_WAY" | "ROUND_TRIP",
): RouteStopNode[] {
  if (tripType === "ONE_WAY") {
    return orderedItems.map((item, idx) => ({
      id: item.id,
      orderIndex: idx,
      legPhase: "OUTBOUND" as const,
      stopRole: deriveStopRole(idx, orderedItems.length, "OUTBOUND", "ONE_WAY"),
    }));
  }

  let lastOutboundIdx = -1;
  orderedItems.forEach((item, idx) => {
    if (item.legPhase === "OUTBOUND") {
      lastOutboundIdx = idx;
    }
  });
  if (lastOutboundIdx < 1) {
    lastOutboundIdx = Math.max(1, orderedItems.length - 2);
  }

  return orderedItems.map((item, idx) => ({
    id: item.id,
    orderIndex: idx,
    legPhase: item.legPhase,
    stopRole: deriveStopRole(
      idx,
      orderedItems.length,
      item.legPhase,
      "ROUND_TRIP",
      lastOutboundIdx,
    ),
  }));
}

export function computeDurationMinutes(
  arrivalAt: string | null | undefined,
  departureAt: string | null | undefined,
  explicitDurationMinutes?: number | null,
): number | null {
  if (arrivalAt && departureAt) {
    const start = new Date(arrivalAt).getTime();
    const end = new Date(departureAt).getTime();
    if (!Number.isNaN(start) && !Number.isNaN(end) && end >= start) {
      return Math.round((end - start) / 60_000);
    }
  }
  return explicitDurationMinutes ?? null;
}

/**
 * Rebuilds contiguous leg plans for `orderedStops`, preserving existing legs for untouched
 * `(fromStopId, toStopId)` pairs and using `resolveNewMode` for newly formed links.
 */
export function rebuildRouteLegs(params: {
  orderedStops: RouteStopNode[];
  existingLegs: RouteLegPlan[];
  tripType: "ONE_WAY" | "ROUND_TRIP";
  resolveNewMode?: (fromStopId: string, toStopId: string, legPhase: LegPhase) => TravelMode;
}): RouteLegPlan[] {
  const { orderedStops, existingLegs, tripType, resolveNewMode } = params;
  const legByPair = new Map(
    existingLegs.map((leg) => [`${leg.fromStopId}->${leg.toStopId}`, leg]),
  );
  const phaseById = new Map(orderedStops.map((s) => [s.id, s.legPhase]));

  const legs: RouteLegPlan[] = [];
  for (let i = 0; i < orderedStops.length - 1; i++) {
    const fromStopId = orderedStops[i].id;
    const toStopId = orderedStops[i + 1].id;
    const derivedLegPhase: LegPhase =
      tripType === "ROUND_TRIP"
        ? (phaseById.get(toStopId) ?? "OUTBOUND")
        : "OUTBOUND";

    const existing = legByPair.get(`${fromStopId}->${toStopId}`);
    if (existing) {
      legs.push({ ...existing, legPhase: derivedLegPhase });
    } else {
      legs.push({
        fromStopId,
        toStopId,
        legPhase: derivedLegPhase,
        travelMode: resolveNewMode
          ? resolveNewMode(fromStopId, toStopId, derivedLegPhase)
          : "CAR",
        estimatedMinutes: null,
        notes: null,
      });
    }
  }
  return legs;
}

export function isProtectedRoundTripAnchor(
  stopRole: StopRole | undefined,
  tripType: "ONE_WAY" | "ROUND_TRIP",
): boolean {
  return (
    tripType === "ROUND_TRIP" &&
    (stopRole === "ORIGIN" ||
      stopRole === "DESTINATION" ||
      stopRole === "RETURN_HOME")
  );
}

/**
 * Checks whether moving the stop at `index` by `delta` (`-1` earlier, `+1` later)
 * preserves round-trip anchor and phase-boundary invariants.
 */
export function canMoveStopInDirection(params: {
  stops: Array<{ stopRole: StopRole; legPhase: LegPhase }>;
  index: number;
  delta: -1 | 1;
  tripType: "ONE_WAY" | "ROUND_TRIP";
}): boolean {
  const { stops, index, delta, tripType } = params;
  if (index < 0 || index >= stops.length) return false;
  if (tripType === "ONE_WAY") {
    return delta === -1 ? index > 0 : index < stops.length - 1;
  }

  const stop = stops[index];
  if (isProtectedRoundTripAnchor(stop.stopRole, tripType)) {
    return false;
  }

  const destIdx = stops.findIndex((s) => s.stopRole === "DESTINATION");
  if (delta === -1) {
    return stop.legPhase === "OUTBOUND" ? index > 1 : index > destIdx + 1;
  }
  return stop.legPhase === "OUTBOUND"
    ? index < destIdx - 1
    : index < stops.length - 2;
}

export function canDeleteStopFromRoute(params: {
  totalStops: number;
  stopRole: StopRole | undefined;
  tripType: "ONE_WAY" | "ROUND_TRIP";
}): boolean {
  if (params.totalStops <= 2) return false;
  return !isProtectedRoundTripAnchor(params.stopRole, params.tripType);
}

/**
 * Inserts a new stop either after `insertAfterStopId` or at the end of `legPhase`.
 * In ROUND_TRIP mode, legs derive `legPhase` from their `toStop.legPhase` so
 * `DESTINATION -> first_return_stop` is always tagged `RETURN`.
 */
export function planStopInsertion(params: {
  tripType?: "ONE_WAY" | "ROUND_TRIP";
  existingStops: RouteStopInput[];
  existingLegs: RouteLegPlan[];
  newStopId: string;
  insertAfterStopId?: string;
  legPhase?: LegPhase;
  incomingTravelMode: TravelMode;
  outgoingTravelMode: TravelMode;
}): {
  orderedStops: RouteStopNode[];
  legs: RouteLegPlan[];
} {
  const {
    tripType = "ONE_WAY",
    existingStops,
    existingLegs,
    newStopId,
    insertAfterStopId,
    legPhase: requestedPhase,
    incomingTravelMode,
    outgoingTravelMode,
  } = params;

  const normalized = existingStops.map((s) => ({
    id: s.id,
    legPhase: (s.legPhase ?? "OUTBOUND") as LegPhase,
    stopRole: s.stopRole,
  }));

  let insertIndex = normalized.length;
  let newStopPhase: LegPhase = "OUTBOUND";

  if (insertAfterStopId) {
    const idx = normalized.findIndex((s) => s.id === insertAfterStopId);
    if (idx === -1) {
      throw new Error(`insertAfterStopId ${insertAfterStopId} not found in route`);
    }
    if (tripType === "ROUND_TRIP" && idx === normalized.length - 1) {
      throw new Error("Cannot insert a stop after Return Home");
    }
    insertIndex = idx + 1;

    if (tripType === "ROUND_TRIP") {
      const anchor = normalized[idx];
      newStopPhase =
        anchor.stopRole === "DESTINATION" || anchor.legPhase === "RETURN"
          ? "RETURN"
          : "OUTBOUND";
    }
  } else if (tripType === "ROUND_TRIP") {
    const targetPhase = requestedPhase ?? "OUTBOUND";
    newStopPhase = targetPhase;
    if (targetPhase === "RETURN") {
      insertIndex = Math.max(2, normalized.length - 1);
    } else {
      const destIdx = normalized.findIndex((s) => s.stopRole === "DESTINATION");
      insertIndex = destIdx >= 1 ? destIdx : Math.max(1, normalized.length - 1);
    }
  } else {
    const destIdx = normalized.findIndex((s) => s.stopRole === "DESTINATION");
    insertIndex = destIdx >= 1 ? destIdx : Math.max(1, normalized.length - 1);
  }

  const nextItems = [...normalized];
  nextItems.splice(insertIndex, 0, {
    id: newStopId,
    legPhase: newStopPhase,
    stopRole: undefined,
  });

  const orderedStops = assignRolesAndPhases(nextItems, tripType);
  const legs = rebuildRouteLegs({
    orderedStops,
    existingLegs,
    tripType,
    resolveNewMode: (fromStopId, toStopId) => {
      if (toStopId === newStopId) return incomingTravelMode;
      if (fromStopId === newStopId) return outgoingTravelMode;
      return "CAR";
    },
  });

  return { orderedStops, legs };
}

/**
 * Removes a stop and bridges adjacent legs cleanly.
 * Guards against deleting <= 2 stops in ONE_WAY or any of the 3 anchors in ROUND_TRIP.
 */
export function planStopDeletion(params: {
  tripType?: "ONE_WAY" | "ROUND_TRIP";
  existingStops: RouteStopInput[];
  existingLegs: RouteLegPlan[];
  removeStopId: string;
  bridgedTravelMode?: TravelMode;
}): {
  orderedStops: RouteStopNode[];
  legs: RouteLegPlan[];
} {
  const {
    tripType = "ONE_WAY",
    existingStops,
    existingLegs,
    removeStopId,
    bridgedTravelMode,
  } = params;

  if (existingStops.length <= 2) {
    throw new Error("A route must keep at least an Origin and a Destination");
  }

  const removeIdx = existingStops.findIndex((s) => s.id === removeStopId);
  if (removeIdx === -1) {
    throw new Error(`Stop ${removeStopId} not found in route`);
  }

  const target = existingStops[removeIdx];
  if (isProtectedRoundTripAnchor(target.stopRole, tripType)) {
    throw new Error(
      "Cannot delete Origin, Destination, or Return Home in a Round Trip. Switch to One-Way first if removing the return leg.",
    );
  }

  const legByPair = new Map(
    existingLegs.map((leg) => [`${leg.fromStopId}->${leg.toStopId}`, leg]),
  );

  const nextItems = existingStops
    .filter((s) => s.id !== removeStopId)
    .map((s) => ({
      id: s.id,
      legPhase: (s.legPhase ?? "OUTBOUND") as LegPhase,
    }));

  const orderedStops = assignRolesAndPhases(nextItems, tripType);
  const legs = rebuildRouteLegs({
    orderedStops,
    existingLegs,
    tripType,
    resolveNewMode: (fromStopId) => {
      const incoming = legByPair.get(`${fromStopId}->${removeStopId}`);
      return bridgedTravelMode ?? incoming?.travelMode ?? "CAR";
    },
  });

  return { orderedStops, legs };
}

/**
 * Reorders stops while enforcing round-trip anchor & phase invariants and
 * preserving existing travel modes for unchanged stop pairs.
 */
export function planRouteReorder(params: {
  tripType?: "ONE_WAY" | "ROUND_TRIP";
  existingStops: RouteStopInput[];
  existingLegs: RouteLegPlan[];
  orderedStopIds: string[];
}): {
  orderedStops: RouteStopNode[];
  legs: RouteLegPlan[];
} {
  const {
    tripType = "ONE_WAY",
    existingStops,
    existingLegs,
    orderedStopIds,
  } = params;

  if (orderedStopIds.length !== existingStops.length) {
    throw new Error("Reorder payload must include every stop exactly once");
  }

  const existingById = new Map(existingStops.map((s) => [s.id, s]));
  const seen = new Set<string>();
  for (const id of orderedStopIds) {
    if (!existingById.has(id) || seen.has(id)) {
      throw new Error("Invalid stop IDs in reorder payload");
    }
    seen.add(id);
  }

  if (tripType === "ROUND_TRIP") {
    const origin = existingStops.find((s) => s.stopRole === "ORIGIN");
    const dest = existingStops.find((s) => s.stopRole === "DESTINATION");
    const returnHome = existingStops.find((s) => s.stopRole === "RETURN_HOME");

    if (origin && orderedStopIds[0] !== origin.id) {
      throw new Error("Origin must stay as the first stop in a Round Trip");
    }
    if (returnHome && orderedStopIds[orderedStopIds.length - 1] !== returnHome.id) {
      throw new Error("Return Home must stay as the final stop in a Round Trip");
    }
    if (dest) {
      const destNewIdx = orderedStopIds.indexOf(dest.id);
      for (let i = 0; i < orderedStopIds.length; i++) {
        const st = existingById.get(orderedStopIds[i])!;
        if (st.legPhase === "OUTBOUND" && st.id !== dest.id && i > destNewIdx) {
          throw new Error(
            "Outbound stops cannot be moved past the Destination turnaround stop",
          );
        }
        if (st.legPhase === "RETURN" && i < destNewIdx) {
          throw new Error(
            "Return stops cannot be moved ahead of the Destination turnaround stop",
          );
        }
      }
    }
  }

  const outgoingDefault = new Map<string, TravelMode>();
  for (const leg of existingLegs) {
    outgoingDefault.set(leg.fromStopId, leg.travelMode);
  }

  const nextItems = orderedStopIds.map((id) => ({
    id,
    legPhase: (existingById.get(id)?.legPhase ?? "OUTBOUND") as LegPhase,
  }));

  const orderedStops = assignRolesAndPhases(nextItems, tripType);
  const legs = rebuildRouteLegs({
    orderedStops,
    existingLegs,
    tripType,
    resolveNewMode: (fromStopId) => outgoingDefault.get(fromStopId) ?? "CAR",
  });

  return { orderedStops, legs };
}

/**
 * Computes the normalized ONE_WAY stop roles and legs after dropping RETURN stops.
 */
export function planConvertToOneWay(params: {
  outboundStops: Array<{ id: string }>;
  existingLegs: RouteLegPlan[];
}): {
  orderedStops: RouteStopNode[];
  legs: RouteLegPlan[];
} {
  const orderedStops = assignRolesAndPhases(
    params.outboundStops.map((s) => ({ id: s.id, legPhase: "OUTBOUND" as const })),
    "ONE_WAY",
  );
  const legs = rebuildRouteLegs({
    orderedStops,
    existingLegs: params.existingLegs,
    tripType: "ONE_WAY",
  });
  return { orderedStops, legs };
}
