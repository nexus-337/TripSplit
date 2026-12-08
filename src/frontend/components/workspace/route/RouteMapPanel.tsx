"use client";

import dynamic from "next/dynamic";
import {
  TRAVEL_MODES,
  type LegPhase,
  type RouteLegDTO,
  type RouteStopDTO,
  type SupportedCurrency,
} from "@/contracts/types";
import { TRAVEL_MODE_META } from "../../TravelModeBadge";
import { Card } from "../../ui/Primitives";

const RouteMap = dynamic(() => import("../RouteMap"), {
  ssr: false,
  loading: () => (
    <div className="h-64 sm:h-80 w-full rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] animate-pulse flex items-center justify-center text-xs text-[var(--text-muted)]">
      Loading interactive route map...
    </div>
  ),
});

export function RouteMapPanel({
  tripType,
  stops,
  legs,
  baseCurrency,
  phaseFilter,
  unmappedStopCount,
  onChangePhaseFilter,
}: {
  tripType: "ONE_WAY" | "ROUND_TRIP";
  stops: RouteStopDTO[];
  legs: RouteLegDTO[];
  baseCurrency: SupportedCurrency;
  phaseFilter: "ALL" | LegPhase;
  unmappedStopCount: number;
  onChangePhaseFilter: (phase: "ALL" | LegPhase) => void;
}) {
  return (
    <Card className="p-3">
      {tripType === "ROUND_TRIP" && (
        <div className="mb-2.5 flex items-center justify-between gap-2 px-1">
          <div className="flex gap-1.5">
            {(["ALL", "OUTBOUND", "RETURN"] as const).map((phase) => (
              <button
                key={phase}
                type="button"
                onClick={() => onChangePhaseFilter(phase)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                  phaseFilter === phase
                    ? "bg-cyan-500 text-slate-950 font-semibold"
                    : "bg-[var(--bg-elevated)] text-[var(--text-muted)]"
                }`}
              >
                {phase === "ALL"
                  ? "All Legs"
                  : phase === "OUTBOUND"
                    ? "Outbound"
                    : "Return"}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-[var(--text-muted)]">
            Dashed segments indicate return or flight/walk legs
          </span>
        </div>
      )}

      <RouteMap
        stops={stops}
        legs={legs}
        baseCurrency={baseCurrency}
        phaseFilter={phaseFilter}
      />

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-[var(--text-muted)]">
        <div className="flex flex-wrap items-center gap-3">
          {TRAVEL_MODES.map((m) => (
            <span key={m} className="inline-flex items-center gap-1">
              <span
                className="inline-block h-2 w-4 rounded-full"
                style={{ backgroundColor: TRAVEL_MODE_META[m].color }}
              />
              {TRAVEL_MODE_META[m].label}
            </span>
          ))}
        </div>
        {unmappedStopCount > 0 && (
          <span className="text-amber-600 dark:text-amber-400">
            {unmappedStopCount} stop(s) pending coordinates (edit stop to pick pin)
          </span>
        )}
      </div>
    </Card>
  );
}
