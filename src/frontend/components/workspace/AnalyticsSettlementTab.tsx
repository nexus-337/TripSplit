"use client";

import { useMemo, useState } from "react";
import QRCode from "qrcode";
import type { SuggestedTransferDTO } from "@/contracts/types";
import { formatCurrency } from "@/domain/currency";
import {
  computeDirectPairwiseBalances,
  computeSimplifiedPersonalSummary,
  computeTripAnalytics,
} from "@/domain/finance";
import { apiClient } from "@/frontend/lib/api-client";
import { useTripWorkspace } from "@/frontend/lib/TripWorkspaceContext";
import { useCopyToClipboard } from "@/frontend/hooks/useCopyToClipboard";
import { useTripMutation } from "@/frontend/hooks/useTripMutation";
import { Card } from "../ui/Primitives";
import { AnalyticsChartsGrid } from "./settlement/AnalyticsChartsGrid";
import { MinimizedSettlementPlan } from "./settlement/MinimizedSettlementPlan";
import { PersonalActivityFeed } from "./settlement/PersonalActivityFeed";
import { PersonalBalanceSummaryCard } from "./settlement/PersonalBalanceSummaryCard";
import { SettlementHeaderBanner } from "./settlement/SettlementHeaderBanner";
import { SettleUpModal } from "./settlement/SettleUpModal";
import { buildUpiPayLink } from "./settlement/upi";
import { UpiQrModal, type UpiQrModalState } from "./settlement/UpiQrModal";
import { buildWhatsAppSummary } from "./settlement/whatsappSummary";

