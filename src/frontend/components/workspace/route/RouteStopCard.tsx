"use client";

import {
  ArrowDown,
  ArrowUp,
  Clock,
  Edit3,
  Loader2,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { RouteStopDTO, SupportedCurrency } from "@/contracts/types";
import { formatCurrency } from "@/domain/currency";
import { formatDuration, formatShortDateTime } from "@/frontend/lib/format";
import { Badge, Button, Card } from "../../ui/Primitives";

function stopIndexColor(stop: RouteStopDTO): string {
  if (stop.stopRole === "ORIGIN") return "bg-emerald-400";
  if (stop.stopRole === "DESTINATION") return "bg-rose-400";
  if (stop.stopRole === "RETURN_HOME") return "bg-purple-400";
  if (stop.legPhase === "RETURN") return "bg-amber-400";
  return "bg-cyan-400";
}

function stopRoleTone(
  stop: RouteStopDTO,
): "emerald" | "rose" | "amber" | "cyan" {
  if (stop.stopRole === "ORIGIN") return "emerald";
  if (stop.stopRole === "DESTINATION") return "rose";
  if (stop.legPhase === "RETURN") return "amber";
  return "cyan";
}

export function RouteStopCard({
  stop,
  index,
  timezone,
  baseCurrency,
  canReorderRoute,
  canAddEditRoute,
  canDeletePermission,
  canMoveUp,
  canMoveDown,
  canDeleteThisStop,
  isReordering,
  movingDir,
  loadingGuide,
  onFetchGuide,
  onMove,
  onEdit,
  onDelete,
}: {
  stop: RouteStopDTO;
  index: number;
  timezone: string;
  baseCurrency: SupportedCurrency;
  canReorderRoute: boolean;
  canAddEditRoute: boolean;
  canDeletePermission: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  canDeleteThisStop: boolean;
  isReordering: boolean;
  movingDir: -1 | 1 | null;
  loadingGuide: boolean;
  onFetchGuide: (stop: RouteStopDTO) => void;
  onMove: (index: number, delta: -1 | 1) => void;
  onEdit: (stop: RouteStopDTO) => void;
  onDelete: (stop: RouteStopDTO) => void;
}) {
  const durationText = formatDuration(stop.durationMinutes);

  return (
    <Card className="p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          <div
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-slate-950 ${stopIndexColor(stop)}`}
          >
            {index + 1}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold">{stop.name}</h3>
              <Badge tone={stopRoleTone(stop)}>
                {stop.stopRole.replace("_", " ")}
              </Badge>
              {durationText && (
                <Badge tone="indigo">
                  <Clock className="h-3 w-3" />
                  Stay {durationText}
                </Badge>
              )}
              {stop.stopSpendMinor > 0 && (
                <Badge tone="neutral" className="font-mono-num">
                  {formatCurrency(stop.stopSpendMinor, baseCurrency)}
                </Badge>
              )}
            </div>

            {(stop.arrivalAt || stop.departureAt) && (
              <div className="mt-1.5 flex flex-wrap gap-3 text-[11px] text-[var(--text-muted)]">
                {stop.arrivalAt && (
                  <span>
                    Arr: {formatShortDateTime(stop.arrivalAt, timezone)}
                  </span>
                )}
                {stop.departureAt && (
                  <span>
                    Dep: {formatShortDateTime(stop.departureAt, timezone)}
                  </span>
                )}
              </div>
            )}

            {stop.notes && (
              <p className="mt-1.5 text-xs text-[var(--text-muted)]">
                {stop.notes}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => onFetchGuide(stop)}
            disabled={loadingGuide}
          >
            <Sparkles className="h-3.5 w-3.5 text-amber-500 dark:text-amber-400" />
            {loadingGuide ? "Loading..." : "AI Guide"}
          </Button>

          {canReorderRoute && (
            <>
              <button
                type="button"
                disabled={isReordering || !canMoveUp}
                onClick={() => onMove(index, -1)}
                title="Move stop earlier"
                className="rounded-lg border border-[var(--border-subtle)] p-2 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] disabled:opacity-35 cursor-pointer"
              >
                {movingDir === -1 ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-500 dark:text-cyan-400" />
                ) : (
                  <ArrowUp className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                disabled={isReordering || !canMoveDown}
                onClick={() => onMove(index, 1)}
                title="Move stop later"
                className="rounded-lg border border-[var(--border-subtle)] p-2 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] disabled:opacity-35 cursor-pointer"
              >
                {movingDir === 1 ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-500 dark:text-cyan-400" />
                ) : (
                  <ArrowDown className="h-3.5 w-3.5" />
                )}
              </button>
            </>
          )}

          {canAddEditRoute && (
            <button
              type="button"
              onClick={() => onEdit(stop)}
              title="Edit stop"
              className="rounded-lg border border-[var(--border-subtle)] p-2 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] cursor-pointer"
            >
              <Edit3 className="h-3.5 w-3.5" />
            </button>
          )}

          {canDeletePermission && (
            <button
              type="button"
              disabled={!canDeleteThisStop}
              onClick={() => onDelete(stop)}
              title={
                canDeleteThisStop
                  ? "Remove stop"
                  : "Anchor stops cannot be removed"
              }
              className="rounded-lg border border-[var(--border-subtle)] p-2 text-rose-500 dark:text-rose-400 hover:bg-rose-500/10 disabled:opacity-35 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    </Card>
  );
}
