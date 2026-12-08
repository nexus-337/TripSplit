import type { LegPhase, RouteStopDTO } from "@/contracts/types";

export function haversineKm(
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
 * Matches user coordinates to the closest stop within `maxDistanceKm` (default 100 km).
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
