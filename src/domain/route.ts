import type {
  LegPhase,
  RouteLegDTO,
  RouteStopDTO,
  StopRole,
  TravelMode,
  TripSummaryDTO,
} from "@/contracts/types";
import { formatLocalDateInZone, getTripDayNumber } from "./eligibility";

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

function assignRolesAndPhases(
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
 * Inserts a new stop either after `insertAfterStopId` or at the end of `legPhase`.
 * In ROUND_TRIP mode, legs derive `legPhase` from their `toStop.legPhase` so
 * `DESTINATION -> first_return_stop` is always tagged `RETURN`.
 */
export function planStopInsertion(params: {
  tripType?: "ONE_WAY" | "ROUND_TRIP";
  existingStops: Array<{ id: string; legPhase?: LegPhase; stopRole?: StopRole }>;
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

  const legByPair = new Map<string, RouteLegPlan>();
  for (const leg of existingLegs) {
    legByPair.set(`${leg.fromStopId}->${leg.toStopId}`, leg);
  }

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
      // Insert just before RETURN_HOME (last stop)
      insertIndex = Math.max(2, normalized.length - 1);
    } else {
      // Insert just before DESTINATION (last outbound stop)
      const destIdx = normalized.findIndex((s) => s.stopRole === "DESTINATION");
      insertIndex = destIdx >= 1 ? destIdx : Math.max(1, normalized.length - 1);
    }
  } else {
    // On ONE_WAY, omitting insertAfterStopId inserts a stopover before DESTINATION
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
  const phaseById = new Map(orderedStops.map((s) => [s.id, s.legPhase]));

  const legs: RouteLegPlan[] = [];
  for (let i = 0; i < orderedStops.length - 1; i++) {
    const fromStopId = orderedStops[i].id;
    const toStopId = orderedStops[i + 1].id;
    const derivedLegPhase =
      tripType === "ROUND_TRIP"
        ? (phaseById.get(toStopId) ?? "OUTBOUND")
        : "OUTBOUND";

    const existing = legByPair.get(`${fromStopId}->${toStopId}`);
    if (existing) {
      legs.push({ ...existing, legPhase: derivedLegPhase });
    } else if (toStopId === newStopId) {
      legs.push({
        fromStopId,
        toStopId,
        legPhase: derivedLegPhase,
        travelMode: incomingTravelMode,
        estimatedMinutes: null,
        notes: null,
      });
    } else if (fromStopId === newStopId) {
      legs.push({
        fromStopId,
        toStopId,
        legPhase: derivedLegPhase,
        travelMode: outgoingTravelMode,
        estimatedMinutes: null,
        notes: null,
      });
    } else {
      legs.push({
        fromStopId,
        toStopId,
        legPhase: derivedLegPhase,
        travelMode: "CAR",
        estimatedMinutes: null,
        notes: null,
      });
    }
  }

  return { orderedStops, legs };
}

/**
 * Removes a stop and bridges adjacent legs cleanly.
 * Guards against deleting <= 2 stops in ONE_WAY or any of the 3 anchors in ROUND_TRIP.
 */
export function planStopDeletion(params: {
  tripType?: "ONE_WAY" | "ROUND_TRIP";
  existingStops: Array<{ id: string; legPhase?: LegPhase; stopRole?: StopRole }>;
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
  if (
    tripType === "ROUND_TRIP" &&
    (target.stopRole === "ORIGIN" ||
      target.stopRole === "DESTINATION" ||
      target.stopRole === "RETURN_HOME")
  ) {
    throw new Error(
      "Cannot delete Origin, Destination, or Return Home in a Round Trip. Switch to One-Way first if removing the return leg.",
    );
  }

  const legByPair = new Map<string, RouteLegPlan>();
  for (const leg of existingLegs) {
    legByPair.set(`${leg.fromStopId}->${leg.toStopId}`, leg);
  }

  const nextItems = existingStops
    .filter((s) => s.id !== removeStopId)
    .map((s) => ({
      id: s.id,
      legPhase: (s.legPhase ?? "OUTBOUND") as LegPhase,
    }));

  const orderedStops = assignRolesAndPhases(nextItems, tripType);
  const phaseById = new Map(orderedStops.map((s) => [s.id, s.legPhase]));

  const legs: RouteLegPlan[] = [];
  for (let i = 0; i < orderedStops.length - 1; i++) {
    const fromStopId = orderedStops[i].id;
    const toStopId = orderedStops[i + 1].id;
    const derivedLegPhase =
      tripType === "ROUND_TRIP"
        ? (phaseById.get(toStopId) ?? "OUTBOUND")
        : "OUTBOUND";

    const existing = legByPair.get(`${fromStopId}->${toStopId}`);
    if (existing) {
      legs.push({ ...existing, legPhase: derivedLegPhase });
    } else {
      const incoming = legByPair.get(`${fromStopId}->${removeStopId}`);
      legs.push({
        fromStopId,
        toStopId,
        legPhase: derivedLegPhase,
        travelMode: bridgedTravelMode ?? incoming?.travelMode ?? "CAR",
        estimatedMinutes: null,
        notes: null,
      });
    }
  }

  return { orderedStops, legs };
}

/**
 * Reorders stops while enforcing round-trip anchor & phase invariants and
 * preserving existing travel modes for unchanged stop pairs.
 */
export function planRouteReorder(params: {
  tripType?: "ONE_WAY" | "ROUND_TRIP";
  existingStops: Array<{ id: string; legPhase?: LegPhase; stopRole?: StopRole }>;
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

  const legByPair = new Map<string, RouteLegPlan>();
  const outgoingDefault = new Map<string, TravelMode>();
  for (const leg of existingLegs) {
    legByPair.set(`${leg.fromStopId}->${leg.toStopId}`, leg);
    outgoingDefault.set(leg.fromStopId, leg.travelMode);
  }

  const nextItems = orderedStopIds.map((id) => ({
    id,
    legPhase: (existingById.get(id)?.legPhase ?? "OUTBOUND") as LegPhase,
  }));

  const orderedStops = assignRolesAndPhases(nextItems, tripType);
  const phaseById = new Map(orderedStops.map((s) => [s.id, s.legPhase]));

  const legs: RouteLegPlan[] = [];
  for (let i = 0; i < orderedStops.length - 1; i++) {
    const fromStopId = orderedStops[i].id;
    const toStopId = orderedStops[i + 1].id;
    const derivedLegPhase =
      tripType === "ROUND_TRIP"
        ? (phaseById.get(toStopId) ?? "OUTBOUND")
        : "OUTBOUND";

    const preserved = legByPair.get(`${fromStopId}->${toStopId}`);
    legs.push(
      preserved
        ? { ...preserved, legPhase: derivedLegPhase }
        : {
            fromStopId,
            toStopId,
            legPhase: derivedLegPhase,
            travelMode: outgoingDefault.get(fromStopId) ?? "CAR",
            estimatedMinutes: null,
            notes: null,
          },
    );
  }

  return { orderedStops, legs };
}

export interface TripStageBanner {
  statusLabel: string;
  headline: string;
  subline: string;
  tone: "cyan" | "emerald" | "indigo" | "amber";
}

function getEffectiveDepartureMs(stop: RouteStopDTO): number | null {
  if (stop.departureAt) return new Date(stop.departureAt).getTime();
  if (stop.arrivalAt && stop.durationMinutes != null) {
    return new Date(stop.arrivalAt).getTime() + stop.durationMinutes * 60_000;
  }
  return null;
}

/**
 * Automatically infers the group's current stop / leg from timestamps (or calendar dates
 * when stop clock times are unset) so members never have to manually check in.
 */
export function computeCurrentTripStage(params: {
  trip: Pick<TripSummaryDTO, "status" | "startDate" | "endDate" | "timezone">;
  stops: RouteStopDTO[];
  legs: RouteLegDTO[];
  now?: Date;
}): TripStageBanner {
  const { trip, stops, legs, now = new Date() } = params;

  if (stops.length === 0) {
    return {
      statusLabel: "Planning",
      headline: "Add your first stops",
      subline: "No route stops defined yet.",
      tone: "cyan",
    };
  }

  if (trip.status === "CLOSED") {
    return {
      statusLabel: "Completed",
      headline: `${stops[0].name} → ${stops[stops.length - 1].name}`,
      subline: "Trip finalized — ready for settlement.",
      tone: "emerald",
    };
  }

  const nowMs = now.getTime();
  const legByPair = new Map(legs.map((l) => [`${l.fromStopId}->${l.toStopId}`, l]));

  // 1. Check explicit stop arrival/departure windows first
  const hasAnyTimes = stops.some(
    (s) => s.arrivalAt !== null || s.departureAt !== null,
  );

  if (hasAnyTimes) {
    for (let i = 0; i < stops.length; i++) {
      const stop = stops[i];
      const arrMs = stop.arrivalAt ? new Date(stop.arrivalAt).getTime() : null;
      const depMs = getEffectiveDepartureMs(stop);
      const nextStop = i < stops.length - 1 ? stops[i + 1] : null;
      const nextArrMs = nextStop?.arrivalAt
        ? new Date(nextStop.arrivalAt).getTime()
        : null;

      if (
        i === 0 &&
        arrMs == null &&
        depMs != null &&
        nowMs <= depMs &&
        formatLocalDateInZone(now, trip.timezone) >= trip.startDate
      ) {
        const nextLeg = nextStop
          ? legByPair.get(`${stop.id}->${nextStop.id}`)
          : null;
        return {
          statusLabel: "At Stop",
          headline: `Currently at ${stop.name}`,
          subline: nextStop
            ? `Departing next to ${nextStop.name}${nextLeg ? ` via ${nextLeg.travelMode.toLowerCase()}` : ""}`
            : "Starting point",
          tone: "emerald",
        };
      }

      if (arrMs != null && depMs != null && nowMs >= arrMs && nowMs <= depMs) {
        const nextLeg = nextStop
          ? legByPair.get(`${stop.id}->${nextStop.id}`)
          : null;
        return {
          statusLabel: "At Stop",
          headline: `Currently at ${stop.name}`,
          subline: nextStop
            ? `Headed next to ${nextStop.name}${nextLeg ? ` via ${nextLeg.travelMode.toLowerCase()}` : ""}`
            : "Final stop on itinerary",
          tone: "emerald",
        };
      }

      if (
        i < stops.length - 1 &&
        arrMs != null &&
        depMs == null &&
        nowMs >= arrMs &&
        (nextArrMs != null
          ? nowMs < nextArrMs
          : formatLocalDateInZone(now, trip.timezone) <= trip.endDate)
      ) {
        const nextLeg = nextStop
          ? legByPair.get(`${stop.id}->${nextStop.id}`)
          : null;
        return {
          statusLabel: "At Stop",
          headline: `Currently at ${stop.name}`,
          subline: nextStop
            ? `Headed next to ${nextStop.name}${nextLeg ? ` via ${nextLeg.travelMode.toLowerCase()}` : ""}`
            : "On itinerary",
          tone: "emerald",
        };
      }

      if (
        i === stops.length - 1 &&
        arrMs != null &&
        depMs == null &&
        nowMs >= arrMs &&
        formatLocalDateInZone(now, trip.timezone) <= trip.endDate
      ) {
        return {
          statusLabel: "At Stop",
          headline: `Currently at ${stop.name}`,
          subline: "Final stop on itinerary",
          tone: "emerald",
        };
      }

      if (
        depMs != null &&
        nextStop &&
        nextArrMs != null &&
        nowMs > depMs &&
        nowMs < nextArrMs
      ) {
        const leg = legByPair.get(`${stop.id}->${nextStop.id}`);
        return {
          statusLabel: "In Transit",
          headline: `En route: ${stop.name} → ${nextStop.name}`,
          subline: leg
            ? `Travelling by ${leg.travelMode.toLowerCase()}`
            : "Between scheduled stops",
          tone: "cyan",
        };
      }
    }
  }

  // 2. Clean calendar-date fallback in trip.timezone
  const todayLocal = formatLocalDateInZone(now, trip.timezone);
  if (todayLocal < trip.startDate) {
    const daysUntil =
      1 - getTripDayNumber(`${todayLocal}T12:00:00Z`, trip.startDate, "UTC");
    return {
      statusLabel: "Upcoming",
      headline: `Starts in ${daysUntil} day${daysUntil === 1 ? "" : "s"} · ${stops[0].name}`,
      subline: `${stops.length} stops planned (${trip.startDate} to ${trip.endDate})`,
      tone: "indigo",
    };
  }

  if (todayLocal > trip.endDate) {
    return {
      statusLabel: "Schedule Ended",
      headline: `${stops[0].name} → ${stops[stops.length - 1].name}`,
      subline: `Scheduled dates ended on ${trip.endDate} — close trip when ready to settle.`,
      tone: "amber",
    };
  }

  const currentDay = getTripDayNumber(
    `${todayLocal}T12:00:00Z`,
    trip.startDate,
    "UTC",
  );
  const totalDays =
    getTripDayNumber(`${trip.endDate}T12:00:00Z`, trip.startDate, "UTC") || 1;

  return {
    statusLabel: `Day ${currentDay} of ${totalDays}`,
    headline: `Active Trip · ${stops.length} Stops`,
    subline: `${stops[0].name} → ${stops[stops.length - 1].name}`,
    tone: "cyan",
  };
}

function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(Math.max(0, a))));
}

