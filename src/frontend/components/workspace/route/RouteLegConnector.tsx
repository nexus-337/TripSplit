"use client";

import { Edit3, ExternalLink, Plus, Split, Trash2 } from "lucide-react";
import {
  TRAVEL_MODES,
  type LegPhase,
  type RouteLegDTO,
  type RouteLegVariantDTO,
  type RouteStopDTO,
  type TravelMode,
} from "@/contracts/types";
import { buildGoogleMapsLegUrl } from "@/domain/route";
import { formatDuration } from "@/frontend/lib/format";
import { TRAVEL_MODE_META, TravelModeIcon } from "../../TravelModeBadge";
import { Badge } from "../../ui/Primitives";

export function RouteLegConnector({
  fromStop,
  toStop,
  leg,
  canAddEditRoute,
  busy,
  memberNameById,
  onChangeMode,
  onOpenVariantModal,
  onDeleteVariant,
  onOpenInsertModal,
}: {
  fromStop: RouteStopDTO;
  toStop: RouteStopDTO;
  leg: RouteLegDTO;
  canAddEditRoute: boolean;
  busy?: boolean;
  memberNameById: Map<string, string>;
  onChangeMode: (leg: RouteLegDTO, mode: TravelMode) => void;
  onOpenVariantModal: (leg: RouteLegDTO, variant?: RouteLegVariantDTO) => void;
  onDeleteVariant: (legId: string, variantId: string) => void;
  onOpenInsertModal: (afterStopId: string, legPhase: LegPhase) => void;
}) {
  return (
    <div className="ml-4 sm:ml-6 space-y-2 border-l-2 border-dashed border-[var(--border-strong)] pl-4 py-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium"
            style={{ color: TRAVEL_MODE_META[leg.travelMode].color }}
          >
            <TravelModeIcon mode={leg.travelMode} className="h-3.5 w-3.5" />
            {fromStop.name} → {toStop.name}
          </span>

          {canAddEditRoute ? (
            <select
              aria-label={`Travel mode from ${fromStop.name} to ${toStop.name}`}
              value={leg.travelMode}
              disabled={busy}
              onChange={(e) => onChangeMode(leg, e.target.value as TravelMode)}
              className="h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs text-[var(--text-primary)] disabled:opacity-50 cursor-pointer"
            >
              {TRAVEL_MODES.map((m) => (
                <option key={m} value={m}>
                  {TRAVEL_MODE_META[m].label}
                </option>
              ))}
            </select>
          ) : (
            <Badge tone="neutral">
              {TRAVEL_MODE_META[leg.travelMode].label}
            </Badge>
          )}

          {canAddEditRoute && (
            <button
              type="button"
              onClick={() => onOpenVariantModal(leg)}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <Split className="h-3 w-3 text-indigo-500 dark:text-indigo-400" />
              + Parallel Mode
            </button>
          )}

          {leg.estimatedMinutes && (
            <span className="text-[11px] text-[var(--text-muted)]">
              ~{formatDuration(leg.estimatedMinutes)}
            </span>
          )}

          <a
            href={buildGoogleMapsLegUrl({
              from: fromStop,
              to: toStop,
              travelMode: leg.travelMode,
            })}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10"
          >
            <ExternalLink className="h-3 w-3" />
            Open in Google Maps
          </a>
        </div>

        {canAddEditRoute && (
          <button
            type="button"
            onClick={() => onOpenInsertModal(fromStop.id, leg.legPhase)}
            className="inline-flex items-center gap-1 rounded-lg border border-dashed border-cyan-500/40 bg-cyan-500/8 px-2.5 py-1 text-[11px] font-medium text-cyan-600 dark:text-cyan-400 hover:bg-cyan-500/15 cursor-pointer"
          >
            <Plus className="h-3 w-3" />
            Insert stop between {fromStop.name} &amp; {toStop.name}
          </button>
        )}
      </div>

      {leg.variants.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {leg.variants.map((v) => {
            const who = v.memberIds
              .map((id) => memberNameById.get(id) ?? "Member")
              .join(", ");
            return (
              <div
                key={v.id}
                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1 text-[11px] text-indigo-700 dark:text-indigo-200"
              >
                <TravelModeIcon
                  mode={v.travelMode}
                  className="h-3 w-3 text-indigo-600 dark:text-indigo-300"
                />
                <span>
                  <strong>{v.label}:</strong> {who}
                </span>
                <a
                  href={buildGoogleMapsLegUrl({
                    from: fromStop,
                    to: toStop,
                    travelMode: v.travelMode,
                  })}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={`Open ${v.label} route in Google Maps`}
                  className="ml-0.5 text-emerald-600 dark:text-emerald-400 hover:text-emerald-500 dark:hover:text-emerald-300"
                >
                  <ExternalLink className="h-3 w-3" />
                </a>
                {canAddEditRoute && (
                  <>
                    <button
                      type="button"
                      onClick={() => onOpenVariantModal(leg, v)}
                      className="ml-1 text-indigo-600 dark:text-indigo-300 hover:text-[var(--text-primary)] cursor-pointer"
                      title="Edit parallel travel option"
                    >
                      <Edit3 className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onDeleteVariant(leg.id, v.id)}
                      className="text-rose-500 dark:text-rose-400 hover:text-rose-600 dark:hover:text-rose-300 disabled:opacity-40 cursor-pointer"
                      title="Remove parallel travel option"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
