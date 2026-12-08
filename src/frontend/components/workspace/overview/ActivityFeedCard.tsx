"use client";

import { Activity } from "lucide-react";
import { formatShortDateTime } from "@/frontend/lib/format";
import { useTripWorkspace } from "@/frontend/lib/TripWorkspaceContext";
import { Card } from "../../ui/Primitives";

export function ActivityFeedCard() {
  const { workspace } = useTripWorkspace();
  const { trip, activityLogs } = workspace;

  return (
    <Card className="p-5">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-base font-semibold flex items-center gap-2">
          <Activity className="h-4 w-4 text-cyan-400" />
          Live Activity Feed
        </h2>
        <span className="text-[11px] text-[var(--text-muted)] font-mono-num">
          v{trip.eventVersion}
        </span>
      </div>
      <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
        {activityLogs.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">
            No activity logged yet.
          </p>
        ) : (
          activityLogs.slice(0, 100).map((log) => (
            <div
              key={log.id}
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 px-3 py-2.5 text-xs"
            >
              <p className="text-[var(--text-primary)]">{log.summary}</p>
              <p className="mt-1 text-[10px] text-[var(--text-muted)]">
                {formatShortDateTime(log.createdAt, trip.timezone)}
              </p>
            </div>
          ))
        )}
      </div>
    </Card>
  );
}