export function AnalyticsSettlementTab() {
  const { workspace, permissions, notify } = useTripWorkspace();
  const { busyKey, runMutation } = useTripMutation();
  const { copied: copiedSummary, copy: copyText } = useCopyToClipboard();

  const {
    trip,
    members,
    stops,
    expenses,
    settlementPayments,
    categoryBudgets,
    activityLogs,
    currentMember,
  } = workspace;

  const analytics = useMemo(
    () =>
      computeTripAnalytics({
        trip,
        members,
        stops,
        expenses,
        settlementPayments,
        categoryBudgets,
      }),
    [trip, members, stops, expenses, settlementPayments, categoryBudgets],
  );

  const directSummary = useMemo(() => {
    if (!currentMember) return null;
    return computeDirectPairwiseBalances({
      forMemberId: currentMember.id,
      members,
      expenses,
      settlementPayments,
    });
  }, [currentMember, members, expenses, settlementPayments]);

  const personalSummary = useMemo(() => {
    if (!currentMember) return null;
    return computeSimplifiedPersonalSummary({
      forMemberId: currentMember.id,
      balances: workspace.balances,
      suggestedSettlements: analytics.suggestedSettlements,
    });
  }, [currentMember, workspace.balances, analytics.suggestedSettlements]);

  const hasTransitiveOffsets = Boolean(
    directSummary &&
      personalSummary &&
      (directSummary.totalToGiveMinor > personalSummary.totalToGiveMinor ||
        (directSummary.overallNetMinor >= 0 &&
          directSummary.toGiveTransfers.length > 0)),
  );

  const memberMap = useMemo(
    () => new Map(members.map((m) => [m.id, m])),
    [members],
  );

  const [settleModalOpen, setSettleModalOpen] = useState(false);
  const [qrState, setQrState] = useState<UpiQrModalState | null>(null);

  async function handleToggleClose() {
    await runMutation({
      key: "toggle-close",
      action: () =>
        trip.status === "ACTIVE"
          ? apiClient.closeTrip(trip.id)
          : apiClient.reopenTrip(trip.id),
      successMessage: (next) =>
        next.trip.status === "CLOSED"
          ? "Trip closed — final settlement locked in!"
          : "Trip reopened for live edits.",
      errorFallback: "Could not change trip status",
    });
  }

  async function handleMarkPaid(tx: SuggestedTransferDTO) {
    const txKey = `${tx.fromMemberId}-${tx.toMemberId}-${tx.amountMinor}`;
    await runMutation({
      key: `pay-${txKey}`,
      action: () =>
        apiClient.recordSettlement(trip.id, {
          fromMemberId: tx.fromMemberId,
          toMemberId: tx.toMemberId,
          amountMinor: tx.amountMinor,
          note: "Settled via TripSplit",
          idempotencyKey: `v${trip.eventVersion}-${txKey}`,
        }),
      successMessage: "Settlement recorded! Balances updated.",
      errorFallback: "Failed to record settlement",
    });
  }

  async function handleVoidPayment(paymentId: string) {
    await runMutation({
      key: `void-${paymentId}`,
      action: () => apiClient.voidSettlement(trip.id, paymentId),
      successMessage: "Settlement record undone.",
      errorFallback: "Failed to undo settlement",
    });
  }

  async function handleOpenUpiQr(tx: SuggestedTransferDTO) {
    const recipient = memberMap.get(tx.toMemberId);
    const initialUpiId = recipient?.upiId ?? "";
    let initialQrDataUrl: string | null = null;

    if (initialUpiId) {
      try {
        const uri = buildUpiPayLink({
          tripName: trip.name,
          baseCurrency: trip.baseCurrency,
          recipientName: recipient?.displayName ?? "Trip Member",
          upiId: initialUpiId,
          amountMinor: tx.amountMinor,
        });
        initialQrDataUrl = await QRCode.toDataURL(uri, {
          width: 240,
          margin: 2,
          color: { dark: "#0f172a", light: "#ffffff" },
        });
      } catch {
        initialQrDataUrl = null;
      }
    }

    setQrState({ transfer: tx, initialUpiId, initialQrDataUrl });
  }

  async function handleCopySummary() {
    const summaryText = buildWhatsAppSummary({ trip, analytics, memberMap });
    await copyText(summaryText, {
      onFallback: () => notify("Could not access clipboard", "error"),
    });
  }

  return (
    <div className="space-y-6">
      <SettlementHeaderBanner
        trip={trip}
        canToggleTripStatus={permissions.canToggleTripStatus}
        closing={busyKey === "toggle-close"}
        copiedSummary={copiedSummary}
        onCopySummary={handleCopySummary}
        onToggleClose={handleToggleClose}
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <Card className="p-4">
          <div className="text-xs text-[var(--text-muted)]">Total Trip Cost</div>
          <div className="mt-1 text-2xl font-bold font-mono-num">
            {formatCurrency(analytics.totalCostMinor, trip.baseCurrency)}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[var(--text-muted)]">Expenses Logged</div>
          <div className="mt-1 text-2xl font-bold font-mono-num">
            {analytics.expenseCount}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[var(--text-muted)]">
            Transfers Needed
          </div>
          <div className="mt-1 text-2xl font-bold font-mono-num text-cyan-600 dark:text-cyan-400">
            {analytics.suggestedSettlements.length}
          </div>
        </Card>
      </div>

      {currentMember && personalSummary && (
        <PersonalBalanceSummaryCard
          currentMember={currentMember}
          personalSummary={personalSummary}
          baseCurrency={trip.baseCurrency}
          memberMap={memberMap}
          onOpenSettleUp={() => setSettleModalOpen(true)}
        />
      )}

      <MinimizedSettlementPlan
        suggestedSettlements={analytics.suggestedSettlements}
        recordedSettlements={analytics.recordedSettlements}
        baseCurrency={trip.baseCurrency}
        timezone={trip.timezone}
        memberMap={memberMap}
        permissions={permissions}
        busyKey={busyKey}
        onOpenUpiQr={handleOpenUpiQr}
        onMarkPaid={handleMarkPaid}
        onVoidPayment={handleVoidPayment}
      />

      {currentMember && (
        <PersonalActivityFeed
          currentMember={currentMember}
          baseCurrency={trip.baseCurrency}
          timezone={trip.timezone}
          members={members}
          expenses={expenses}
          settlementPayments={settlementPayments}
          activityLogs={activityLogs}
        />
      )}

      <AnalyticsChartsGrid
        analytics={analytics}
        baseCurrency={trip.baseCurrency}
        timezone={trip.timezone}
      />

      <UpiQrModal
        state={qrState}
        tripName={trip.name}
        baseCurrency={trip.baseCurrency}
        memberMap={memberMap}
        onClose={() => setQrState(null)}
      />

      <SettleUpModal
        open={settleModalOpen}
        personalSummary={personalSummary}
        directSummary={directSummary}
        hasTransitiveOffsets={hasTransitiveOffsets}
        memberMap={memberMap}
        busyKey={busyKey}
        onMarkPaid={handleMarkPaid}
        onClose={() => setSettleModalOpen(false)}
      />
    </div>
  );
}
