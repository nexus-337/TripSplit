import type {
  ActivityLogDTO,
  ActivityLogMetadata,
  ExpenseDTO,
  SettlementPaymentDTO,
  SupportedCurrency,
  TripMemberDTO,
} from "@/contracts/types";
import { formatCurrency } from "@/domain/currency";

export interface PersonalActivityEntry {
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

function formatExpenseImpact(
  netImpact: number,
  myShare: number,
  baseCurrency: SupportedCurrency,
): {
  label: string;
  tone: PersonalActivityEntry["personalAmountTone"];
} {
  if (netImpact > 0) {
    return {
      label: `Owed to you +${formatCurrency(netImpact, baseCurrency)}`,
      tone: "emerald",
    };
  }
  if (netImpact < 0) {
    return {
      label: `You owe ${formatCurrency(Math.abs(netImpact), baseCurrency)}`,
      tone: "rose",
    };
  }
  if (myShare > 0) {
    return {
      label: `Settled own share (${formatCurrency(myShare, baseCurrency)})`,
      tone: "neutral",
    };
  }
  return { label: "No share for you", tone: "neutral" };
}

function buildExpenseActivityEntry(params: {
  log: ActivityLogDTO;
  meta: ActivityLogMetadata;
  me: string;
  baseCurrency: SupportedCurrency;
  activeExp: ExpenseDTO | undefined;
  memberMap: Map<string, TripMemberDTO>;
  myName: (memberId: string) => string;
}): PersonalActivityEntry | null {
  const { log, meta, me, baseCurrency, activeExp, memberMap, myName } = params;
  const splitMap = meta.splitByMember ?? {};
  const myShare = splitMap[me] ?? 0;
  const originalCreatorId =
    meta.event === "CREATED"
      ? log.actorMemberId
      : (meta.createdByMemberId ?? activeExp?.createdByMemberId ?? null);
  const paidByMemberId = meta.paidByMemberId ?? "";
  const isInvolved =
    Boolean(log.involvedMemberIds?.includes(me)) ||
    log.actorMemberId === me ||
    paidByMemberId === me ||
    originalCreatorId === me ||
    me in splitMap;

  if (!isInvolved) return null;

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

  const impact =
    meta.event === "DELETED"
      ? {
          label: `Removed (${formatCurrency(amountMinor, baseCurrency)})`,
          tone: "neutral" as const,
        }
      : formatExpenseImpact(netImpact, myShare, baseCurrency);

  const shareNote =
    myShare > 0
      ? `Your share: ${formatCurrency(myShare, baseCurrency)}`
      : "Not in split";

  const actorLabel = log.actorMemberId
    ? myName(log.actorMemberId)
    : log.actorName || "Member";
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

  return {
    id: log.id,
    kind: "EXPENSE",
    badgeLabel,
    badgeTone,
    title: meta.title ?? activeExp?.title ?? log.summary,
    subtitle: `Paid by ${payerLabel} · ${shareNote}`,
    actorText: `${actionVerb} by ${actorLabel}${creatorSuffix}`,
    personalAmountLabel: impact.label,
    personalAmountTone: impact.tone,
    totalMinor: amountMinor,
    timestampIso: log.createdAt,
  };
}

function buildSettlementActivityEntry(params: {
  log: ActivityLogDTO;
  meta: ActivityLogMetadata;
  me: string;
  baseCurrency: SupportedCurrency;
  memberMap: Map<string, TripMemberDTO>;
  myName: (memberId: string) => string;
}): PersonalActivityEntry | null {
  const { log, meta, me, baseCurrency, memberMap, myName } = params;
  const fromMemberId = meta.fromMemberId ?? "";
  const toMemberId = meta.toMemberId ?? "";
  const isInvolved =
    Boolean(log.involvedMemberIds?.includes(me)) ||
    log.actorMemberId === me ||
    fromMemberId === me ||
    toMemberId === me;

  if (!isInvolved) return null;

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

  let personalAmountLabel = formatCurrency(amountMinor, baseCurrency);
  let personalAmountTone: PersonalActivityEntry["personalAmountTone"] = "neutral";
  if (isPaid) {
    if (fromMe) {
      personalAmountLabel = `Paid out -${formatCurrency(amountMinor, baseCurrency)}`;
      personalAmountTone = "emerald";
    } else if (toMe) {
      personalAmountLabel = `Received +${formatCurrency(amountMinor, baseCurrency)}`;
      personalAmountTone = "emerald";
    }
  } else {
    personalAmountLabel = `Voided ${formatCurrency(amountMinor, baseCurrency)}`;
    personalAmountTone = "amber";
  }

  const actorLabel = log.actorMemberId
    ? myName(log.actorMemberId)
    : log.actorName || "Member";

  return {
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
  };
}

/**
 * Derives a member's chronological personal financial activity feed from structured
 * activity logs and backfills any pre-metadata expense/settlement records.
 */
export function buildPersonalActivityEntries(params: {
  forMemberId: string;
  baseCurrency: SupportedCurrency;
  members: TripMemberDTO[];
  expenses: ExpenseDTO[];
  settlementPayments: SettlementPaymentDTO[];
  activityLogs: ActivityLogDTO[];
}): PersonalActivityEntry[] {
  const {
    forMemberId: me,
    baseCurrency,
    members,
    expenses,
    settlementPayments,
    activityLogs,
  } = params;

  const memberMap = new Map(members.map((m) => [m.id, m]));
  const myName = (memberId: string) =>
    memberId === me ? "You" : (memberMap.get(memberId)?.displayName ?? "Member");

  const entries: PersonalActivityEntry[] = [];
  const coveredExpenseIds = new Set<string>();
  const coveredPaymentIds = new Set<string>();
  const activeExpenseById = new Map(expenses.map((e) => [e.id, e]));

  for (const log of activityLogs) {
    const meta = log.metadata;
    if (meta && meta.kind === "EXPENSE" && meta.expenseId) {
      coveredExpenseIds.add(meta.expenseId);
      const entry = buildExpenseActivityEntry({
        log,
        meta,
        me,
        baseCurrency,
        activeExp: activeExpenseById.get(meta.expenseId),
        memberMap,
        myName,
      });
      if (entry) entries.push(entry);
    } else if (meta && meta.kind === "SETTLEMENT" && meta.paymentId) {
      coveredPaymentIds.add(meta.paymentId);
      const entry = buildSettlementActivityEntry({
        log,
        meta,
        me,
        baseCurrency,
        memberMap,
        myName,
      });
      if (entry) entries.push(entry);
    }
  }

  for (const exp of expenses) {
    if (coveredExpenseIds.has(exp.id)) continue;
    const mySplit = exp.splits.find((s) => s.memberId === me);
    if (exp.createdByMemberId !== me && exp.paidByMemberId !== me && !mySplit) {
      continue;
    }
    const myShare = mySplit?.shareAmountMinor ?? 0;
    const netImpact = (exp.paidByMemberId === me ? exp.amountMinor : 0) - myShare;
    const impact = formatExpenseImpact(netImpact, myShare, baseCurrency);

    entries.push({
      id: `legacy-exp-${exp.id}`,
      kind: "EXPENSE",
      badgeLabel: "Expense Added",
      badgeTone: "cyan",
      title: exp.title,
      subtitle: `Paid by ${myName(exp.paidByMemberId)} · ${myShare > 0 ? `Your share: ${formatCurrency(myShare, baseCurrency)}` : "Not in split"}`,
      actorText: `Created by ${myName(exp.createdByMemberId)}`,
      personalAmountLabel:
        netImpact === 0 && myShare > 0 ? "Settled own share" : impact.label,
      personalAmountTone: impact.tone,
      totalMinor: exp.amountMinor,
      timestampIso: exp.createdAt,
    });
  }

  for (const p of settlementPayments) {
    if (coveredPaymentIds.has(p.id)) continue;
    if (p.fromMemberId !== me && p.toMemberId !== me && p.recordedByMemberId !== me) {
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
        ? `Voided ${formatCurrency(p.amountMinor, baseCurrency)}`
        : fromMe
          ? `Paid out -${formatCurrency(p.amountMinor, baseCurrency)}`
          : toMe
            ? `Received +${formatCurrency(p.amountMinor, baseCurrency)}`
            : formatCurrency(p.amountMinor, baseCurrency),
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
}
