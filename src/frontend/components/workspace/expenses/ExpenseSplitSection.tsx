"use client";

import { AlertTriangle, CheckCircle2, Lock, Sparkles } from "lucide-react";
import {
  SPLIT_TYPES,
  type RouteLegDTO,
  type SplitType,
  type SupportedCurrency,
  type TripMemberDTO,
} from "@/contracts/types";
import { CURRENCY_META, formatCurrency } from "@/domain/currency";
import type { MemberEligibilityResult } from "@/domain/eligibility";
import { Badge, Input } from "../../ui/Primitives";
import type { ParsedExpenseAmount } from "./expenseFormUtils";

export function ExpenseSplitSection({
  members,
  selectedMembersCount,
  selectedMap,
  eligibilityByMember,
  canOverrideEligibility,
  splitType,
  originalCurrency,
  baseCurrency,
  parsedAmounts,
  exactInputs,
  pctInputs,
  shareInputs,
  liveSplitPreview,
  matchingLegWithVariants,
  onSelectMemberSubset,
  onSplitTypeChange,
  onAutoFillEvenly,
  onResetToEligible,
  onToggleMember,
  onExactChange,
  onPctChange,
  onShareChange,
}: {
  members: TripMemberDTO[];
  selectedMembersCount: number;
  selectedMap: Record<string, boolean>;
  eligibilityByMember: Map<string, MemberEligibilityResult>;
  canOverrideEligibility: boolean;
  splitType: SplitType;
  originalCurrency: SupportedCurrency;
  baseCurrency: SupportedCurrency;
  parsedAmounts: ParsedExpenseAmount | null;
  exactInputs: Record<string, string>;
  pctInputs: Record<string, string>;
  shareInputs: Record<string, string>;
  liveSplitPreview: { splits: Map<string, number> | null; error: string | null };
  matchingLegWithVariants: RouteLegDTO | null;
  onSelectMemberSubset: (memberIds: string[]) => void;
  onSplitTypeChange: (splitType: SplitType) => void;
  onAutoFillEvenly: () => void;
  onResetToEligible: () => void;
  onToggleMember: (memberId: string, checked: boolean) => void;
  onExactChange: (memberId: string, value: string) => void;
  onPctChange: (memberId: string, value: string) => void;
  onShareChange: (memberId: string, value: string) => void;
}) {
  return (
    <>
      {matchingLegWithVariants && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-3 py-2 text-[11px]">
          <span className="font-medium text-indigo-700 dark:text-indigo-300">
            Parallel travel detected:
          </span>
          {matchingLegWithVariants.variants.map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => onSelectMemberSubset(v.memberIds)}
              className="rounded-lg border border-indigo-400/40 bg-indigo-500/20 px-2 py-0.5 text-indigo-800 dark:text-indigo-200 hover:bg-indigo-500/30 cursor-pointer"
            >
              Select {v.label} ({v.memberIds.length})
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              const variantMemberSet = new Set(
                matchingLegWithVariants.variants.flatMap((v) => v.memberIds),
              );
              onSelectMemberSubset(
                members
                  .filter((m) => !variantMemberSet.has(m.id))
                  .map((m) => m.id),
              );
            }}
            className="rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-2 py-0.5 text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
          >
            Select Main {matchingLegWithVariants.travelMode} Group
          </button>
        </div>
      )}

      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {SPLIT_TYPES.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => onSplitTypeChange(st)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer ${
                  splitType === st
                    ? "bg-cyan-500 text-slate-950 font-semibold"
                    : "bg-[var(--bg-surface)] text-[var(--text-muted)] border border-[var(--border-subtle)]"
                }`}
              >
                {st === "EQUAL"
                  ? "Equal"
                  : st === "EXACT"
                    ? "Exact"
                    : st === "PERCENTAGE"
                      ? "%"
                      : "Shares (1x/2x)"}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            {(splitType === "EXACT" || splitType === "PERCENTAGE") && (
              <button
                type="button"
                onClick={onAutoFillEvenly}
                className="text-[11px] text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
              >
                Auto-fill evenly
              </button>
            )}
            <button
              type="button"
              onClick={onResetToEligible}
              className="text-[11px] text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              Reset to eligible
            </button>
          </div>
        </div>

        <div className="space-y-2">
          {splitType === "EXACT" && originalCurrency !== baseCurrency && (
            <div className="rounded-lg border border-cyan-500/30 bg-cyan-500/8 px-3 py-1.5 text-[11px] text-cyan-700 dark:text-cyan-300">
              Exact split inputs are in trip base currency ({baseCurrency}
              {parsedAmounts
                ? `, total ${formatCurrency(parsedAmounts.baseMinor, baseCurrency)}`
                : ""}
              ).
            </div>
          )}

          {members.map((m) => {
            const elig = eligibilityByMember.get(m.id);
            const isEligible = elig?.eligible ?? true;
            const checked = Boolean(selectedMap[m.id]);
            const blocked = !isEligible && !canOverrideEligibility;
            const disableCheckbox = blocked && !checked;
            const previewShare = liveSplitPreview.splits?.get(m.id);

            return (
              <div
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2"
              >
                <label
                  className={`flex items-center gap-2.5 text-xs ${
                    disableCheckbox
                      ? "opacity-60 cursor-not-allowed"
                      : "cursor-pointer"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={disableCheckbox}
                    onChange={(e) => onToggleMember(m.id, e.target.checked)}
                    className="h-4 w-4 accent-cyan-500"
                  />
                  <span className="font-medium">{m.displayName}</span>
                  {!isEligible && (
                    <Badge tone="amber">
                      {canOverrideEligibility ? (
                        <Sparkles className="h-3 w-3" />
                      ) : (
                        <Lock className="h-3 w-3" />
                      )}
                      {elig?.reason === "JOINED_LATER"
                        ? canOverrideEligibility
                          ? "Joined later (Admin override)"
                          : checked
                            ? "Joined later — uncheck to save"
                            : "Joined later"
                        : canOverrideEligibility
                          ? "Left early (Admin override)"
                          : checked
                            ? "Left early — uncheck to save"
                            : "Left early"}
                    </Badge>
                  )}
                </label>

                <div className="flex items-center gap-2">
                  {checked && splitType === "EXACT" && (
                    <div className="flex items-center gap-1">
                      <span className="text-xs text-[var(--text-muted)]">
                        {CURRENCY_META[baseCurrency].symbol}
                      </span>
                      <Input
                        type="number"
                        step={
                          CURRENCY_META[baseCurrency].decimals === 0
                            ? "1"
                            : "any"
                        }
                        min="0"
                        placeholder="0.00"
                        value={exactInputs[m.id] ?? ""}
                        onChange={(e) => onExactChange(m.id, e.target.value)}
                        className="h-8 w-24 font-mono-num text-xs"
                      />
                    </div>
                  )}
                  {checked && splitType === "PERCENTAGE" && (
                    <div className="flex items-center gap-1">
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        max="100"
                        placeholder="0.00"
                        value={pctInputs[m.id] ?? ""}
                        onChange={(e) => onPctChange(m.id, e.target.value)}
                        className="h-8 w-20 font-mono-num text-xs"
                      />
                      <span className="text-xs text-[var(--text-muted)]">%</span>
                    </div>
                  )}
                  {checked && splitType === "SHARES" && (
                    <div className="flex items-center gap-1">
                      <Input
                        type="number"
                        step="0.5"
                        min="0"
                        placeholder="1"
                        value={shareInputs[m.id] ?? "1"}
                        onChange={(e) => onShareChange(m.id, e.target.value)}
                        className="h-8 w-20 font-mono-num text-xs"
                      />
                      <span className="text-xs text-[var(--text-muted)]">x</span>
                    </div>
                  )}

                  <span className="w-20 text-right font-mono-num text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                    {checked && previewShare != null
                      ? formatCurrency(previewShare, baseCurrency)
                      : "—"}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {liveSplitPreview.error ? (
          <div className="flex items-center gap-1.5 text-xs text-rose-500 dark:text-rose-400">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>{liveSplitPreview.error}</span>
          </div>
        ) : parsedAmounts && liveSplitPreview.splits ? (
          <div className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            <span>
              Exact total verified:{" "}
              {formatCurrency(parsedAmounts.baseMinor, baseCurrency)} across{" "}
              {selectedMembersCount} member(s)
            </span>
          </div>
        ) : null}
      </div>
    </>
  );
}
