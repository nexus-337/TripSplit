"use client";

import { formatCurrency } from "@/domain/currency";
import { useTripWorkspace } from "@/frontend/lib/TripWorkspaceContext";
import { Badge, Card } from "../../ui/Primitives";

export function OverviewKpiGrid() {
  const { workspace, permissions } = useTripWorkspace();
  const { trip, currentMember, members, balances, expenses } = workspace;

  const totalCostMinor = expenses.reduce((s, e) => s + e.amountMinor, 0);
  const myBalance =
    balances.find((b) => b.memberId === currentMember?.id)?.netBalanceMinor ?? 0;
  const activeCount = members.filter((m) => m.status === "ACTIVE").length;
  const leftCount = members.length - activeCount;

  const budgetPct =
    trip.budgetMinor && trip.budgetMinor > 0
      ? Math.min(100, Math.round((totalCostMinor / trip.budgetMinor) * 100))
      : null;

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Card className="p-4">
        <div className="text-xs text-[var(--text-muted)]">Total Trip Spend</div>
        <div className="mt-1.5 text-2xl font-bold font-mono-num">
          {formatCurrency(totalCostMinor, trip.baseCurrency)}
        </div>
        <div className="mt-1 text-[11px] text-[var(--text-muted)]">
          {expenses.length} expenses · {trip.startDate} to {trip.endDate}
        </div>
      </Card>

      <Card className="p-4">
        <div className="text-xs text-[var(--text-muted)]">
          Your Net Balance ({currentMember?.displayName})
        </div>
        <div
          className={`mt-1.5 text-2xl font-bold font-mono-num ${
            myBalance > 0
              ? "text-emerald-500 dark:text-emerald-400"
              : myBalance < 0
                ? "text-rose-500 dark:text-rose-400"
                : "text-[var(--text-primary)]"
          }`}
        >
          {myBalance > 0 ? "+" : ""}
          {formatCurrency(myBalance, trip.baseCurrency)}
        </div>
        <div className="mt-1 text-[11px] text-[var(--text-muted)]">
          {myBalance > 0
            ? "Owed to you by the group"
            : myBalance < 0
              ? "You owe the group"
              : "All settled up"}
        </div>
      </Card>

      <Card className="p-4">
        <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
          <span>Trip Budget</span>
          {budgetPct !== null && (
            <span className="font-mono-num font-semibold">{budgetPct}%</span>
          )}
        </div>
        {trip.budgetMinor ? (
          <>
            <div className="mt-1.5 text-2xl font-bold font-mono-num">
              {formatCurrency(trip.budgetMinor, trip.baseCurrency)}
            </div>
            <div className="mt-2 h-2 w-full rounded-full bg-[var(--bg-elevated)] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  totalCostMinor > trip.budgetMinor
                    ? "bg-rose-500"
                    : budgetPct && budgetPct > 80
                      ? "bg-amber-400"
                      : "bg-emerald-400"
                }`}
                style={{ width: `${budgetPct ?? 0}%` }}
              />
            </div>
          </>
        ) : (
          <div className="mt-2 text-xs text-[var(--text-muted)]">
            No budget cap set.{" "}
            {permissions.canEditTripSettings ? "Set one in Settings." : ""}
          </div>
        )}
      </Card>

      <Card className="p-4">
        <div className="text-xs text-[var(--text-muted)]">Group &amp; Policy</div>
        <div className="mt-1.5 text-2xl font-bold font-mono-num">
          {activeCount}{" "}
          <span className="text-sm font-normal text-[var(--text-muted)]">
            active
          </span>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
          <span>{leftCount > 0 ? `${leftCount} left ·` : ""}</span>
          <Badge tone="indigo">{trip.permissionPreset}</Badge>
        </div>
      </Card>
    </div>
  );
}
