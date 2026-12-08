"use client";

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { AnalyticsDTO, SupportedCurrency } from "@/contracts/types";
import { formatCurrency, minorToMajorNumber } from "@/domain/currency";
import { CATEGORY_META } from "../../TravelModeBadge";
import { Card } from "../../ui/Primitives";

const CHART_TOOLTIP_STYLE = {
  backgroundColor: "var(--bg-surface)",
  border: "1px solid var(--border-strong)",
  borderRadius: "10px",
  fontSize: "12px",
  color: "var(--text-primary)",
};

export function AnalyticsChartsGrid({
  analytics,
  baseCurrency,
  timezone,
}: {
  analytics: AnalyticsDTO;
  baseCurrency: SupportedCurrency;
  timezone: string;
}) {
  const nonZeroCategories = analytics.categoryBreakdown.filter(
    (c) => c.totalMinor > 0 || c.budgetLimitMinor !== null,
  );

  const pieData = analytics.categoryBreakdown
    .filter((c) => c.totalMinor > 0)
    .map((c) => ({
      name: CATEGORY_META[c.category].label,
      value: minorToMajorNumber(c.totalMinor, baseCurrency),
      color: CATEGORY_META[c.category].color,
      rawMinor: c.totalMinor,
    }));

  const dayData = analytics.dayWiseTrend.map((d) => ({
    label: d.label,
    Daily: minorToMajorNumber(d.totalMinor, baseCurrency),
    Cumulative: minorToMajorNumber(d.cumulativeMinor, baseCurrency),
  }));

  const paidVsConsumedData = analytics.memberBreakdown.map((m) => ({
    name: m.displayName,
    Paid: minorToMajorNumber(m.paidMinor, baseCurrency),
    Consumed: minorToMajorNumber(m.consumedMinor, baseCurrency),
  }));

  return (
    <>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h3 className="mb-1 text-sm font-semibold">Category-Wise Breakdown</h3>
          <p className="mb-4 text-xs text-[var(--text-muted)]">
            Share of spend across categories &amp; budget limits
          </p>
          {pieData.length === 0 ? (
            <div className="py-16 text-center text-xs text-[var(--text-muted)]">
              Add expenses to visualize category breakdown.
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={pieData}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={56}
                    outerRadius={88}
                    paddingAngle={3}
                  >
                    {pieData.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(val: number) =>
                      `${baseCurrency} ${val.toLocaleString()}`
                    }
                    contentStyle={CHART_TOOLTIP_STYLE}
                  />
                  <Legend wrapperStyle={{ fontSize: "11px" }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}

          {nonZeroCategories.length > 0 && (
            <div className="mt-4 space-y-2.5 border-t border-[var(--border-subtle)] pt-4">
              {nonZeroCategories.map((c) => {
                const pct =
                  c.budgetLimitMinor && c.budgetLimitMinor > 0
                    ? Math.min(
                        100,
                        Math.round((c.totalMinor / c.budgetLimitMinor) * 100),
                      )
                    : null;
                return (
                  <div key={c.category} className="text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">
                        {CATEGORY_META[c.category].label}
                      </span>
                      <span className="font-mono-num">
                        {formatCurrency(c.totalMinor, baseCurrency)}
                        {c.budgetLimitMinor
                          ? ` / ${formatCurrency(c.budgetLimitMinor, baseCurrency)}`
                          : ` (${(c.percentageBps / 100).toFixed(1)}%)`}
                      </span>
                    </div>
                    {pct !== null && (
                      <div className="mt-1 h-1.5 w-full rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            c.totalMinor > (c.budgetLimitMinor ?? 0)
                              ? "bg-rose-500"
                              : "bg-cyan-400"
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        <Card className="p-5">
          <h3 className="mb-1 text-sm font-semibold">Day-Wise Spending Trend</h3>
          <p className="mb-4 text-xs text-[var(--text-muted)]">
            Daily &amp; cumulative trip spend ({timezone})
          </p>
          {dayData.length === 0 ? (
            <div className="py-16 text-center text-xs text-[var(--text-muted)]">
              Add expenses to plot day-wise spending.
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={dayData}>
                  <defs>
                    <linearGradient id="dailyGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#22d3ee" stopOpacity={0.45} />
                      <stop offset="95%" stopColor="#22d3ee" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="rgba(148,163,184,0.12)"
                  />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: "#94a3b8", fontSize: 11 }}
                  />
                  <YAxis tick={{ fill: "#94a3b8", fontSize: 11 }} />
                  <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                  <Legend wrapperStyle={{ fontSize: "11px" }} />
                  <Area
                    type="monotone"
                    dataKey="Daily"
                    stroke="#22d3ee"
                    fillOpacity={1}
                    fill="url(#dailyGrad)"
                    strokeWidth={2}
                  />
                  <Area
                    type="monotone"
                    dataKey="Cumulative"
                    stroke="#818cf8"
                    fillOpacity={0}
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>

      <Card className="p-5">
        <h3 className="mb-1 text-sm font-semibold">
          Paid vs. Actual Consumption per Member
        </h3>
        <p className="mb-4 text-xs text-[var(--text-muted)]">
          Compares upfront payments against each member&apos;s actual fair share
        </p>

        {paidVsConsumedData.length > 0 && (
          <div className="h-64 w-full mb-6">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={paidVsConsumedData}>
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="rgba(148,163,184,0.12)"
                />
                <XAxis
                  dataKey="name"
                  tick={{ fill: "#94a3b8", fontSize: 11 }}
                />
                <YAxis tick={{ fill: "#94a3b8", fontSize: 11 }} />
                <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                <Legend wrapperStyle={{ fontSize: "11px" }} />
                <Bar dataKey="Paid" fill="#10b981" radius={[6, 6, 0, 0]} />
                <Bar dataKey="Consumed" fill="#818cf8" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                <th className="py-2 pr-3 font-medium">Member</th>
                <th className="py-2 px-3 font-medium text-right">Paid</th>
                <th className="py-2 px-3 font-medium text-right">Consumed</th>
                <th className="py-2 px-3 font-medium text-right">Settled Net</th>
                <th className="py-2 pl-3 font-medium text-right">Remaining</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {analytics.memberBreakdown.map((m) => {
                const settledNet =
                  m.settlementsPaidOutMinor - m.settlementsReceivedMinor;
                return (
                  <tr key={m.memberId}>
                    <td className="py-2.5 pr-3 font-medium">
                      {m.displayName}{" "}
                      {m.status === "LEFT" && (
                        <span className="text-[10px] text-amber-500 dark:text-amber-400">
                          (Left)
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-num">
                      {formatCurrency(m.paidMinor, baseCurrency)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-num">
                      {formatCurrency(m.consumedMinor, baseCurrency)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-num text-[var(--text-muted)]">
                      {settledNet > 0 ? "+" : ""}
                      {formatCurrency(settledNet, baseCurrency)}
                    </td>
                    <td
                      className={`py-2.5 pl-3 text-right font-mono-num font-bold ${
                        m.remainingBalanceMinor > 0
                          ? "text-emerald-600 dark:text-emerald-400"
                          : m.remainingBalanceMinor < 0
                            ? "text-rose-600 dark:text-rose-400"
                            : "text-[var(--text-muted)]"
                      }`}
                    >
                      {m.remainingBalanceMinor > 0 ? "+" : ""}
                      {formatCurrency(m.remainingBalanceMinor, baseCurrency)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
