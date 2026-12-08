"use client";

import { ExternalLink, Map as MapIcon, Plus, Repeat } from "lucide-react";
import type { GoogleMapsRouteLink } from "@/domain/route";
import { Button } from "../../ui/Primitives";

export function RouteHeaderActions({
  tripType,
  stopCount,
  canAddEditRoute,
  canDeleteStop,
  showMap,
  tripTypeBusy,
  outboundIntermediateCount,
  returnIntermediateCount,
  googleMapsRouteLinks,
  onToggleMap,
  onEnableRoundTrip,
  onMirrorOutbound,
  onConfirmMirror,
  onConvertToOneWay,
  onAddStop,
}: {
  tripType: "ONE_WAY" | "ROUND_TRIP";
  stopCount: number;
  canAddEditRoute: boolean;
  canDeleteStop: boolean;
  showMap: boolean;
  tripTypeBusy: boolean;
  outboundIntermediateCount: number;
  returnIntermediateCount: number;
  googleMapsRouteLinks: GoogleMapsRouteLink[];
  onToggleMap: () => void;
  onEnableRoundTrip: () => void;
  onMirrorOutbound: () => void;
  onConfirmMirror: () => void;
  onConvertToOneWay: () => void;
  onAddStop: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="text-base font-semibold">
          {tripType === "ROUND_TRIP"
            ? "Round-Trip Route & Travel Modes"
            : "Multi-Stop Route & Travel Modes"}
        </h2>
        <p className="text-xs text-[var(--text-muted)]">
          {stopCount} stops ·{" "}
          {canAddEditRoute
            ? "Insert stops, set parallel leg modes, or adjust schedule."
            : "View shared route & AI stop companion."}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {googleMapsRouteLinks.map((gLink) => (
          <a
            key={gLink.label}
            href={gLink.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 text-xs font-medium text-[var(--text-primary)] hover:opacity-90"
          >
            <ExternalLink className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" />
            {gLink.label}
          </a>
        ))}

        <Button size="sm" variant="secondary" onClick={onToggleMap}>
          <MapIcon className="h-3.5 w-3.5 text-cyan-500 dark:text-cyan-400" />
          {showMap ? "Hide Map" : "Show Map"}
        </Button>

        {canAddEditRoute && tripType === "ONE_WAY" && (
          <Button
            size="sm"
            variant="secondary"
            disabled={tripTypeBusy}
            onClick={onEnableRoundTrip}
          >
            <Repeat className="h-3.5 w-3.5 text-indigo-500 dark:text-indigo-400" />
            Add Return Trip
          </Button>
        )}

        {canAddEditRoute && tripType === "ROUND_TRIP" && (
          <>
            {outboundIntermediateCount > 0 && (
              <Button
                size="sm"
                variant="secondary"
                disabled={tripTypeBusy}
                onClick={() => {
                  if (returnIntermediateCount > 0) {
                    onConfirmMirror();
                  } else {
                    onMirrorOutbound();
                  }
                }}
              >
                <Repeat className="h-3.5 w-3.5 text-amber-500 dark:text-amber-400" />
                Mirror Outbound
              </Button>
            )}
            {canDeleteStop && (
              <Button
                size="sm"
                variant="ghost"
                disabled={tripTypeBusy}
                onClick={onConvertToOneWay}
              >
                Switch to One-Way
              </Button>
            )}
          </>
        )}

        {canAddEditRoute && (
          <Button size="sm" onClick={onAddStop}>
            <Plus className="h-3.5 w-3.5" />
            Add Stop
          </Button>
        )}
      </div>
    </div>
  );
}
