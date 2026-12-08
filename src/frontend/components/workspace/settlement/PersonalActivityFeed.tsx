"use client";

import { useMemo, useState } from "react";
import { Clock, Receipt } from "lucide-react";
import type {
  ActivityLogDTO,
  ExpenseDTO,
  SettlementPaymentDTO,
  SupportedCurrency,
  TripMemberDTO,
} from "@/contracts/types";
import { formatCurrency } from "@/domain/currency";
import { buildPersonalActivityEntries } from "@/domain/finance";
import { formatShortDateTime } from "@/frontend/lib/format";
import { Badge, Card } from "../../ui/Primitives";

export function PersonalActivityFeed({
  currentMember,
  baseCurrency,
  timezone,
  members,
  expenses,
  settlementPayments,
  activityLogs,
}: {
  currentMember: TripMemberDTO;
  baseCurrency: SupportedCurrency;
  timezone: string;
  members: TripMemberDTO[];
  expenses: ExpenseDTO[];
  settlementPayments: SettlementPaymentDTO[];
  activityLogs: ActivityLogDTO[];
}) {
  const [activityFilter, setActivityFilter] = useState<
    "ALL" | "EXPENSE" | "SETTLEMENT"
  >("ALL");

  const personalActivities = useMemo(
    () =>
      buildPersonalActivityEntries({
        forMemberId: currentMember.id,
        baseCurrency,
        members,
        expenses,
        settlementPayments,
        activityLogs,
      }),
    [
      currentMember.id,
      baseCurrency,
      members,
      expenses,
      settlementPayments,
      activityLogs,
    ],
  );

  const filteredActivities = useMemo(() => {
    if (activityFilter === "ALL") return personalActivities;
    return personalActivities.filter((item) => item.kind === activityFilter);
  }, [activityFilter, personalActivities]);

  const expenseCount = personalActivities.filter(
    (a) => a.kind === "EXPENSE",
  ).length;
  const settlementCount = personalActivities.filter(
    (a) => a.kind === "SETTLEMENT",
  ).length;

  return (
    <Card className="p-5">
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Receipt className="h-4 w-4 text-cyan-500 dark:text-cyan-400" />
            <h3 className="text-base font-semibold">Your Personal Activity Log</h3>
            <Badge tone="neutral">{filteredActivities.length}</Badge>
          </div>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Expenses created, paid, or split with you — plus settlements paid or
            undone involving {currentMember.displayName}.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: "ALL", label: `All (${personalActivities.length})` },
              { id: "EXPENSE", label: `Expenses (${expenseCount})` },
              { id: "SETTLEMENT", label: `Settlements (${settlementCount})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActivityFilter(tab.id)}
              className={`rounded-full border px-3 py-1 text-xs font-medium cursor-pointer transition-colors ${
                activityFilter === tab.id
                  ? "border-cyan-500 dark:border-cyan-400 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300"
                  : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {filteredActivities.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border-subtle)] py-8 text-center text-xs text-[var(--text-muted)]">
          No personal{" "}
          {activityFilter === "ALL"
            ? "expense or settlement"
            : activityFilter.toLowerCase()}{" "}
          activity involving {currentMember.displayName} yet.
        </div>
      ) : (
        <div className="space-y-2.5 max-h-[28rem] overflow-y-auto pr-1">
          {filteredActivities.map((item) => (
            <div
              key={item.id}
              className="flex flex-col gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={item.badgeTone}>{item.badgeLabel}</Badge>
                  <span className="text-sm font-semibold text-[var(--text-primary)]">
                    {item.title}
                  </span>
                  {item.totalMinor !== null && item.kind === "EXPENSE" && (
                    <span className="text-[11px] font-mono-num text-[var(--text-muted)]">
                      (Bill: {formatCurrency(item.totalMinor, baseCurrency)})
                    </span>
                  )}
                </div>
                <div className="text-xs text-[var(--text-muted)]">
                  {item.subtitle}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                  <span>{item.actorText}</span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3 w-3" />
                    {formatShortDateTime(item.timestampIso, timezone, {
                      includeYear: true,
                    })}
                  </span>
                </div>
              </div>

              {item.personalAmountLabel && (
                <div className="shrink-0 sm:text-right">
                  <span
                    className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-xs font-semibold font-mono-num ${
                      item.personalAmountTone === "emerald"
                        ? "border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                        : item.personalAmountTone === "rose"
                          ? "border-rose-500/30 bg-rose-500/12 text-rose-700 dark:text-rose-300"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]"
                    }`}
                  >
                    {item.personalAmountLabel}
                  </span>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
