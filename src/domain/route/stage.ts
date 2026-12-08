import type {
  RouteLegDTO,
  RouteStopDTO,
  TripSummaryDTO,
} from "@/contracts/types";
import { formatLocalDateInZone, getTripDayNumber } from "@/domain/timezone";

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

function buildAtStopBanner(
  stop: RouteStopDTO,
  nextStop: RouteStopDTO | null,
  nextLeg: RouteLegDTO | null,
  sublineFallback: string,
): TripStageBanner {
  const viaSuffix = nextLeg ? ` via ${nextLeg.travelMode.toLowerCase()}` : "";
  return {
    statusLabel: "At Stop",
    headline: `Currently at ${stop.name}`,
    subline: nextStop ? `Headed next to ${nextStop.name}${viaSuffix}` : sublineFallback,
    tone: "emerald",
  };
}

function findEarliestFollowingArrivalMs(
  stops: RouteStopDTO[],
  afterIndex: number,
): number | null {
  let earliest: number | null = null;
  for (let j = afterIndex + 1; j < stops.length; j++) {
    const arr = stops[j].arrivalAt;
    if (!arr) continue;
    const ms = new Date(arr).getTime();
    if (!Number.isNaN(ms) && (earliest === null || ms < earliest)) {
      earliest = ms;
    }
  }
  return earliest;
}

function findScheduledStage(params: {
  trip: Pick<TripSummaryDTO, "startDate" | "endDate" | "timezone">;
  stops: RouteStopDTO[];
  legByPair: Map<string, RouteLegDTO>;
  now: Date;
}): TripStageBanner | null {
  const { trip, stops, legByPair, now } = params;
  const nowMs = now.getTime();
  const todayLocal = formatLocalDateInZone(now, trip.timezone);

  for (let i = 0; i < stops.length; i++) {
    const stop = stops[i];
    const arrMs = stop.arrivalAt ? new Date(stop.arrivalAt).getTime() : null;
    const depMs = getEffectiveDepartureMs(stop);
    const nextStop = i < stops.length - 1 ? stops[i + 1] : null;
    const nextArrMs = nextStop?.arrivalAt
      ? new Date(nextStop.arrivalAt).getTime()
      : null;
    const followingArrMs = findEarliestFollowingArrivalMs(stops, i);
    const nextLeg = nextStop ? (legByPair.get(`${stop.id}->${nextStop.id}`) ?? null) : null;

    if (
      i === 0 &&
      arrMs == null &&
      depMs != null &&
      nowMs <= depMs &&
      todayLocal >= trip.startDate
    ) {
      const viaSuffix = nextLeg ? ` via ${nextLeg.travelMode.toLowerCase()}` : "";
      return {
        statusLabel: "At Stop",
        headline: `Currently at ${stop.name}`,
        subline: nextStop
          ? `Departing next to ${nextStop.name}${viaSuffix}`
          : "Starting point",
        tone: "emerald",
      };
    }

    if (arrMs != null && depMs != null && nowMs >= arrMs && nowMs <= depMs) {
      return buildAtStopBanner(stop, nextStop, nextLeg, "Final stop on itinerary");
    }

    if (
      i < stops.length - 1 &&
      arrMs != null &&
      depMs == null &&
      nowMs >= arrMs &&
      (followingArrMs != null ? nowMs < followingArrMs : todayLocal <= trip.endDate)
    ) {
      return buildAtStopBanner(stop, nextStop, nextLeg, "On itinerary");
    }

    if (
      i === stops.length - 1 &&
      arrMs != null &&
      depMs == null &&
      nowMs >= arrMs &&
      todayLocal <= trip.endDate
    ) {
      return buildAtStopBanner(stop, null, null, "Final stop on itinerary");
    }

    if (
      depMs != null &&
      nextStop &&
      nextArrMs != null &&
      nowMs > depMs &&
      nowMs < nextArrMs
    ) {
      return {
        statusLabel: "In Transit",
        headline: `En route: ${stop.name} → ${nextStop.name}`,
        subline: nextLeg
          ? `Travelling by ${nextLeg.travelMode.toLowerCase()}`
          : "Between scheduled stops",
        tone: "cyan",
      };
    }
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

  const hasAnyTimes = stops.some(
    (s) => s.arrivalAt !== null || s.departureAt !== null,
  );
  if (hasAnyTimes) {
    const legByPair = new Map(legs.map((l) => [`${l.fromStopId}->${l.toStopId}`, l]));
    const scheduled = findScheduledStage({ trip, stops, legByPair, now });
    if (scheduled) return scheduled;
  }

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
