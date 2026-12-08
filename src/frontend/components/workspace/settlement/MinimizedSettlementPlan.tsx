"use client";

import { ArrowRight, Check, CheckCircle2, QrCode, RotateCcw } from "lucide-react";
import type {
  SettlementPaymentDTO,
  SuggestedTransferDTO,
  SupportedCurrency,
  TripMemberDTO,
} from "@/contracts/types";
import { formatCurrency } from "@/domain/currency";
import type { EvaluatedTripPermissions } from "@/domain/permissions";
import { formatShortDateTime } from "@/frontend/lib/format";
import { Button, Card } from "../../ui/Primitives";

export function MinimizedSettlementPlan({
  suggestedSettlements,
  recordedSettlements,
  baseCurrency,
  timezone,
  memberMap,
  permissions,
  busyKey,
  onOpenUpiQr,
  onMarkPaid,
  onVoidPayment,
}: {
  suggestedSettlements: SuggestedTransferDTO[];
  recordedSettlements: SettlementPaymentDTO[];
  baseCurrency: SupportedCurrency;
  timezone: string;
  memberMap: Map<string, TripMemberDTO>;
  permissions: EvaluatedTripPermissions;
  busyKey: string | null;
  onOpenUpiQr: (tx: SuggestedTransferDTO) => void;
  onMarkPaid: (tx: SuggestedTransferDTO) => void;
  onVoidPayment: (paymentId: string) => void;
}) {
  return (
    <Card className="p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold">Minimized Settlement Plan</h3>
          <p className="text-xs text-[var(--text-muted)]">
            Circular debts simplified automatically using exact subgroup
            cancellation + greedy matching.
          </p>
        </div>
      </div>

      {suggestedSettlements.length === 0 ? (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="h-5 w-5 shrink-0" />
          <span>Everyone is completely settled up! Zero transfers needed.</span>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {suggestedSettlements.map((tx) => {
            const from = memberMap.get(tx.fromMemberId);
            const to = memberMap.get(tx.toMemberId);
            const key = `${tx.fromMemberId}-${tx.toMemberId}-${tx.amountMinor}`;
            const isPaying = busyKey === `pay-${key}`;

            return (
              <div
                key={key}
                className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 p-4"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <span className="text-rose-600 dark:text-rose-400">
                      {from?.displayName ?? "Member"}
                    </span>
                    <ArrowRight className="h-4 w-4 text-[var(--text-muted)]" />
                    <span className="text-emerald-600 dark:text-emerald-400">
                      {to?.displayName ?? "Member"}
                    </span>
                  </div>
                  <div className="text-lg font-bold font-mono-num">
                    {formatCurrency(tx.amountMinor, baseCurrency)}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 no-print">
                  {baseCurrency === "INR" && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => onOpenUpiQr(tx)}
                    >
                      <QrCode className="h-3.5 w-3.5 text-cyan-500 dark:text-cyan-400" />
                      UPI Pay / QR
                    </Button>
                  )}
                  {permissions.canRecordSettlement(tx) ? (
                    <Button
                      size="sm"
                      variant="emerald"
                      disabled={isPaying}
                      onClick={() => onMarkPaid(tx)}
                    >
                      <Check className="h-3.5 w-3.5" />
                      {isPaying ? "Recording..." : "Mark Paid"}
                    </Button>
                  ) : (
                    <span className="text-[11px] text-[var(--text-muted)]">
                      Only involved parties or Admin can mark paid
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {recordedSettlements.length > 0 && (
        <div className="mt-5 border-t border-[var(--border-subtle)] pt-4">
          <h4 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Recorded Settlements
          </h4>
          <div className="space-y-2">
            {recordedSettlements.map((p) => (
              <div
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/8 px-3.5 py-2 text-xs"
              >
                <div>
                  <strong>{memberMap.get(p.fromMemberId)?.displayName}</strong>{" "}
                  paid{" "}
                  <strong>{memberMap.get(p.toMemberId)?.displayName}</strong>{" "}
                  <span className="font-mono-num font-semibold text-emerald-600 dark:text-emerald-400">
                    {formatCurrency(p.amountMinor, baseCurrency)}
                  </span>{" "}
                  <span className="text-[var(--text-muted)]">
                    ·{" "}
                    {formatShortDateTime(p.paidAt, timezone, {
                      includeTime: false,
                      includeYear: true,
                    })}
                  </span>
                </div>
                {permissions.canVoidSettlement(p) && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busyKey === `void-${p.id}`}
                    onClick={() => onVoidPayment(p.id)}
                    className="no-print h-7 px-2 text-rose-500 dark:text-rose-400"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Undo
                  </Button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}
