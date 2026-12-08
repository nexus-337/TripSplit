"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import type {
  PersonalSettlementSummaryDTO,
  SuggestedTransferDTO,
  TripMemberDTO,
} from "@/contracts/types";
import { formatCurrency } from "@/domain/currency";
import { useTripWorkspace } from "@/frontend/lib/TripWorkspaceContext";
import { Modal } from "../../ui/Primitives";
import { SettleTransferRow } from "./SettleTransferRow";

function SettleUpBody({
  personalSummary,
  directSummary,
  hasTransitiveOffsets,
  memberMap,
  busyKey,
  onMarkPaid,
}: {
  personalSummary: PersonalSettlementSummaryDTO;
  directSummary: PersonalSettlementSummaryDTO;
  hasTransitiveOffsets: boolean;
  memberMap: Map<string, TripMemberDTO>;
  busyKey: string | null;
  onMarkPaid: (tx: SuggestedTransferDTO) => Promise<void>;
}) {
  const { workspace, permissions } = useTripWorkspace();
  const { trip } = workspace;

  const [mode, setMode] = useState<"DIRECT" | "SIMPLIFIED">("SIMPLIFIED");
  const [inlineQrKey, setInlineQrKey] = useState<string | null>(null);
  const [inlineQrUrl, setInlineQrUrl] = useState<string | null>(null);

  const outgoingSuggested = personalSummary.toGiveTransfers;
  const activeTransfers =
    mode === "DIRECT" ? directSummary.toGiveTransfers : outgoingSuggested;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5">
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => {
              setMode("SIMPLIFIED");
              setInlineQrKey(null);
            }}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
              mode === "SIMPLIFIED"
                ? "bg-cyan-500 text-slate-950 font-semibold"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            Minimized Transfers ({outgoingSuggested.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("DIRECT");
              setInlineQrKey(null);
            }}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
              mode === "DIRECT"
                ? "bg-cyan-500 text-slate-950 font-semibold"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            Net Per Person ({directSummary.toGiveTransfers.length})
          </button>
        </div>

        <div className="text-xs text-[var(--text-muted)] px-1">
          {mode === "DIRECT" ? (
            <span>
              Direct total:{" "}
              <strong className="font-mono-num text-rose-600 dark:text-rose-400">
                {formatCurrency(directSummary.totalToGiveMinor, trip.baseCurrency)}
              </strong>
            </span>
          ) : (
            <span>
              Total to give:{" "}
              <strong className="font-mono-num text-rose-600 dark:text-rose-400">
                {formatCurrency(
                  personalSummary.totalToGiveMinor,
                  trip.baseCurrency,
                )}
              </strong>
            </span>
          )}
        </div>
      </div>

      {mode === "DIRECT" && hasTransitiveOffsets && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500 dark:text-amber-400" />
          <div>
            {personalSummary.overallNetMinor >= 0 ? (
              <span>
                You are already{" "}
                <strong>
                  {personalSummary.overallNetMinor === 0
                    ? "completely settled up"
                    : `net owed +${formatCurrency(personalSummary.overallNetMinor, trip.baseCurrency)}`}
                </strong>{" "}
                in the group plan due to transitive/simplified settlements.
                Direct pairwise payouts are disabled so you don&apos;t
                double-pay.
              </span>
            ) : (
              <span>
                Transitive group debts exist: your true net amount to pay is{" "}
                <strong>
                  {formatCurrency(
                    Math.abs(personalSummary.overallNetMinor),
                    trip.baseCurrency,
                  )}
                </strong>{" "}
                (see <strong>Minimized Transfers</strong>) rather than{" "}
                {formatCurrency(
                  directSummary.totalToGiveMinor,
                  trip.baseCurrency,
                )}
                .
              </span>
            )}
          </div>
        </div>
      )}

      {activeTransfers.length === 0 ? (
        <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/8 p-6 text-center">
          <CheckCircle2 className="mx-auto mb-2 h-8 w-8 text-emerald-500 dark:text-emerald-400" />
          <div className="text-sm font-semibold text-emerald-700 dark:text-emerald-300">
            {mode === "DIRECT"
              ? "You have no pending payouts!"
              : "No simplified outgoing transfers needed!"}
          </div>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            {personalSummary.toReceiveTransfers.length > 0
              ? `Other members owe you ${formatCurrency(personalSummary.totalToReceiveMinor, trip.baseCurrency)} in total.`
              : "All expenses and settlements involving you are balanced."}
          </p>
        </div>
      ) : (
        <div className="space-y-3 max-h-[28rem] overflow-y-auto pr-1">
          {activeTransfers.map((tx) => {
            const payKey = `pay-${tx.fromMemberId}-${tx.toMemberId}-${tx.amountMinor}`;
            const blockedDirectSettled =
              mode === "DIRECT" && personalSummary.overallNetMinor >= 0;
            return (
              <SettleTransferRow
                key={`${mode}-${tx.fromMemberId}-${tx.toMemberId}-${tx.amountMinor}`}
                transfer={tx}
                recipient={memberMap.get(tx.toMemberId)}
                mode={mode}
                blockedDirectSettled={blockedDirectSettled}
                canPay={permissions.canRecordSettlement(tx) && !blockedDirectSettled}
                isPaying={busyKey === payKey}
                inlineQrKey={inlineQrKey}
                inlineQrUrl={inlineQrUrl}
                onSetInlineQr={(k, url) => {
                  setInlineQrKey(k);
                  setInlineQrUrl(url);
                }}
                onMarkPaid={onMarkPaid}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

export function SettleUpModal({
  open,
  personalSummary,
  directSummary,
  hasTransitiveOffsets,
  memberMap,
  busyKey,
  onMarkPaid,
  onClose,
}: {
  open: boolean;
  personalSummary: PersonalSettlementSummaryDTO | null;
  directSummary: PersonalSettlementSummaryDTO | null;
  hasTransitiveOffsets: boolean;
  memberMap: Map<string, TripMemberDTO>;
  busyKey: string | null;
  onMarkPaid: (tx: SuggestedTransferDTO) => Promise<void>;
  onClose: () => void;
}) {
  const { workspace } = useTripWorkspace();
  const { currentMember } = workspace;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Settle Up Your Balances"
      subtitle={
        currentMember
          ? `Pay people owed by ${currentMember.displayName} via UPI, bank transfer, or cash`
          : undefined
      }
      maxWidth="max-w-xl"
    >
      {open && currentMember && personalSummary && directSummary && (
        <SettleUpBody
          personalSummary={personalSummary}
          directSummary={directSummary}
          hasTransitiveOffsets={hasTransitiveOffsets}
          memberMap={memberMap}
          busyKey={busyKey}
          onMarkPaid={onMarkPaid}
        />
      )}
    </Modal>
  );
}
