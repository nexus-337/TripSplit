"use client";

import { ArrowDownLeft, ArrowUpRight, HandCoins, Wallet } from "lucide-react";
import type {
  PersonalSettlementSummaryDTO,
  SupportedCurrency,
  TripMemberDTO,
} from "@/contracts/types";
import { formatCurrency } from "@/domain/currency";
import { Badge, Button, Card } from "../../ui/Primitives";

export function PersonalBalanceSummaryCard({
  currentMember,
  personalSummary,
  baseCurrency,
  memberMap,
  onOpenSettleUp,
}: {
  currentMember: TripMemberDTO;
  personalSummary: PersonalSettlementSummaryDTO;
  baseCurrency: SupportedCurrency;
  memberMap: Map<string, TripMemberDTO>;
  onOpenSettleUp: () => void;
}) {
  const incomingCount = personalSummary.toReceiveTransfers.length;

  return (
    <Card className="p-5 border-cyan-500/30 bg-gradient-to-br from-cyan-500/8 via-[var(--bg-surface)] to-emerald-500/5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Wallet className="h-4 w-4 text-cyan-500 dark:text-cyan-400" />
            <h3 className="text-base font-semibold">
              Your Balance Summary ({currentMember.displayName})
            </h3>
            <Badge
              tone={
                personalSummary.overallNetMinor > 0
                  ? "emerald"
                  : personalSummary.overallNetMinor < 0
                    ? "rose"
                    : "neutral"
              }
            >
              {personalSummary.overallNetMinor > 0
                ? `Net Owed to You: +${formatCurrency(personalSummary.overallNetMinor, baseCurrency)}`
                : personalSummary.overallNetMinor < 0
                  ? `Net You Owe: ${formatCurrency(Math.abs(personalSummary.overallNetMinor), baseCurrency)}`
                  : "All Settled Up"}
            </Badge>
          </div>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Minimized net settlement summary across all shared expenses and
            recorded payments involving you.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={
              personalSummary.toGiveTransfers.length > 0
                ? "emerald"
                : "secondary"
            }
            onClick={onOpenSettleUp}
          >
            <HandCoins className="h-4 w-4" />
            {personalSummary.toGiveTransfers.length > 0
              ? `Settle Up (${personalSummary.toGiveTransfers.length})`
              : "Settle Up"}
          </Button>
        </div>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-rose-500/25 bg-rose-500/8 p-3.5">
          <div className="flex items-center justify-between text-xs text-rose-700 dark:text-rose-300">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <ArrowUpRight className="h-3.5 w-3.5" />
              To Give
            </span>
            <span className="font-mono-num text-[11px] opacity-80">
              {personalSummary.toGiveTransfers.length}{" "}
              {personalSummary.toGiveTransfers.length === 1
                ? "person"
                : "people"}
            </span>
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono-num text-rose-600 dark:text-rose-400">
            {formatCurrency(personalSummary.totalToGiveMinor, baseCurrency)}
          </div>
          {personalSummary.toGiveTransfers.length > 0 ? (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {personalSummary.toGiveTransfers.map((tx) => (
                <span
                  key={`give-${tx.toMemberId}`}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-500/25 bg-[var(--bg-surface)] px-2 py-0.5 text-[11px]"
                >
                  <span>
                    {memberMap.get(tx.toMemberId)?.displayName ?? "Member"}:
                  </span>
                  <strong className="font-mono-num text-rose-600 dark:text-rose-300">
                    {formatCurrency(tx.amountMinor, baseCurrency)}
                  </strong>
                </span>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-[11px] text-[var(--text-muted)]">
              You don&apos;t owe anyone right now.
            </p>
          )}
        </div>

        <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/8 p-3.5">
          <div className="flex items-center justify-between text-xs text-emerald-700 dark:text-emerald-300">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <ArrowDownLeft className="h-3.5 w-3.5" />
              To Receive
            </span>
            <span className="font-mono-num text-[11px] opacity-80">
              {incomingCount} {incomingCount === 1 ? "person" : "people"}
            </span>
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono-num text-emerald-600 dark:text-emerald-400">
            {formatCurrency(personalSummary.totalToReceiveMinor, baseCurrency)}
          </div>
          {incomingCount > 0 ? (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {personalSummary.toReceiveTransfers.map((tx) => (
                <span
                  key={`recv-${tx.fromMemberId}`}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/25 bg-[var(--bg-surface)] px-2 py-0.5 text-[11px]"
                >
                  <span>
                    {memberMap.get(tx.fromMemberId)?.displayName ?? "Member"}:
                  </span>
                  <strong className="font-mono-num text-emerald-600 dark:text-emerald-300">
                    {formatCurrency(tx.amountMinor, baseCurrency)}
                  </strong>
                </span>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-[11px] text-[var(--text-muted)]">
              Nobody owes you right now.
            </p>
          )}
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span className="font-medium">Net Position</span>
            {incomingCount > 0 && (
              <span className="text-[11px] text-cyan-600 dark:text-cyan-400">
                {incomingCount} simplified inflow
                {incomingCount === 1 ? "" : "s"}
              </span>
            )}
          </div>
          <div
            className={`mt-1.5 text-2xl font-bold font-mono-num ${
              personalSummary.overallNetMinor > 0
                ? "text-emerald-600 dark:text-emerald-400"
                : personalSummary.overallNetMinor < 0
                  ? "text-rose-600 dark:text-rose-400"
                  : "text-[var(--text-primary)]"
            }`}
          >
            {personalSummary.overallNetMinor > 0 ? "+" : ""}
            {formatCurrency(personalSummary.overallNetMinor, baseCurrency)}
          </div>
          <p className="mt-2 text-[11px] text-[var(--text-muted)]">
            To Receive (
            {formatCurrency(personalSummary.totalToReceiveMinor, baseCurrency)})
            minus To Give (
            {formatCurrency(personalSummary.totalToGiveMinor, baseCurrency)}).
          </p>
        </div>
      </div>
    </Card>
  );
}
