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

    const timer = setTimeout(() => map.invalidateSize(), 120);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && containerRef.current) {
      ro = new ResizeObserver(() => map.invalidateSize());
      ro.observe(containerRef.current);
    }

    return () => {
      clearTimeout(timer);
      ro?.disconnect();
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
      const tooltipEl = document.createElement("span");
      tooltipEl.textContent = `${isReturn ? "[Return] " : ""}${from.name} → ${to.name} (${modeMeta.label})${variantLabel}`;
      polyline.bindTooltip(tooltipEl, { sticky: true });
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
      const popupRoot = document.createElement("div");
      popupRoot.style.minWidth = "140px";
      popupRoot.style.fontFamily = "sans-serif";

      const titleEl = document.createElement("strong");
      titleEl.textContent = `${stop.orderIndex + 1}. ${stop.name}`;
      popupRoot.appendChild(titleEl);

      const metaEl = document.createElement("div");
      metaEl.style.fontSize = "11px";
      metaEl.style.opacity = "0.75";
      metaEl.textContent = `${stop.stopRole} (${stop.legPhase})`;
      popupRoot.appendChild(metaEl);

      if (stop.stopSpendMinor > 0) {
        const spendWrap = document.createElement("div");
        spendWrap.style.marginTop = "4px";
        const spendEl = document.createElement("span");
        spendEl.style.color = "#10b981";
        spendEl.style.fontWeight = "600";
        spendEl.textContent = `Spend: ${formatCurrency(stop.stopSpendMinor, baseCurrency)}`;
        spendWrap.appendChild(spendEl);
        popupRoot.appendChild(spendWrap);
      }

      if (stop.notes) {
        const notesWrap = document.createElement("div");
        notesWrap.style.marginTop = "4px";
        const notesEl = document.createElement("span");
        notesEl.style.fontSize = "11px";
        notesEl.style.opacity = "0.8";
        notesEl.textContent = stop.notes;
        notesWrap.appendChild(notesEl);
        popupRoot.appendChild(notesWrap);
      }

      marker.bindPopup(popupRoot);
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