/**
 * Matches user coordinates to the closest stop within 100 km.
 * Tie-breaks equidistant stops (e.g. outbound vs return Jaipur within 500 m)
 * using proximity of `referenceInstant` to stop timestamps or trip midpoint phase.
 */
export function findNearestStop(params: {
  lat: number;
  lng: number;
  stops: RouteStopDTO[];
  tripStartDate: string;
  tripEndDate: string;
  referenceInstant?: Date;
  maxDistanceKm?: number;
}): { stop: RouteStopDTO; distanceKm: number } | null {
  const {
    lat,
    lng,
    stops,
    tripStartDate,
    tripEndDate,
    referenceInstant = new Date(),
    maxDistanceKm = 100,
  } = params;

  const candidates = stops
    .filter((s) => s.lat != null && s.lng != null)
    .map((s) => ({
      stop: s,
      distanceKm: haversineKm(lat, lng, s.lat!, s.lng!),
    }))
    .filter((c) => c.distanceKm <= maxDistanceKm);

  if (candidates.length === 0) return null;

  const minDistance = Math.min(...candidates.map((c) => c.distanceKm));
  const nearBest = candidates.filter((c) => c.distanceKm - minDistance <= 0.5);

  if (nearBest.length === 1) {
    return nearBest[0];
  }

  // Tie-break equidistant duplicate stops (within 500m) by time/phase
  const refMs = referenceInstant.getTime();
  const startMs = new Date(`${tripStartDate}T00:00:00Z`).getTime();
  const endMs = new Date(`${tripEndDate}T23:59:59Z`).getTime();
  const midMs = (startMs + endMs) / 2;
  const preferPhase: LegPhase = refMs >= midMs ? "RETURN" : "OUTBOUND";

  nearBest.sort((a, b) => {
    const aTime = a.stop.arrivalAt
      ? Math.abs(new Date(a.stop.arrivalAt).getTime() - refMs)
      : Number.POSITIVE_INFINITY;
    const bTime = b.stop.arrivalAt
      ? Math.abs(new Date(b.stop.arrivalAt).getTime() - refMs)
      : Number.POSITIVE_INFINITY;
    if (aTime !== bTime && (Number.isFinite(aTime) || Number.isFinite(bTime))) {
      return aTime - bTime;
    }
    const aPhaseScore = a.stop.legPhase === preferPhase ? 0 : 1;
    const bPhaseScore = b.stop.legPhase === preferPhase ? 0 : 1;
    if (aPhaseScore !== bPhaseScore) return aPhaseScore - bPhaseScore;
    return a.distanceKm - b.distanceKm;
  });

  return nearBest[0];
}

