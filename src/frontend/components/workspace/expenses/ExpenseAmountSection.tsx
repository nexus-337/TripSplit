"use client";

import { Compass } from "lucide-react";
import {
  EXPENSE_CATEGORIES,
  SUPPORTED_CURRENCIES,
  type ExpenseCategory,
  type IncurredPrecision,
  type RouteStopDTO,
  type SupportedCurrency,
  type TripMemberDTO,
} from "@/contracts/types";
import { CURRENCY_META, formatCurrency } from "@/domain/currency";
import { CATEGORY_META } from "../../TravelModeBadge";
import { Input, Select } from "../../ui/Primitives";
import type { ParsedExpenseAmount } from "./expenseFormUtils";

export function ExpenseAmountSection({
  title,
  amountInput,
  originalCurrency,
  baseCurrency,
  fxRateInput,
  parsedAmounts,
  category,
  paidByMemberId,
  stopId,
  dateStr,
  timeStr,
  precision,
  isAdvanceFixed,
  timezone,
  tripType,
  members,
  stops,
  detectingGps,
  onTitleChange,
  onAmountChange,
  onCurrencyChange,
  onFxRateChange,
  onCategoryChange,
  onPaidByChange,
  onStopChange,
  onDetectNearestStop,
  onDateChange,
  onTimeChange,
  onTogglePrecision,
  onAdvanceFixedChange,
}: {
  title: string;
  amountInput: string;
  originalCurrency: SupportedCurrency;
  baseCurrency: SupportedCurrency;
  fxRateInput: string;
  parsedAmounts: ParsedExpenseAmount | null;
  category: ExpenseCategory;
  paidByMemberId: string;
  stopId: string;
  dateStr: string;
  timeStr: string;
  precision: IncurredPrecision;
  isAdvanceFixed: boolean;
  timezone: string;
  tripType: "ONE_WAY" | "ROUND_TRIP";
  members: TripMemberDTO[];
  stops: RouteStopDTO[];
  detectingGps: boolean;
  onTitleChange: (val: string) => void;
  onAmountChange: (val: string) => void;
  onCurrencyChange: (currency: SupportedCurrency) => void;
  onFxRateChange: (val: string) => void;
  onCategoryChange: (cat: ExpenseCategory) => void;
  onPaidByChange: (memberId: string) => void;
  onStopChange: (nextStopId: string) => void;
  onDetectNearestStop: () => void;
  onDateChange: (nextDate: string) => void;
  onTimeChange: (nextTime: string) => void;
  onTogglePrecision: () => void;
  onAdvanceFixedChange: (checked: boolean) => void;
}) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-[1.2fr_0.9fr]">
        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
            Expense Title
          </label>
          <Input
            required
            placeholder="e.g. Jaipur Dinner, Scooter Rental, Train Tickets"
            value={title}
            onChange={(e) => onTitleChange(e.target.value)}
          />
        </div>
        <div className="grid grid-cols-[1fr_92px] gap-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Amount ({CURRENCY_META[originalCurrency].symbol})
            </label>
            <Input
              required
              type="number"
              min="0"
              step={CURRENCY_META[originalCurrency].decimals === 0 ? "1" : "any"}
              placeholder="0.00"
              value={amountInput}
              onChange={(e) => onAmountChange(e.target.value)}
              className="font-mono-num text-base font-semibold"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Currency
            </label>
            <Select
              value={originalCurrency}
              onChange={(e) =>
                onCurrencyChange(e.target.value as SupportedCurrency)
              }
            >
              {SUPPORTED_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </div>
        </div>
      </div>

      {originalCurrency !== baseCurrency && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-cyan-500/30 bg-cyan-500/8 px-3.5 py-2.5 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-[var(--text-muted)]">
              1 {originalCurrency} =
            </span>
            <Input
              type="number"
              step="any"
              min="0.000001"
              value={fxRateInput}
              onChange={(e) => onFxRateChange(e.target.value)}
              className="h-8 w-24 font-mono-num"
            />
            <span className="font-medium">{baseCurrency}</span>
          </div>
          <div className="font-mono-num font-semibold text-cyan-600 dark:text-cyan-400">
            Converted:{" "}
            {parsedAmounts
              ? formatCurrency(parsedAmounts.baseMinor, baseCurrency)
              : "—"}
          </div>
        </div>
      )}

      <div>
        <label className="mb-1.5 block text-xs font-medium text-[var(--text-muted)]">
          Category
        </label>
        <div className="flex flex-wrap gap-1.5">
          {EXPENSE_CATEGORIES.map((cat) => {
            const active = category === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => onCategoryChange(cat)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? "border-cyan-500 dark:border-cyan-400 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300"
                    : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                {CATEGORY_META[cat].label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
            Paid By
          </label>
          <Select
            value={paidByMemberId}
            onChange={(e) => onPaidByChange(e.target.value)}
          >
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.displayName} {m.status === "LEFT" ? "(Left)" : ""}
              </option>
            ))}
          </Select>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
            Route Stop (optional)
          </label>
          <div className="flex gap-1.5">
            <Select
              value={stopId}
              onChange={(e) => onStopChange(e.target.value)}
            >
              <option value="">General / No specific stop</option>
              {stops.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.orderIndex + 1}. {s.name}
                  {tripType === "ROUND_TRIP"
                    ? ` · ${s.legPhase === "RETURN" ? "Return" : "Outbound"}`
                    : ""}
                </option>
              ))}
            </Select>
            <button
              type="button"
              onClick={onDetectNearestStop}
              disabled={detectingGps}
              title="Auto-tag nearest stop within 100 km via GPS"
              className="inline-flex h-10 shrink-0 items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-cyan-600 dark:text-cyan-400 hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              <Compass className="h-3.5 w-3.5" />
              {detectingGps ? "..." : "Nearest"}
            </button>
          </div>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] items-end">
        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
            Expense Date ({timezone})
          </label>
          <Input
            type="date"
            required
            value={dateStr}
            onChange={(e) => onDateChange(e.target.value)}
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
            Time {precision === "DATE" ? "(Whole day)" : ""}
          </label>
          <Input
            type="time"
            disabled={precision === "DATE"}
            value={timeStr}
            onChange={(e) => onTimeChange(e.target.value)}
          />
        </div>

        <button
          type="button"
          onClick={onTogglePrecision}
          className="h-10 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          {precision === "DATE" ? "Mode: Date Only" : "Mode: Exact Time"}
        </button>
      </div>

      <label className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 px-3 py-2 text-xs cursor-pointer">
        <input
          type="checkbox"
          checked={isAdvanceFixed}
          onChange={(e) => onAdvanceFixedChange(e.target.checked)}
          className="h-4 w-4 accent-cyan-500"
        />
        <span>
          <strong>Advance / Fixed Booking Cost</strong>{" "}
          <span className="text-[var(--text-muted)]">
            (hotel, train tickets, or cab pre-booked for selected members)
          </span>
        </span>
      </label>
    </>
  );
}
