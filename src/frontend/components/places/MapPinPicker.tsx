"use client";

import { useEffect, useRef } from "react";
import L from "leaflet";

export default function MapPinPicker({
  lat,
  lng,
  onPick,
}: {
  lat: number | null;
  lng: number | null;
  onPick: (coords: { lat: number; lng: number }) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;
  const initialCoordsRef = useRef({ lat, lng });

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const initial = initialCoordsRef.current;
    const hasInitial = initial.lat != null && initial.lng != null;
    const initialCenter: [number, number] = hasInitial
      ? [initial.lat!, initial.lng!]
      : [26.5, 75.5];

    const map = L.map(el, {
      center: initialCenter,
      zoom: hasInitial ? 10 : 5,
      zoomControl: true,
    });
    mapRef.current = map;

    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap",
      maxZoom: 18,
    }).addTo(map);

    map.on("click", (evt: L.LeafletMouseEvent) => {
      onPickRef.current({
        lat: Number(evt.latlng.lat.toFixed(6)),
        lng: Number(evt.latlng.lng.toFixed(6)),
      });
    });

    // Prevent grey tiles when mounted inside an expanding modal
    const timer = setTimeout(() => map.invalidateSize(), 150);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => map.invalidateSize());
      ro.observe(el);
    }

    return () => {
      clearTimeout(timer);
      ro?.disconnect();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (markerRef.current) {
      markerRef.current.remove();
      markerRef.current = null;
    }

    if (lat != null && lng != null) {
      const icon = L.divIcon({
        className: "tripsplit-picker-pin",
        html: `<div style="width:18px;height:18px;border-radius:9999px;background:#22d3ee;border:3px solid #070b12;box-shadow:0 2px 8px rgba(0,0,0,0.5);"></div>`,
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      });
      markerRef.current = L.marker([lat, lng], { icon }).addTo(map);
      map.setView([lat, lng], Math.max(map.getZoom(), 9));
    }
  }, [lat, lng]);

  return (
    <div className="space-y-1.5">
      <div
        ref={containerRef}
        className="h-44 w-full rounded-xl overflow-hidden border border-[var(--border-subtle)]"
      />
      <p className="text-[11px] text-[var(--text-muted)]">
        Click anywhere on the map to set the exact pin
        {lat != null && lng != null ? ` (${lat.toFixed(4)}, ${lng.toFixed(4)})` : ""}.
      </p>
    </div>
  );
}
