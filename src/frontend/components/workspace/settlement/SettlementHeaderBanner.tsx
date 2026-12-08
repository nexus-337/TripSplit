"use client";

import { Check, Copy, Download, Lock, Printer, Unlock } from "lucide-react";
import type { TripSummaryDTO } from "@/contracts/types";
import { Badge, Button, buttonClassName, Card } from "../../ui/Primitives";

export function SettlementHeaderBanner({
  trip,
  canToggleTripStatus,
  closing,
  copiedSummary,
  onCopySummary,
  onToggleClose,
}: {
  trip: TripSummaryDTO;
  canToggleTripStatus: boolean;
  closing: boolean;
  copiedSummary: boolean;
  onCopySummary: () => void;
  onToggleClose: () => void;
}) {
  return (
    <Card
      className={`p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between ${
        trip.status === "CLOSED"
          ? "border-emerald-500/40 bg-emerald-500/8"
          : ""
      }`}
    >
      <div>
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold">
            {trip.status === "CLOSED"
              ? "Final End-of-Trip Analysis & Settlement"
              : "Live Analytics & Settlement Preview"}
          </h2>
          <Badge tone={trip.status === "CLOSED" ? "emerald" : "cyan"}>
            {trip.status === "CLOSED" ? "Finalized" : "Live Preview"}
          </Badge>
        </div>
        <p className="mt-0.5 text-xs text-[var(--text-muted)]">
          {trip.status === "CLOSED"
            ? `Closed on ${trip.closedAt ? new Date(trip.closedAt).toLocaleString("en-IN", { timeZone: trip.timezone }) : "—"}. Reopen anytime as Admin to adjust.`
            : "Close the trip when finished to lock expenses and finalize settlement."}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 no-print">
        <Button size="sm" variant="secondary" onClick={onCopySummary}>
          {copiedSummary ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" />
              Copied Summary
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              Copy WhatsApp Summary
            </>
          )}
        </Button>
        <a
          href={`/api/trips/${trip.id}/export`}
          className={buttonClassName("secondary", "sm")}
        >
          <Download className="h-3.5 w-3.5" />
          CSV
        </a>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => window.print()}
        >
          <Printer className="h-3.5 w-3.5" />
          PDF / Print
        </Button>
        {canToggleTripStatus && (
          <Button
            size="sm"
            variant={trip.status === "ACTIVE" ? "emerald" : "secondary"}
            onClick={onToggleClose}
            disabled={closing}
          >
            {trip.status === "ACTIVE" ? (
              <>
                <Lock className="h-3.5 w-3.5" />
                {closing ? "Closing..." : "Close Trip"}
              </>
            ) : (
              <>
                <Unlock className="h-3.5 w-3.5" />
                {closing ? "Reopening..." : "Reopen Trip"}
              </>
            )}
          </Button>
        )}
      </div>
    </Card>
  );
}
