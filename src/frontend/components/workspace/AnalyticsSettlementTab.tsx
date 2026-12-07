"use client";

import { useMemo, useState } from "react";
import QRCode from "qrcode";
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
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  HandCoins,
  Lock,
  Printer,
  QrCode,
  Receipt,
  RotateCcw,
  Unlock,
  Wallet,
} from "lucide-react";
import type {
  ActivityLogMetadata,
  SuggestedTransferDTO,
  TripWorkspaceDTO,
} from "@/contracts/types";
import {
  formatCurrency,
  minorToMajorNumber,
  minorToMajorString,
} from "@/domain/currency";
import {
  computeDirectPairwiseBalances,
  computeSimplifiedPersonalSummary,
  computeTripAnalytics,
} from "@/domain/finance";
import { evaluateTripPermissions } from "@/domain/permissions";
import { apiClient, broadcastTripUpdate } from "@/frontend/lib/api-client";
import { CATEGORY_META } from "../TravelModeBadge";
import { Badge, Button, Card, Input, Modal } from "../ui/Primitives";

interface PersonalActivityEntry {
  id: string;
  kind: "EXPENSE" | "SETTLEMENT";
  badgeLabel: string;
  badgeTone: "cyan" | "emerald" | "rose" | "amber" | "indigo" | "neutral";
  title: string;
  subtitle: string;
  actorText: string;
  personalAmountLabel: string | null;
  personalAmountTone: "emerald" | "rose" | "amber" | "neutral";
  totalMinor: number | null;
  timestampIso: string;
}

function formatActivityTimestamp(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  });
}