export type GoogleMapsTravelMode =
  | "driving"
  | "two-wheeler"
  | "walking"
  | "transit";

export function formatGoogleMapsPlace(
  stop: Pick<RouteStopDTO, "name" | "lat" | "lng">,
): string {
  if (stop.lat != null && stop.lng != null) {
    return `${stop.lat},${stop.lng}`;
  }
  return stop.name.trim();
}

export function mapTravelModeToGoogleMaps(
  mode: TravelMode,
  options?: { allowTransit?: boolean },
): GoogleMapsTravelMode | undefined {
  switch (mode) {
    case "CAR":
    case "BUS":
      return "driving";
    case "BIKE":
      return "two-wheeler";
    case "WALK":
      return "walking";
    case "TRAIN":
      return options?.allowTransit ? "transit" : undefined;
    case "FLIGHT":
      return undefined;
  }
}

/**
 * Builds a Google Maps Directions URL for a single leg (`from -> to`).
 */
export function buildGoogleMapsLegUrl(params: {
  from: Pick<RouteStopDTO, "name" | "lat" | "lng">;
  to: Pick<RouteStopDTO, "name" | "lat" | "lng">;
  travelMode?: TravelMode;
}): string {
  const query = new URLSearchParams({
    api: "1",
    origin: formatGoogleMapsPlace(params.from),
    destination: formatGoogleMapsPlace(params.to),
  });
  if (params.travelMode) {
    const mapped = mapTravelModeToGoogleMaps(params.travelMode, {
      allowTransit: true,
    });
    if (mapped) {
      query.set("travelmode", mapped);
    }
  }
  return `https://www.google.com/maps/dir/?${query.toString()}`;
}

