"use client";

import { Loader2, Navigation } from "lucide-react";
import type { TripStageBanner as TripStageBannerData } from "@/domain/route";
import { Badge, Card } from "../../ui/Primitives";

export function TripStageBanner({
  stageBanner,
  isReordering,
}: {
  stageBanner: TripStageBannerData;
  isReordering: boolean;
}) {
  return (
    <Card className="p-3.5 flex flex-wrap items-center justify-between gap-2 bg-gradient-to-r from-[var(--bg-surface)] to-[var(--bg-elevated)]">
      <div className="flex items-center gap-2.5">
        <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-500 dark:text-cyan-400">
          <Navigation className="h-4 w-4" />
        </div>
        <div>
          <div className="flex items-center gap-2">
            <Badge tone={stageBanner.tone}>{stageBanner.statusLabel}</Badge>
            <span className="text-xs sm:text-sm font-semibold">
              {stageBanner.headline}
            </span>
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">
            {stageBanner.subline}
          </p>
        </div>
      </div>
      {isReordering && (
        <Badge tone="cyan">
          <Loader2 className="h-3 w-3 animate-spin" />
          Reordering route...
        </Badge>
      )}
    </Card>
  );
}
