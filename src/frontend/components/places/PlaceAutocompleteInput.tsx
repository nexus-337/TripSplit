"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Check, MapPin } from "lucide-react";
import type { PlaceSuggestionDTO } from "@/contracts/types";
import { apiClient } from "@/frontend/lib/api-client";
import { Input } from "../ui/Primitives";

const MapPinPicker = dynamic(() => import("./MapPinPicker"), {
  ssr: false,
  loading: () => (
    <div className="h-44 w-full rounded-xl bg-[var(--bg-elevated)] animate-pulse flex items-center justify-center text-xs text-[var(--text-muted)]">
      Loading map pin picker...
    </div>
  ),
});

export function PlaceAutocompleteInput({
  value,
  lat,
  lng,
  placeholder,
  required,
  onChangeText,
  onSelectPlace,
  onPickCoords,
  allowMapPin = true,
}: {
  value: string;
  lat: number | null;
  lng: number | null;
  placeholder?: string;
  required?: boolean;
  onChangeText: (text: string) => void;
  onSelectPlace: (place: PlaceSuggestionDTO) => void;
  onPickCoords?: (coords: { lat: number; lng: number }) => void;
  allowMapPin?: boolean;
}) {
  const [suggestions, setSuggestions] = useState<PlaceSuggestionDTO[]>([]);
  const [openDropdown, setOpenDropdown] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showMapPicker, setShowMapPicker] = useState(false);
  const skipNextFetchRef = useRef(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpenDropdown(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, []);

  useEffect(() => {
    if (skipNextFetchRef.current) {
      skipNextFetchRef.current = false;
      return;
    }

    const q = value.trim().toLowerCase();
    if (q.length < 2) {
      setSuggestions([]);
      setOpenDropdown(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const results = await apiClient.suggestPlaces(q, controller.signal);
        setSuggestions(results);
        setOpenDropdown(results.length > 0);
      } catch {
        // Ignore aborted/transient network calls
      } finally {
        setLoading(false);
      }
    }, 300);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [value]);

  return (
    <div ref={containerRef} className="space-y-2 relative">
      <div className="flex items-center gap-1.5">
        <div className="relative flex-1">
          <Input
            required={required}
            placeholder={placeholder}
            value={value}
            onChange={(e) => onChangeText(e.target.value)}
            onFocus={() => {
              if (suggestions.length > 0) setOpenDropdown(true);
            }}
          />
          {lat != null && lng != null && (
            <span
              title={`Pinned at ${lat.toFixed(3)}, ${lng.toFixed(3)}`}
              className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-emerald-400"
            >
              <Check className="h-3.5 w-3.5" />
            </span>
          )}
        </div>
        {allowMapPin && onPickCoords && (
          <button
            type="button"
            onClick={() => setShowMapPicker((v) => !v)}
            title="Pick exact spot on map"
            className={`inline-flex h-10 shrink-0 items-center gap-1 rounded-xl border px-2.5 text-xs font-medium cursor-pointer ${
              showMapPicker
                ? "border-cyan-400 bg-cyan-500/15 text-cyan-300"
                : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <MapPin className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Pin</span>
          </button>
        )}
      </div>

      {openDropdown && (
        <div className="absolute left-0 right-0 top-11 z-40 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden">
          {loading && (
            <div className="px-3 py-1.5 text-[11px] text-[var(--text-muted)]">
              Searching places...
            </div>
          )}
          {suggestions.map((s) => (
            <button
              key={`${s.displayName}-${s.lat}-${s.lng}`}
              type="button"
              onClick={() => {
                if (s.shortName !== value) {
                  skipNextFetchRef.current = true;
                }
                setOpenDropdown(false);
                onSelectPlace(s);
              }}
              className="flex w-full items-start gap-2 px-3 py-2 text-left text-xs hover:bg-[var(--bg-elevated)] cursor-pointer border-b last:border-b-0 border-[var(--border-subtle)]"
            >
              <MapPin className="h-3.5 w-3.5 mt-0.5 shrink-0 text-cyan-400" />
              <div className="min-w-0">
                <div className="font-medium text-[var(--text-primary)] truncate">
                  {s.shortName}
                </div>
                {s.subtitle && (
                  <div className="text-[11px] text-[var(--text-muted)] truncate">
                    {s.subtitle}
                  </div>
                )}
              </div>
            </button>
          ))}
        </div>
      )}

      {showMapPicker && onPickCoords && (
        <MapPinPicker lat={lat} lng={lng} onPick={onPickCoords} />
      )}
    </div>
  );
}