export interface GoogleMapsRouteLink {
  label: string;
  url: string;
  stopCount: number;
}

/**
 * Builds Google Maps multi-stop route URL(s) for the selected phase.
 * Respects Google Maps' 9-intermediate-waypoint cap (11 stops per link) by
 * splitting longer routes into overlapping segments, and omits `transit`
 * on multi-stop links because Google Maps ignores waypoints in transit mode.
 */
export function buildGoogleMapsRouteUrls(params: {
  stops: Array<
    Pick<RouteStopDTO, "id" | "name" | "lat" | "lng" | "legPhase" | "stopRole">
  >;
  legs: Array<Pick<RouteLegDTO, "fromStopId" | "toStopId" | "legPhase" | "travelMode">>;
  phaseFilter?: "ALL" | LegPhase;
}): GoogleMapsRouteLink[] {
  const { stops, legs, phaseFilter = "ALL" } = params;

  const filteredStops = stops.filter((s) => {
    if (phaseFilter === "ALL") return true;
    if (phaseFilter === "RETURN" && s.stopRole === "DESTINATION") return true;
    return s.legPhase === phaseFilter;
  });

  if (filteredStops.length < 2) return [];

  const legByPair = new Map(
    legs.map((l) => [`${l.fromStopId}->${l.toStopId}`, l]),
  );

  if (filteredStops.length === 2) {
    const leg = legByPair.get(`${filteredStops[0].id}->${filteredStops[1].id}`);
    const label =
      phaseFilter === "OUTBOUND"
        ? "Open Outbound in Google Maps"
        : phaseFilter === "RETURN"
          ? "Open Return in Google Maps"
          : "Open in Google Maps";
    return [
      {
        label,
        url: buildGoogleMapsLegUrl({
          from: filteredStops[0],
          to: filteredStops[1],
          travelMode: leg?.travelMode,
        }),
        stopCount: 2,
      },
    ];
  }

  const MAX_STOPS_PER_URL = 11; // Origin + 9 waypoints + Destination
  const chunks: Array<{
    segmentStops: typeof filteredStops;
    startNumber: number;
    endNumber: number;
  }> = [];

  for (let i = 0; i < filteredStops.length - 1; i += MAX_STOPS_PER_URL - 1) {
    const segmentStops = filteredStops.slice(i, i + MAX_STOPS_PER_URL);
    if (segmentStops.length < 2) break;
    chunks.push({
      segmentStops,
      startNumber: i + 1,
      endNumber: i + segmentStops.length,
    });
    if (i + MAX_STOPS_PER_URL >= filteredStops.length) break;
  }

  return chunks.map((chunk, chunkIdx) => {
    const { segmentStops, startNumber, endNumber } = chunk;
    const origin = segmentStops[0];
    const destination = segmentStops[segmentStops.length - 1];
    const waypoints = segmentStops.slice(1, -1);

    const segmentModes: TravelMode[] = [];
    for (let i = 0; i < segmentStops.length - 1; i++) {
      const leg = legByPair.get(`${segmentStops[i].id}->${segmentStops[i + 1].id}`);
      if (leg) segmentModes.push(leg.travelMode);
    }

    const mappedModes = segmentModes
      .map((m) => mapTravelModeToGoogleMaps(m, { allowTransit: false }))
      .filter((m): m is Exclude<GoogleMapsTravelMode, "transit"> => Boolean(m));

    let chosenMode: Exclude<GoogleMapsTravelMode, "transit"> = "driving";
    if (mappedModes.length > 0 && mappedModes.every((m) => m === "walking")) {
      chosenMode = "walking";
    } else if (
      mappedModes.length > 0 &&
      mappedModes.every((m) => m === "two-wheeler")
    ) {
      chosenMode = "two-wheeler";
    }

    const query = new URLSearchParams({
      api: "1",
      origin: formatGoogleMapsPlace(origin),
      destination: formatGoogleMapsPlace(destination),
      travelmode: chosenMode,
    });
    if (waypoints.length > 0) {
      query.set(
        "waypoints",
        waypoints.map((w) => formatGoogleMapsPlace(w)).join("|"),
      );
    }

    const baseLabel =
      phaseFilter === "OUTBOUND"
        ? "Open Outbound in Google Maps"
        : phaseFilter === "RETURN"
          ? "Open Return in Google Maps"
          : "Open in Google Maps";
    const label =
      chunks.length === 1
        ? baseLabel
        : `${baseLabel} (Part ${chunkIdx + 1}: Stops ${startNumber}-${endNumber})`;

    return {
      label,
      url: `https://www.google.com/maps/dir/?${query.toString()}`,
      stopCount: segmentStops.length,
    };
  });
}
