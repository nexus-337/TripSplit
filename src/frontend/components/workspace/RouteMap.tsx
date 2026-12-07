"use client";

import { useEffect, useRef } from "react";
import L from "leaflet";
import type {
  LegPhase,
  RouteLegDTO,
  RouteStopDTO,
  SupportedCurrency,
  TravelMode,
} from "@/contracts/types";
import { formatCurrency } from "@/domain/currency";
import { TRAVEL_MODE_META } from "../TravelModeBadge";

export default function RouteMap({
  stops,
  legs,
  baseCurrency,
  phaseFilter = "ALL",
}: {
  stops: RouteStopDTO[];
  legs: RouteLegDTO[];
  baseCurrency: SupportedCurrency;
  phaseFilter?: "ALL" | LegPhase;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const overlayLayerRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [26.5, 75.5],
      zoom: 6,
      zoomControl: true,
      scrollWheelZoom: false,
    });
    mapRef.current = map;

    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 18,
    }).addTo(map);

    overlayLayerRef.current = L.layerGroup().addTo(map);

    return () => {
      map.remove();
      mapRef.current = null;
      overlayLayerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const overlay = overlayLayerRef.current;
    if (!map || !overlay) return;

    overlay.clearLayers();

    const stopMap = new Map(stops.map((s) => [s.id, s]));
    const plottedCoords: Array<[number, number]> = [];

    const visibleLegs = legs.filter(
      (l) => phaseFilter === "ALL" || l.legPhase === phaseFilter,
    );

    // Include DESTINATION turnaround pin when viewing RETURN phase
    const visibleStops = stops.filter((s) => {
      if (phaseFilter === "ALL") return true;
      if (phaseFilter === "RETURN" && s.stopRole === "DESTINATION") return true;
      return s.legPhase === phaseFilter;
    });

    for (const leg of visibleLegs) {
      const from = stopMap.get(leg.fromStopId);
      const to = stopMap.get(leg.toStopId);
      if (
        from?.lat == null ||
        from?.lng == null ||
        to?.lat == null ||
        to?.lng == null
      ) {
        continue;
      }

      const modeMeta = TRAVEL_MODE_META[leg.travelMode as TravelMode];
      const isReturn = leg.legPhase === "RETURN";

      const polyline = L.polyline(
        [
          [from.lat, from.lng],
          [to.lat, to.lng],
        ],
        {
          color: modeMeta.color,
          weight: isReturn ? 3 : 3.5,
          opacity: isReturn ? 0.8 : 0.92,
          dashArray: isReturn
            ? modeMeta.strokeDasharray ?? "8, 6"
            : modeMeta.strokeDasharray,
        },
      );
      const variantLabel =
        leg.variants.length > 0
          ? ` · +${leg.variants.length} parallel option(s)`
          : "";
      polyline.bindTooltip(
        `${isReturn ? "[Return] " : ""}${from.name} → ${to.name} (${modeMeta.label})${variantLabel}`,
        { sticky: true },
      );
      polyline.addTo(overlay);
    }

    visibleStops.forEach((stop) => {
      if (stop.lat == null || stop.lng == null) return;
      const point: [number, number] = [stop.lat, stop.lng];
      plottedCoords.push(point);

      const bg =
        stop.stopRole === "ORIGIN"
          ? "#10b981"
          : stop.stopRole === "DESTINATION"
            ? "#f43f5e"
            : stop.stopRole === "RETURN_HOME"
              ? "#a855f7"
              : stop.legPhase === "RETURN"
                ? "#f59e0b"
                : "#22d3ee";

      const icon = L.divIcon({
        className: "tripsplit-pin",
        html: `<div style="display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:9999px;background:${bg};color:#070b12;font-weight:700;font-size:12px;border:2px solid #0f1623;box-shadow:0 4px 12px rgba(0,0,0,0.4);">${stop.orderIndex + 1}</div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });

      const marker = L.marker(point, { icon });
      const spendStr =
        stop.stopSpendMinor > 0
          ? `<br/><span style="color:#10b981;font-weight:600;">Spend: ${formatCurrency(stop.stopSpendMinor, baseCurrency)}</span>`
          : "";
      const notesStr = stop.notes
        ? `<br/><span style="font-size:11px;opacity:0.8;">${stop.notes}</span>`
        : "";
      marker.bindPopup(
        `<div style="min-width:140px;font-family:sans-serif;">
          <strong>${stop.orderIndex + 1}. ${stop.name}</strong>
          <div style="font-size:11px;opacity:0.75;">${stop.stopRole} (${stop.legPhase})</div>
          ${spendStr}
          ${notesStr}
        </div>`,
      );
      marker.addTo(overlay);
    });

    if (plottedCoords.length === 1) {
      map.setView(plottedCoords[0], 9);
    } else if (plottedCoords.length >= 2) {
      map.fitBounds(L.latLngBounds(plottedCoords), { padding: [38, 38] });
    }
  }, [stops, legs, baseCurrency, phaseFilter]);

  return (
    <div
      ref={containerRef}
      className="h-64 sm:h-80 w-full rounded-2xl overflow-hidden border border-[var(--border-subtle)]"
    />
  );
}