export function AnalyticsSettlementTab({
  workspace,
  onWorkspaceUpdated,
  onNotify,
}: {
  workspace: TripWorkspaceDTO;
  onWorkspaceUpdated: (next: TripWorkspaceDTO) => void;
  onNotify: (msg: string, tone?: "info" | "error") => void;
}) {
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
  const perms = evaluateTripPermissions({
    tripStatus: trip.status,
    preset: trip.permissionPreset,
    policy: trip.permissionsPolicy,
    member: currentMember,
  });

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

  const outgoingSuggested = personalSummary?.toGiveTransfers ?? [];
  const incomingSuggested = personalSummary?.toReceiveTransfers ?? [];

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
  const [closing, setClosing] = useState(false);
  const [payingKey, setPayingKey] = useState<string | null>(null);
  const [voidingId, setVoidingId] = useState<string | null>(null);
  const [copiedSummary, setCopiedSummary] = useState(false);

  // Settle Up modal state (default to simplified plan to avoid phantom pairwise double-payments)
  const [settleModalOpen, setSettleModalOpen] = useState(false);
  const [settlePlanMode, setSettlePlanMode] = useState<"DIRECT" | "SIMPLIFIED">(
    "SIMPLIFIED",
  );
  const [copiedUpiMemberId, setCopiedUpiMemberId] = useState<string | null>(null);
  const [customUpiByMember, setCustomUpiByMember] = useState<
    Record<string, string>
  >({});
  const [savingUpiMemberId, setSavingUpiMemberId] = useState<string | null>(null);
  const [inlineQrKey, setInlineQrKey] = useState<string | null>(null);
  const [inlineQrUrl, setInlineQrUrl] = useState<string | null>(null);

  // Personal Activity Log filter state
  const [activityFilter, setActivityFilter] = useState<
    "ALL" | "EXPENSE" | "SETTLEMENT"
  >("ALL");

  // UPI QR Modal state
  const [qrTransfer, setQrTransfer] = useState<SuggestedTransferDTO | null>(null);
  const [qrUpiId, setQrUpiId] = useState("");
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);

  const nonZeroCategories = analytics.categoryBreakdown.filter(
    (c) => c.totalMinor > 0 || c.budgetLimitMinor !== null,
  );

  const pieData = analytics.categoryBreakdown
    .filter((c) => c.totalMinor > 0)
    .map((c) => ({
      name: CATEGORY_META[c.category].label,
      value: minorToMajorNumber(c.totalMinor, trip.baseCurrency),
      color: CATEGORY_META[c.category].color,
      rawMinor: c.totalMinor,
    }));

  const dayData = analytics.dayWiseTrend.map((d) => ({
    label: d.label,
    Daily: minorToMajorNumber(d.totalMinor, trip.baseCurrency),
    Cumulative: minorToMajorNumber(d.cumulativeMinor, trip.baseCurrency),
  }));

  const paidVsConsumedData = analytics.memberBreakdown.map((m) => ({
    name: m.displayName,
    Paid: minorToMajorNumber(m.paidMinor, trip.baseCurrency),
    Consumed: minorToMajorNumber(m.consumedMinor, trip.baseCurrency),
  }));

  async function handleToggleClose() {
    setClosing(true);
    try {
      const next =
        trip.status === "ACTIVE"
          ? await apiClient.closeTrip(trip.id)
          : await apiClient.reopenTrip(trip.id);
      broadcastTripUpdate(trip.id, next.trip.eventVersion);
      onWorkspaceUpdated(next);
      onNotify(
        next.trip.status === "CLOSED"
          ? "Trip closed — final settlement locked in!"
          : "Trip reopened for live edits.",
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Could not change trip status",
        "error",
      );
    } finally {
      setClosing(false);
    }
  }

  async function handleMarkPaid(tx: SuggestedTransferDTO) {
    const key = `${tx.fromMemberId}-${tx.toMemberId}-${tx.amountMinor}`;
    setPayingKey(key);
    try {
      const next = await apiClient.recordSettlement(trip.id, {
        fromMemberId: tx.fromMemberId,
        toMemberId: tx.toMemberId,
        amountMinor: tx.amountMinor,
        note: "Settled via TripSplit",
        idempotencyKey: `v${trip.eventVersion}-${key}`,
      });
      broadcastTripUpdate(trip.id, next.trip.eventVersion);
      onWorkspaceUpdated(next);
      onNotify("Settlement recorded! Balances updated.");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to record settlement",
        "error",
      );
    } finally {
      setPayingKey(null);
    }
  }

  async function handleUndoPayment(paymentId: string) {
    setVoidingId(paymentId);
    try {
      const next = await apiClient.voidSettlement(trip.id, paymentId);
      broadcastTripUpdate(trip.id, next.trip.eventVersion);
      onWorkspaceUpdated(next);
      onNotify("Settlement record undone.");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to undo settlement",
        "error",
      );
    } finally {
      setVoidingId(null);
    }
  }

  function buildUpiPayLink(toMemberId: string, upiId: string, amountMinor: number): string {
    const recipientName = memberMap.get(toMemberId)?.displayName ?? "Trip Member";
    return `upi://pay?pa=${encodeURIComponent(upiId.trim())}&pn=${encodeURIComponent(recipientName)}&am=${minorToMajorString(amountMinor, trip.baseCurrency)}&cu=${trip.baseCurrency}&tn=${encodeURIComponent(`TripSplit: ${trip.name}`)}`;
  }

  async function handleCopyUpiId(memberId: string, upiId: string) {
    try {
      await navigator.clipboard.writeText(upiId.trim());
      setCopiedUpiMemberId(memberId);
      onNotify(`Copied UPI ID: ${upiId.trim()}`);
      setTimeout(() => {
        setCopiedUpiMemberId((curr) => (curr === memberId ? null : curr));
      }, 2000);
    } catch {
      onNotify("Could not copy UPI ID to clipboard", "error");
    }
  }

  async function handleSaveRecipientUpi(recipientId: string, rawUpiId: string) {
    const cleaned = rawUpiId.trim();
    setSavingUpiMemberId(recipientId);
    try {
      const next = await apiClient.updateMember(trip.id, recipientId, {
        upiId: cleaned || null,
      });
      broadcastTripUpdate(trip.id, next.trip.eventVersion);
      onWorkspaceUpdated(next);
      onNotify(
        cleaned ? "Saved UPI ID for future settlements." : "Cleared saved UPI ID.",
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Could not save UPI ID",
        "error",
      );
    } finally {
      setSavingUpiMemberId(null);
    }
  }

  async function handleToggleInlineQr(
    key: string,
    toMemberId: string,
    upiId: string,
    amountMinor: number,
  ) {
    if (inlineQrKey === key) {
      setInlineQrKey(null);
      setInlineQrUrl(null);
      return;
    }
    const cleaned = upiId.trim();
    if (!cleaned) {
      onNotify("Enter or save a UPI ID first to generate a QR code.", "error");
      return;
    }
    try {
      const uri = buildUpiPayLink(toMemberId, cleaned, amountMinor);
      const dataUrl = await QRCode.toDataURL(uri, {
        width: 200,
        margin: 2,
        color: { dark: "#070b12", light: "#ffffff" },
      });
      setInlineQrKey(key);
      setInlineQrUrl(dataUrl);
    } catch {
      onNotify("Failed to generate UPI QR code", "error");
    }
  }

  const personalActivities = useMemo<PersonalActivityEntry[]>(() => {
    if (!currentMember) return [];
    const me = currentMember.id;
    const myName = (memberId: string) =>
      memberId === me ? "You" : memberMap.get(memberId)?.displayName ?? "Member";

    const entries: PersonalActivityEntry[] = [];
    const coveredExpenseIds = new Set<string>();
    const coveredPaymentIds = new Set<string>();
    const activeExpenseById = new Map(expenses.map((e) => [e.id, e]));

    for (const log of activityLogs) {
      const meta: ActivityLogMetadata | null = log.metadata;
      const isInvolvedByList = Boolean(log.involvedMemberIds?.includes(me));
      const actorLabel = log.actorMemberId
        ? myName(log.actorMemberId)
        : log.actorName || "Member";

      if (meta && meta.kind === "EXPENSE" && meta.expenseId) {
        coveredExpenseIds.add(meta.expenseId);
        const splitMap = meta.splitByMember ?? {};
        const myShare = splitMap[me] ?? 0;
        const activeExp = activeExpenseById.get(meta.expenseId);
        const originalCreatorId =
          meta.event === "CREATED"
            ? log.actorMemberId
            : activeExp?.createdByMemberId ?? null;
        const paidByMemberId = meta.paidByMemberId ?? "";
        const isInvolved =
          isInvolvedByList ||
          log.actorMemberId === me ||
          paidByMemberId === me ||
          originalCreatorId === me ||
          me in splitMap;
        if (!isInvolved) continue;

        const paidByMe = paidByMemberId === me;
        const amountMinor = meta.amountMinor ?? activeExp?.amountMinor ?? 0;
        const netImpact = (paidByMe ? amountMinor : 0) - myShare;
        const payerLabel = paidByMe
          ? "You"
          : (paidByMemberId ? memberMap.get(paidByMemberId)?.displayName : undefined) ??
            meta.paidByName ??
            "Member";

        let badgeLabel = "Expense Added";
        let badgeTone: PersonalActivityEntry["badgeTone"] = "cyan";
        if (meta.event === "UPDATED") {
          badgeLabel = "Expense Edited";
          badgeTone = "indigo";
        } else if (meta.event === "DELETED") {
          badgeLabel = "Expense Deleted";
          badgeTone = "rose";
        }

        let personalAmountLabel: string | null = null;
        let personalAmountTone: PersonalActivityEntry["personalAmountTone"] = "neutral";
        if (meta.event === "DELETED") {
          personalAmountLabel = `Removed (${formatCurrency(amountMinor, trip.baseCurrency)})`;
          personalAmountTone = "neutral";
        } else if (netImpact > 0) {
          personalAmountLabel = `Owed to you +${formatCurrency(netImpact, trip.baseCurrency)}`;
          personalAmountTone = "emerald";
        } else if (netImpact < 0) {
          personalAmountLabel = `You owe ${formatCurrency(Math.abs(netImpact), trip.baseCurrency)}`;
          personalAmountTone = "rose";
        } else if (myShare > 0) {
          personalAmountLabel = `Settled own share (${formatCurrency(myShare, trip.baseCurrency)})`;
        } else {
          personalAmountLabel = "No share for you";
        }

        const shareNote =
          myShare > 0
            ? `Your share: ${formatCurrency(myShare, trip.baseCurrency)}`
            : "Not in split";

        const actionVerb =
          meta.event === "CREATED"
            ? "Created"
            : meta.event === "UPDATED"
              ? "Updated"
              : "Deleted";
        const creatorSuffix =
          meta.event !== "CREATED" &&
          originalCreatorId &&
          originalCreatorId !== log.actorMemberId
            ? ` · Originally created by ${myName(originalCreatorId)}`
            : "";

        entries.push({
          id: log.id,
          kind: "EXPENSE",
          badgeLabel,
          badgeTone,
          title: meta.title ?? activeExp?.title ?? log.summary,
          subtitle: `Paid by ${payerLabel} · ${shareNote}`,
          actorText: `${actionVerb} by ${actorLabel}${creatorSuffix}`,
          personalAmountLabel,
          personalAmountTone,
          totalMinor: amountMinor,
          timestampIso: log.createdAt,
        });
        continue;
      }

      if (meta && meta.kind === "SETTLEMENT" && meta.paymentId) {
        coveredPaymentIds.add(meta.paymentId);
        const fromMemberId = meta.fromMemberId ?? "";
        const toMemberId = meta.toMemberId ?? "";
        const isInvolved =
          isInvolvedByList ||
          log.actorMemberId === me ||
          fromMemberId === me ||
          toMemberId === me;
        if (!isInvolved) continue;

        const isPaid = meta.event === "PAID";
        const fromMe = fromMemberId === me;
        const toMe = toMemberId === me;
        const fromName = fromMe
          ? "You"
          : (fromMemberId ? memberMap.get(fromMemberId)?.displayName : undefined) ??
            meta.fromName ??
            "Member";
        const toName = toMe
          ? "You"
          : (toMemberId ? memberMap.get(toMemberId)?.displayName : undefined) ??
            meta.toName ??
            "Member";
        const amountMinor = meta.amountMinor ?? 0;

        let title = `${fromName} → ${toName}`;
        if (fromMe) title = `You paid ${toName}`;
        else if (toMe) title = `${fromName} paid you`;

        let personalAmountLabel: string | null = formatCurrency(
          amountMinor,
          trip.baseCurrency,
        );
        let personalAmountTone: PersonalActivityEntry["personalAmountTone"] = "neutral";
        if (isPaid) {
          if (fromMe) {
            personalAmountLabel = `Paid out -${formatCurrency(amountMinor, trip.baseCurrency)}`;
            personalAmountTone = "emerald";
          } else if (toMe) {
            personalAmountLabel = `Received +${formatCurrency(amountMinor, trip.baseCurrency)}`;
            personalAmountTone = "emerald";
          }
        } else {
          personalAmountLabel = `Voided ${formatCurrency(amountMinor, trip.baseCurrency)}`;
          personalAmountTone = "amber";
        }

        entries.push({
          id: log.id,
          kind: "SETTLEMENT",
          badgeLabel: isPaid ? "Marked Paid" : "Payment Undone",
          badgeTone: isPaid ? "emerald" : "amber",
          title,
          subtitle: `${fromName} → ${toName}`,
          actorText: `${isPaid ? "Marked as paid" : "Undone"} by ${actorLabel}`,
          personalAmountLabel,
          personalAmountTone,
          totalMinor: amountMinor,
          timestampIso: log.createdAt,
        });
      }
    }

    // Backfill legacy expenses & settlements from pre-metadata rows
    for (const exp of expenses) {
      if (coveredExpenseIds.has(exp.id)) continue;
      const mySplit = exp.splits.find((s) => s.memberId === me);
      if (
        exp.createdByMemberId !== me &&
        exp.paidByMemberId !== me &&
        !mySplit
      ) {
        continue;
      }
      const myShare = mySplit?.shareAmountMinor ?? 0;
      const paidByMe = exp.paidByMemberId === me;
      const netImpact = (paidByMe ? exp.amountMinor : 0) - myShare;
      entries.push({
        id: `legacy-exp-${exp.id}`,
        kind: "EXPENSE",
        badgeLabel: "Expense Added",
        badgeTone: "cyan",
        title: exp.title,
        subtitle: `Paid by ${myName(exp.paidByMemberId)} · ${myShare > 0 ? `Your share: ${formatCurrency(myShare, trip.baseCurrency)}` : "Not in split"}`,
        actorText: `Created by ${myName(exp.createdByMemberId)}`,
        personalAmountLabel:
          netImpact > 0
            ? `Owed to you +${formatCurrency(netImpact, trip.baseCurrency)}`
            : netImpact < 0
              ? `You owe ${formatCurrency(Math.abs(netImpact), trip.baseCurrency)}`
              : myShare > 0
                ? `Settled own share`
                : "No share for you",
        personalAmountTone:
          netImpact > 0 ? "emerald" : netImpact < 0 ? "rose" : "neutral",
        totalMinor: exp.amountMinor,
        timestampIso: exp.createdAt,
      });
    }

    for (const p of settlementPayments) {
      if (coveredPaymentIds.has(p.id)) continue;
      if (
        p.fromMemberId !== me &&
        p.toMemberId !== me &&
        p.recordedByMemberId !== me
      ) {
        continue;
      }
      const fromMe = p.fromMemberId === me;
      const toMe = p.toMemberId === me;
      const fromName = myName(p.fromMemberId);
      const toName = myName(p.toMemberId);
      const isVoided = Boolean(p.voidedAt);
      entries.push({
        id: `legacy-pay-${p.id}`,
        kind: "SETTLEMENT",
        badgeLabel: isVoided ? "Payment Undone" : "Marked Paid",
        badgeTone: isVoided ? "amber" : "emerald",
        title: fromMe
          ? `You paid ${toName}`
          : toMe
            ? `${fromName} paid you`
            : `${fromName} → ${toName}`,
        subtitle: `${fromName} → ${toName}${p.note ? ` · ${p.note}` : ""}`,
        actorText: `Marked as paid by ${myName(p.recordedByMemberId)}`,
        personalAmountLabel: isVoided
          ? `Voided ${formatCurrency(p.amountMinor, trip.baseCurrency)}`
          : fromMe
            ? `Paid out -${formatCurrency(p.amountMinor, trip.baseCurrency)}`
            : toMe
              ? `Received +${formatCurrency(p.amountMinor, trip.baseCurrency)}`
              : formatCurrency(p.amountMinor, trip.baseCurrency),
        personalAmountTone: isVoided ? "amber" : "emerald",
        totalMinor: p.amountMinor,
        timestampIso: p.paidAt,
      });
    }

    entries.sort(
      (a, b) =>
        new Date(b.timestampIso).getTime() - new Date(a.timestampIso).getTime(),
    );
    return entries;
  }, [activityLogs, currentMember, expenses, memberMap, settlementPayments, trip.baseCurrency]);

  const filteredPersonalActivities = useMemo(() => {
    if (activityFilter === "ALL") return personalActivities;
    return personalActivities.filter((item) => item.kind === activityFilter);
  }, [activityFilter, personalActivities]);

  async function buildAndOpenUpiQr(tx: SuggestedTransferDTO) {
    const recipient = memberMap.get(tx.toMemberId);
    const initialUpi = recipient?.upiId ?? "";
    setQrTransfer(tx);
    setQrUpiId(initialUpi);
    if (initialUpi) {
      await refreshQrImage(tx, initialUpi);
    } else {
      setQrDataUrl(null);
    }
  }

  async function refreshQrImage(tx: SuggestedTransferDTO, upiAddress: string) {
    const recipientName = memberMap.get(tx.toMemberId)?.displayName ?? "TripMate";
    const amountStr = minorToMajorString(tx.amountMinor, trip.baseCurrency);
    const uri = `upi://pay?pa=${encodeURIComponent(upiAddress.trim())}&pn=${encodeURIComponent(recipientName)}&am=${amountStr}&cu=${trip.baseCurrency}&tn=${encodeURIComponent(`TripSplit: ${trip.name}`)}`;
    try {
      const dataUrl = await QRCode.toDataURL(uri, {
        width: 240,
        margin: 2,
        color: { dark: "#0f172a", light: "#ffffff" },
      });
      setQrDataUrl(dataUrl);
    } catch {
      setQrDataUrl(null);
    }
  }

  async function handleCopySummary() {
    const lines = [
      `*${trip.name}* (${trip.origin} -> ${trip.destination})`,
      `Status: ${trip.status} | Total Cost: ${formatCurrency(analytics.totalCostMinor, trip.baseCurrency)}`,
      ``,
      `*Per-Person Breakdown:*`,
      ...analytics.memberBreakdown.map(
        (m) =>
          `• ${m.displayName}: Paid ${formatCurrency(m.paidMinor, trip.baseCurrency)} | Share ${formatCurrency(m.consumedMinor, trip.baseCurrency)} | Net ${m.remainingBalanceMinor >= 0 ? "+" : ""}${formatCurrency(m.remainingBalanceMinor, trip.baseCurrency)}`,
      ),
      ``,
      `*Settlement Plan:*`,
      ...(analytics.suggestedSettlements.length === 0
        ? ["All settled up! No transfers needed."]
        : analytics.suggestedSettlements.map((tx) => {
            const from = memberMap.get(tx.fromMemberId)?.displayName ?? "Member";
            const to = memberMap.get(tx.toMemberId)?.displayName ?? "Member";
            return `• ${from} pays ${to}: ${formatCurrency(tx.amountMinor, trip.baseCurrency)}`;
          })),
    ];

    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 2000);
    } catch {
      onNotify("Could not access clipboard", "error");
    }
  }

  const upiUri =
    qrTransfer && qrUpiId.trim()
      ? `upi://pay?pa=${encodeURIComponent(qrUpiId.trim())}&pn=${encodeURIComponent(
          memberMap.get(qrTransfer.toMemberId)?.displayName ?? "TripMate",
        )}&am=${minorToMajorString(qrTransfer.amountMinor, trip.baseCurrency)}&cu=${trip.baseCurrency}&tn=${encodeURIComponent(`TripSplit: ${trip.name}`)}`
      : null;

  return (
    <div className="space-y-6">
      {/* Status & Actions Banner */}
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
          <Button size="sm" variant="secondary" onClick={handleCopySummary}>
            {copiedSummary ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                Copied Summary
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy WhatsApp Summary
              </>
            )}
          </Button>
          <a href={`/api/trips/${trip.id}/export`}>
            <Button size="sm" variant="secondary">
              <Download className="h-3.5 w-3.5" />
              CSV
            </Button>
          </a>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => window.print()}
          >
            <Printer className="h-3.5 w-3.5" />
            PDF / Print
          </Button>
          {perms.canEditTripSettings && (
            <Button
              size="sm"
              variant={trip.status === "ACTIVE" ? "emerald" : "secondary"}
              onClick={handleToggleClose}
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

      {/* Summary KPIs */}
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
          <div className="mt-1 text-2xl font-bold font-mono-num text-cyan-400">
            {analytics.suggestedSettlements.length}
          </div>
        </Card>
      </div>

      {/* Current User Settlement Summary & Settle Up Action */}
      {currentMember && personalSummary && (
        <Card className="p-5 border-cyan-500/30 bg-gradient-to-br from-cyan-500/8 via-[var(--bg-surface)] to-emerald-500/5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Wallet className="h-4 w-4 text-cyan-400" />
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
                    ? `Net Owed to You: +${formatCurrency(personalSummary.overallNetMinor, trip.baseCurrency)}`
                    : personalSummary.overallNetMinor < 0
                      ? `Net You Owe: ${formatCurrency(Math.abs(personalSummary.overallNetMinor), trip.baseCurrency)}`
                      : "All Settled Up"}
                </Badge>
              </div>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                Minimized net settlement summary across all shared expenses and recorded payments involving you.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant={
                  personalSummary.toGiveTransfers.length > 0
                    ? "emerald"
                    : "secondary"
                }
                onClick={() => {
                  setSettlePlanMode("SIMPLIFIED");
                  setInlineQrKey(null);
                  setInlineQrUrl(null);
                  setSettleModalOpen(true);
                }}
              >
                <HandCoins className="h-4 w-4" />
                {personalSummary.toGiveTransfers.length > 0
                  ? `Settle Up (${personalSummary.toGiveTransfers.length})`
                  : "Settle Up"}
              </Button>
            </div>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {/* Money To Give */}
            <div className="rounded-xl border border-rose-500/25 bg-rose-500/8 p-3.5">
              <div className="flex items-center justify-between text-xs text-rose-300">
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
              <div className="mt-1.5 text-2xl font-bold font-mono-num text-rose-400">
                {formatCurrency(
                  personalSummary.totalToGiveMinor,
                  trip.baseCurrency,
                )}
              </div>
              {personalSummary.toGiveTransfers.length > 0 ? (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {personalSummary.toGiveTransfers.map((tx) => (
                    <span
                      key={`give-${tx.toMemberId}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-500/25 bg-[var(--bg-surface)] px-2 py-0.5 text-[11px]"
                    >
                      <span>{memberMap.get(tx.toMemberId)?.displayName ?? "Member"}:</span>
                      <strong className="font-mono-num text-rose-300">
                        {formatCurrency(tx.amountMinor, trip.baseCurrency)}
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

            {/* Money To Receive */}
            <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/8 p-3.5">
              <div className="flex items-center justify-between text-xs text-emerald-300">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <ArrowDownLeft className="h-3.5 w-3.5" />
                  To Receive
                </span>
                <span className="font-mono-num text-[11px] opacity-80">
                  {personalSummary.toReceiveTransfers.length}{" "}
                  {personalSummary.toReceiveTransfers.length === 1
                    ? "person"
                    : "people"}
                </span>
              </div>
              <div className="mt-1.5 text-2xl font-bold font-mono-num text-emerald-400">
                {formatCurrency(
                  personalSummary.totalToReceiveMinor,
                  trip.baseCurrency,
                )}
              </div>
              {personalSummary.toReceiveTransfers.length > 0 ? (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {personalSummary.toReceiveTransfers.map((tx) => (
                    <span
                      key={`recv-${tx.fromMemberId}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/25 bg-[var(--bg-surface)] px-2 py-0.5 text-[11px]"
                    >
                      <span>{memberMap.get(tx.fromMemberId)?.displayName ?? "Member"}:</span>
                      <strong className="font-mono-num text-emerald-300">
                        {formatCurrency(tx.amountMinor, trip.baseCurrency)}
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

            {/* Overall Net Position */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
              <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                <span className="font-medium">Net Position</span>
                {incomingSuggested.length > 0 && (
                  <span className="text-[11px] text-cyan-400">
                    {incomingSuggested.length} simplified inflow
                    {incomingSuggested.length === 1 ? "" : "s"}
                  </span>
                )}
              </div>
              <div
                className={`mt-1.5 text-2xl font-bold font-mono-num ${
                  personalSummary.overallNetMinor > 0
                    ? "text-emerald-400"
                    : personalSummary.overallNetMinor < 0
                      ? "text-rose-400"
                      : "text-[var(--text-primary)]"
                }`}
              >
                {personalSummary.overallNetMinor > 0 ? "+" : ""}
                {formatCurrency(
                  personalSummary.overallNetMinor,
                  trip.baseCurrency,
                )}
              </div>
              <p className="mt-2 text-[11px] text-[var(--text-muted)]">
                To Receive ({formatCurrency(personalSummary.totalToReceiveMinor, trip.baseCurrency)}) minus To Give ({formatCurrency(personalSummary.totalToGiveMinor, trip.baseCurrency)}).
              </p>
            </div>
          </div>
        </Card>
      )}

      {/* Minimized Debt Settlement Plan */}
      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold">
              Minimized Settlement Plan
            </h3>
            <p className="text-xs text-[var(--text-muted)]">
              Circular debts simplified automatically using exact subgroup cancellation + greedy matching.
            </p>
          </div>
        </div>

        {analytics.suggestedSettlements.length === 0 ? (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-400">
            <CheckCircle2 className="h-5 w-5 shrink-0" />
            <span>Everyone is completely settled up! Zero transfers needed.</span>
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {analytics.suggestedSettlements.map((tx) => {
              const from = memberMap.get(tx.fromMemberId);
              const to = memberMap.get(tx.toMemberId);
              const key = `${tx.fromMemberId}-${tx.toMemberId}-${tx.amountMinor}`;

              return (
                <div
                  key={key}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 p-4"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <span className="text-rose-400">
                        {from?.displayName ?? "Member"}
                      </span>
                      <ArrowRight className="h-4 w-4 text-[var(--text-muted)]" />
                      <span className="text-emerald-400">
                        {to?.displayName ?? "Member"}
                      </span>
                    </div>
                    <div className="text-lg font-bold font-mono-num">
                      {formatCurrency(tx.amountMinor, trip.baseCurrency)}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 no-print">
                    {trip.baseCurrency === "INR" && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => buildAndOpenUpiQr(tx)}
                      >
                        <QrCode className="h-3.5 w-3.5 text-cyan-400" />
                        UPI Pay / QR
                      </Button>
                    )}
                    {perms.canRecordSettlement(tx) ? (
                      <Button
                        size="sm"
                        variant="emerald"
                        disabled={payingKey === key}
                        onClick={() => handleMarkPaid(tx)}
                      >
                        <Check className="h-3.5 w-3.5" />
                        {payingKey === key ? "Recording..." : "Mark Paid"}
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

        {/* Recorded Settlements */}
        {analytics.recordedSettlements.length > 0 && (
          <div className="mt-5 border-t border-[var(--border-subtle)] pt-4">
            <h4 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Recorded Settlements
            </h4>
            <div className="space-y-2">
              {analytics.recordedSettlements.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/8 px-3.5 py-2 text-xs"
                >
                  <div>
                    <strong>{memberMap.get(p.fromMemberId)?.displayName}</strong>{" "}
                    paid{" "}
                    <strong>{memberMap.get(p.toMemberId)?.displayName}</strong>{" "}
                    <span className="font-mono-num font-semibold text-emerald-400">
                      {formatCurrency(p.amountMinor, trip.baseCurrency)}
                    </span>{" "}
                    <span className="text-[var(--text-muted)]">
                      · {new Date(p.paidAt).toLocaleDateString("en-IN")}
                    </span>
                  </div>
                  {perms.canVoidSettlement(p) && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={voidingId === p.id}
                      onClick={() => handleUndoPayment(p.id)}
                      className="no-print h-7 px-2 text-rose-400"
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

      {/* Charts Grid */}
      {/* Personal Expense & Settlement Activity Log */}
      {currentMember && (
        <Card className="p-5">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-center gap-2">
                <Receipt className="h-4 w-4 text-cyan-400" />
                <h3 className="text-base font-semibold">
                  Your Personal Activity Log
                </h3>
                <Badge tone="neutral">{filteredPersonalActivities.length}</Badge>
              </div>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Expenses created, paid, or split with you — plus settlements paid or undone involving {currentMember.displayName}.
              </p>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: "ALL", label: `All (${personalActivities.length})` },
                  {
                    id: "EXPENSE",
                    label: `Expenses (${personalActivities.filter((a) => a.kind === "EXPENSE").length})`,
                  },
                  {
                    id: "SETTLEMENT",
                    label: `Settlements (${personalActivities.filter((a) => a.kind === "SETTLEMENT").length})`,
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActivityFilter(tab.id)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium cursor-pointer transition-colors ${
                    activityFilter === tab.id
                      ? "border-cyan-400 bg-cyan-500/15 text-cyan-300"
                      : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {filteredPersonalActivities.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-subtle)] py-8 text-center text-xs text-[var(--text-muted)]">
              No personal {activityFilter === "ALL" ? "expense or settlement" : activityFilter.toLowerCase()} activity involving {currentMember.displayName} yet.
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[28rem] overflow-y-auto pr-1">
              {filteredPersonalActivities.map((item) => (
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
                          (Bill: {formatCurrency(item.totalMinor, trip.baseCurrency)})
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[var(--text-secondary)]">
                      {item.subtitle}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                      <span>{item.actorText}</span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {formatActivityTimestamp(item.timestampIso, trip.timezone)}
                      </span>
                    </div>
                  </div>

                  {item.personalAmountLabel && (
                    <div className="shrink-0 sm:text-right">
                      <span
                        className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-xs font-semibold font-mono-num ${
                          item.personalAmountTone === "emerald"
                            ? "border-emerald-500/30 bg-emerald-500/12 text-emerald-300"
                            : item.personalAmountTone === "rose"
                              ? "border-rose-500/30 bg-rose-500/12 text-rose-300"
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
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Category Breakdown */}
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
                      `${trip.baseCurrency} ${val.toLocaleString()}`
                    }
                    contentStyle={{
                      backgroundColor: "#0f1623",
                      border: "1px solid rgba(148,163,184,0.2)",
                      borderRadius: "10px",
                      fontSize: "12px",
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: "11px" }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Category Budget Bars */}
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
                        {formatCurrency(c.totalMinor, trip.baseCurrency)}
                        {c.budgetLimitMinor
                          ? ` / ${formatCurrency(c.budgetLimitMinor, trip.baseCurrency)}`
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

        {/* Day-Wise Spending Trend */}
        <Card className="p-5">
          <h3 className="mb-1 text-sm font-semibold">Day-Wise Spending Trend</h3>
          <p className="mb-4 text-xs text-[var(--text-muted)]">
            Daily &amp; cumulative trip spend ({trip.timezone})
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
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#0f1623",
                      border: "1px solid rgba(148,163,184,0.2)",
                      borderRadius: "10px",
                      fontSize: "12px",
                    }}
                  />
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

      {/* Paid vs Consumed Chart + Member Ledger Table */}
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
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#0f1623",
                    border: "1px solid rgba(148,163,184,0.2)",
                    borderRadius: "10px",
                    fontSize: "12px",
                  }}
                />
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
                        <span className="text-[10px] text-amber-400">(Left)</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-num">
                      {formatCurrency(m.paidMinor, trip.baseCurrency)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-num">
                      {formatCurrency(m.consumedMinor, trip.baseCurrency)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-num text-[var(--text-muted)]">
                      {settledNet > 0 ? "+" : ""}
                      {formatCurrency(settledNet, trip.baseCurrency)}
                    </td>
                    <td
                      className={`py-2.5 pl-3 text-right font-mono-num font-bold ${
                        m.remainingBalanceMinor > 0
                          ? "text-emerald-400"
                          : m.remainingBalanceMinor < 0
                            ? "text-rose-400"
                            : "text-[var(--text-muted)]"
                      }`}
                    >
                      {m.remainingBalanceMinor > 0 ? "+" : ""}
                      {formatCurrency(
                        m.remainingBalanceMinor,
                        trip.baseCurrency,
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {/* UPI QR Modal */}
      <Modal
        open={Boolean(qrTransfer)}
        onClose={() => setQrTransfer(null)}
        title="UPI Settlement Pay & QR"
        subtitle={
          qrTransfer
            ? `${memberMap.get(qrTransfer.fromMemberId)?.displayName} → ${memberMap.get(qrTransfer.toMemberId)?.displayName} (${formatCurrency(qrTransfer.amountMinor, trip.baseCurrency)})`
            : undefined
        }
        maxWidth="max-w-sm"
      >
        {qrTransfer && (
          <div className="space-y-4 text-center">
            <div className="text-left">
              <label className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Recipient UPI ID
              </label>
              <div className="flex gap-2">
                <Input
                  placeholder="e.g. aman@okicici"
                  value={qrUpiId}
                  onChange={(e) => setQrUpiId(e.target.value)}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => refreshQrImage(qrTransfer, qrUpiId)}
                >
                  Generate
                </Button>
              </div>
            </div>

            {qrDataUrl ? (
              <div className="flex flex-col items-center gap-3">
                <div className="rounded-2xl bg-white p-3 shadow-md">
                  <img
                    src={qrDataUrl}
                    alt="UPI Payment QR Code"
                    className="h-48 w-48"
                  />
                </div>
                {upiUri && (
                  <a href={upiUri} className="w-full">
                    <Button className="w-full" variant="emerald">
                      Open in UPI App
                    </Button>
                  </a>
                )}
              </div>
            ) : (
              <p className="text-xs text-[var(--text-muted)] py-4">
                Enter the recipient&apos;s UPI ID above and click Generate to create a scannable QR code.
              </p>
            )}
          </div>
        )}
      </Modal>

      {/* Settle Up Modal */}
      <Modal
        open={settleModalOpen}
        onClose={() => {
          setSettleModalOpen(false);
          setInlineQrKey(null);
          setInlineQrUrl(null);
        }}
        title="Settle Up Your Balances"
        subtitle={
          currentMember
            ? `Pay people owed by ${currentMember.displayName} via UPI, bank transfer, or cash`
            : undefined
        }
        maxWidth="max-w-xl"
      >
        {currentMember && personalSummary && directSummary && (
          <div className="space-y-4">
            {/* Mode Switcher */}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5">
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setSettlePlanMode("SIMPLIFIED");
                    setInlineQrKey(null);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                    settlePlanMode === "SIMPLIFIED"
                      ? "bg-cyan-500 text-slate-950 font-semibold"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  Minimized Transfers ({outgoingSuggested.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSettlePlanMode("DIRECT");
                    setInlineQrKey(null);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                    settlePlanMode === "DIRECT"
                      ? "bg-cyan-500 text-slate-950 font-semibold"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  Net Per Person ({directSummary.toGiveTransfers.length})
                </button>
              </div>
              <div className="text-xs text-[var(--text-muted)] px-1">
                {settlePlanMode === "DIRECT" ? (
                  <span>
                    Direct total:{" "}
                    <strong className="font-mono-num text-rose-400">
                      {formatCurrency(
                        directSummary.totalToGiveMinor,
                        trip.baseCurrency,
                      )}
                    </strong>
                  </span>
                ) : (
                  <span>
                    Total to give:{" "}
                    <strong className="font-mono-num text-rose-400">
                      {formatCurrency(
                        personalSummary.totalToGiveMinor,
                        trip.baseCurrency,
                      )}
                    </strong>
                  </span>
                )}
              </div>
            </div>

            {settlePlanMode === "DIRECT" && hasTransitiveOffsets && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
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
                      Direct pairwise payouts are disabled so you don&apos;t double-pay.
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

            {(() => {
              const activeTransfers =
                settlePlanMode === "DIRECT"
                  ? directSummary.toGiveTransfers
                  : outgoingSuggested;

              if (activeTransfers.length === 0) {
                return (
                  <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/8 p-6 text-center">
                    <CheckCircle2 className="mx-auto mb-2 h-8 w-8 text-emerald-400" />
                    <div className="text-sm font-semibold text-emerald-300">
                      {settlePlanMode === "DIRECT"
                        ? "You have no pending payouts!"
                        : "No simplified outgoing transfers needed!"}
                    </div>
                    <p className="mt-1 text-xs text-[var(--text-muted)]">
                      {personalSummary.toReceiveTransfers.length > 0
                        ? `Other members owe you ${formatCurrency(personalSummary.totalToReceiveMinor, trip.baseCurrency)} in total.`
                        : "All expenses and settlements involving you are balanced."}
                    </p>
                  </div>
                );
              }

              return (
                <div className="space-y-3 max-h-[28rem] overflow-y-auto pr-1">
                  {activeTransfers.map((tx) => {
                    const recipient = memberMap.get(tx.toMemberId);
                    const key = `${settlePlanMode}-${tx.fromMemberId}-${tx.toMemberId}-${tx.amountMinor}`;
                    const payKey = `${tx.fromMemberId}-${tx.toMemberId}-${tx.amountMinor}`;
                    const savedUpi = recipient?.upiId ?? "";
                    const effectiveUpi =
                      customUpiByMember[tx.toMemberId] ?? savedUpi;
                    const canSaveRecipientUpi =
                      perms.canManageMembers ||
                      currentMember.id === tx.toMemberId;
                    const blockedDirectSettled =
                      settlePlanMode === "DIRECT" &&
                      personalSummary.overallNetMinor >= 0;
                    const canPay =
                      perms.canRecordSettlement(tx) && !blockedDirectSettled;
                    const isQrOpen = inlineQrKey === key;

                    return (
                      <div
                        key={key}
                        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <span
                              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold text-slate-950"
                              style={{
                                backgroundColor:
                                  recipient?.avatarColor ?? "#22d3ee",
                              }}
                            >
                              {(recipient?.displayName ?? "M").slice(0, 1).toUpperCase()}
                            </span>
                            <div>
                              <div className="text-sm font-semibold">
                                Pay {recipient?.displayName ?? "Member"}
                              </div>
                              <div className="text-[11px] text-[var(--text-muted)]">
                                {settlePlanMode === "DIRECT"
                                  ? "Net owed across direct shared expenses & payments"
                                  : "Suggested minimized settlement transfer"}
                              </div>
                            </div>
                          </div>

                          <div className="text-lg font-bold font-mono-num text-rose-400">
                            {formatCurrency(tx.amountMinor, trip.baseCurrency)}
                          </div>
                        </div>

                        {/* UPI Section */}
                        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] font-medium text-[var(--text-muted)]">
                              Recipient UPI ID
                            </span>
                            {savedUpi ? (
                              <span className="rounded-md bg-cyan-500/12 px-2 py-0.5 text-xs font-mono-num text-cyan-300 border border-cyan-500/25">
                                {savedUpi}
                              </span>
                            ) : (
                              <span className="text-[11px] text-amber-300">
                                No UPI ID saved (cash/bank OK, or enter UPI below for QR)
                              </span>
                            )}
                          </div>

                          {!savedUpi && (
                            <div className="flex gap-2">
                              <Input
                                placeholder={`Enter ${recipient?.displayName ?? "recipient"}'s UPI ID`}
                                value={effectiveUpi}
                                onChange={(e) =>
                                  setCustomUpiByMember((prev) => ({
                                    ...prev,
                                    [tx.toMemberId]: e.target.value,
                                  }))
                                }
                                className="h-8 text-xs"
                              />
                              {canSaveRecipientUpi && effectiveUpi.trim() && (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() =>
                                    handleSaveRecipientUpi(
                                      tx.toMemberId,
                                      effectiveUpi,
                                    )
                                  }
                                  disabled={savingUpiMemberId === tx.toMemberId}
                                >
                                  {savingUpiMemberId === tx.toMemberId
                                    ? "Saving..."
                                    : "Save UPI"}
                                </Button>
                              )}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {effectiveUpi.trim() && (
                                <>
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    onClick={() =>
                                      handleCopyUpiId(tx.toMemberId, effectiveUpi)
                                    }
                                  >
                                    {copiedUpiMemberId === tx.toMemberId ? (
                                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                                    ) : (
                                      <Copy className="h-3.5 w-3.5" />
                                    )}
                                    {copiedUpiMemberId === tx.toMemberId
                                      ? "Copied UPI"
                                      : "Copy UPI"}
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    onClick={() =>
                                      handleToggleInlineQr(
                                        key,
                                        tx.toMemberId,
                                        effectiveUpi,
                                        tx.amountMinor,
                                      )
                                    }
                                  >
                                    <QrCode className="h-3.5 w-3.5 text-cyan-400" />
                                    {isQrOpen ? "Hide QR" : "UPI QR"}
                                  </Button>
                                </>
                              )}
                            </div>

                            {canPay ? (
                              <Button
                                size="sm"
                                variant="emerald"
                                disabled={payingKey === payKey}
                                onClick={async () => {
                                  await handleMarkPaid(tx);
                                  setInlineQrKey(null);
                                  setInlineQrUrl(null);
                                }}
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                {payingKey === payKey
                                  ? "Recording..."
                                  : "Mark Paid"}
                              </Button>
                            ) : blockedDirectSettled ? (
                              <Badge tone="neutral">Settled via group plan</Badge>
                            ) : null}
                          </div>

                          {isQrOpen && inlineQrUrl && effectiveUpi.trim() && (
                            <div className="mt-2 flex flex-col items-center gap-2 border-t border-[var(--border-subtle)] pt-3">
                              <div className="rounded-xl bg-white p-2.5 shadow">
                                <img
                                  src={inlineQrUrl}
                                  alt={`UPI QR for ${recipient?.displayName ?? "Recipient"}`}
                                  className="h-40 w-40"
                                />
                              </div>
                              <a
                                href={buildUpiPayLink(
                                  tx.toMemberId,
                                  effectiveUpi,
                                  tx.amountMinor,
                                )}
                                className="w-full"
                              >
                                <Button size="sm" variant="primary" className="w-full">
                                  Open in UPI App
                                </Button>
                              </a>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        )}
      </Modal>
    </div>
  );
}
