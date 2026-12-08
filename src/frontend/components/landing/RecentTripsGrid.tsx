"use client";

import Link from "next/link";
import { ArrowRight, MapPin } from "lucide-react";
import type { UserTripListItemDTO } from "@/contracts/types";
import { Badge, Card } from "../ui/Primitives";

export function RecentTripsGrid({ trips }: { trips: UserTripListItemDTO[] }) {
  if (trips.length === 0) return null;

  return (
    <section className="mb-10">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          Your Trips
        </h2>
        <span className="text-xs text-[var(--text-muted)]">
          Multi-trip session enabled
        </span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {trips.map((t) => (
          <Link key={t.tripId} href={`/trips/${t.tripId}`}>
            <Card className="p-4 hover:border-cyan-500/50 transition-colors h-full flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-semibold text-sm line-clamp-1">{t.name}</h3>
                  <Badge tone={t.status === "CLOSED" ? "amber" : "emerald"}>
                    {t.status}
                  </Badge>
                </div>
                <p className="mt-1 text-xs text-[var(--text-muted)] flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
                  {t.origin} → {t.destination}
                  {t.tripType === "ROUND_TRIP" ? ` → ${t.origin}` : ""}
                </p>
              </div>
              <div className="mt-4 flex items-center justify-between border-t border-[var(--border-subtle)] pt-3 text-xs text-[var(--text-muted)]">
                <span>
                  As{" "}
                  <strong className="text-[var(--text-primary)]">
                    {t.displayName}
                  </strong>{" "}
                  ({t.isCreator ? "Creator" : t.memberRole})
                </span>
                <span className="font-mono-num text-[11px] text-cyan-600 dark:text-cyan-400 flex items-center gap-1">
                  {t.inviteCode}
                  <ArrowRight className="h-3 w-3" />
                </span>
              </div>
            </Card>
          </Link>
        ))}
      </div>
    </section>
  );
}
