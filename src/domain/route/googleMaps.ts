import type {
  LegPhase,
  RouteLegDTO,
  RouteStopDTO,
  TravelMode,
} from "@/contracts/types";

export type GoogleMapsTravelMode =
  | "driving"
  | "two-wheeler"
  | "walking"
  | "transit";

export interface GoogleMapsRouteLink {
  label: string;
  url: string;
  stopCount: number;
}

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

function getRoutePhaseLabel(phaseFilter: "ALL" | LegPhase): string {
  if (phaseFilter === "OUTBOUND") return "Open Outbound in Google Maps";
  if (phaseFilter === "RETURN") return "Open Return in Google Maps";
  return "Open in Google Maps";
}

function pickSegmentTravelMode(
  modes: TravelMode[],
): Exclude<GoogleMapsTravelMode, "transit"> {
  const mappedModes = modes
    .map((m) => mapTravelModeToGoogleMaps(m, { allowTransit: false }))
    .filter((m): m is Exclude<GoogleMapsTravelMode, "transit"> => Boolean(m));

  if (mappedModes.length > 0 && mappedModes.every((m) => m === "walking")) {
    return "walking";
  }
  if (mappedModes.length > 0 && mappedModes.every((m) => m === "two-wheeler")) {
    return "two-wheeler";
  }
  return "driving";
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
  const baseLabel = getRoutePhaseLabel(phaseFilter);

  if (filteredStops.length === 2) {
    const leg = legByPair.get(`${filteredStops[0].id}->${filteredStops[1].id}`);
    return [
      {
        label: baseLabel,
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

    const query = new URLSearchParams({
      api: "1",
      origin: formatGoogleMapsPlace(origin),
      destination: formatGoogleMapsPlace(destination),
      travelmode: pickSegmentTravelMode(segmentModes),
    });
    if (waypoints.length > 0) {
      query.set(
        "waypoints",
        waypoints.map((w) => formatGoogleMapsPlace(w)).join("|"),
      );
    }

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
