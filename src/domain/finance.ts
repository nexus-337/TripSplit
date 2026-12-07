import type {
  AnalyticsDTO,
  CategoryAnalyticsDTO,
  CategoryBudgetDTO,
  DayTrendDTO,
  ExpenseCategory,
  ExpenseDTO,
  MemberAnalyticsDTO,
  MemberBalanceDTO,
  PersonalSettlementSummaryDTO,
  RouteStopDTO,
  SettlementPaymentDTO,
  SplitType,
  StopAnalyticsDTO,
  SuggestedTransferDTO,
  TripMemberDTO,
  TripSummaryDTO,
} from "@/contracts/types";
import { EXPENSE_CATEGORIES } from "@/contracts/types";
import { formatLocalDateInZone, getTripDayNumber } from "./eligibility";

export interface SplitParticipantInput {
  memberId: string;
  exactAmountMinor?: number;
  rawWeightOrBps?: number;
  isAdminOverride?: boolean;
}

export interface ComputedSplit {
  memberId: string;
  shareAmountMinor: number;
  rawWeightOrBps: number | null;
  isAdminOverride: boolean;
}

/**
 * Deterministic Hamilton (largest remainder) allocation in integer minor units.
 * Guarantees exact conservation: sum(shares) === totalAmountMinor.
 * Tie-breaking sorts deterministically by memberId ascending.
 */
export function allocateLargestRemainder(
  totalAmountMinor: number,
  weightedEntries: Array<{ memberId: string; weight: number }>,
): Map<string, number> {
  if (!Number.isInteger(totalAmountMinor) || totalAmountMinor < 0) {
    throw new Error("totalAmountMinor must be a non-negative integer");
  }
  if (weightedEntries.length === 0) {
    throw new Error("At least one participant is required");
  }

  const totalWeight = weightedEntries.reduce((sum, item) => sum + item.weight, 0);
  if (totalWeight <= 0) {
    throw new Error("Total weight must be positive");
  }

  const sorted = [...weightedEntries].sort((a, b) =>
    a.memberId.localeCompare(b.memberId),
  );

  const allocations = sorted.map((entry) => {
    // Use BigInt for exact quotient and remainder without float precision loss
    const numerator = BigInt(totalAmountMinor) * BigInt(entry.weight);
    const denom = BigInt(totalWeight);
    const floorShare = Number(numerator / denom);
    const remainderNumerator = numerator % denom;
    return {
      memberId: entry.memberId,
      floorShare,
      remainderNumerator,
    };
  });

  const allocatedSum = allocations.reduce((sum, a) => sum + a.floorShare, 0);
  let remainingMinor = totalAmountMinor - allocatedSum;

  const byRemainder = [...allocations].sort((a, b) => {
    if (b.remainderNumerator !== a.remainderNumerator) {
      return b.remainderNumerator > a.remainderNumerator ? 1 : -1;
    }
    return a.memberId.localeCompare(b.memberId);
  });

  const result = new Map<string, number>();
  for (const item of allocations) {
    result.set(item.memberId, item.floorShare);
  }

  for (let i = 0; i < remainingMinor; i++) {
    const target = byRemainder[i % byRemainder.length];
    result.set(target.memberId, (result.get(target.memberId) ?? 0) + 1);
  }

  return result;
}

export function computeExpenseSplits(params: {
  totalAmountMinor: number;
  splitType: SplitType;
  participants: SplitParticipantInput[];
}): ComputedSplit[] {
  const { totalAmountMinor, splitType, participants } = params;

  if (!Number.isInteger(totalAmountMinor) || totalAmountMinor <= 0) {
    throw new Error("Expense total must be a positive integer in minor units");
  }
  if (participants.length === 0) {
    throw new Error("At least one participant must be selected");
  }

  const seen = new Set<string>();
  for (const p of participants) {
    if (seen.has(p.memberId)) {
      throw new Error(`Duplicate participant memberId: ${p.memberId}`);
    }
    seen.add(p.memberId);
  }

  let computed: ComputedSplit[];

  switch (splitType) {
    case "EQUAL": {
      const shares = allocateLargestRemainder(
        totalAmountMinor,
        participants.map((p) => ({ memberId: p.memberId, weight: 1 })),
      );
      computed = participants.map((p) => ({
        memberId: p.memberId,
        shareAmountMinor: shares.get(p.memberId) ?? 0,
        rawWeightOrBps: null,
        isAdminOverride: Boolean(p.isAdminOverride),
      }));
      break;
    }

    case "EXACT": {
      let sum = 0;
      computed = participants.map((p) => {
        const amount = p.exactAmountMinor ?? 0;
        if (!Number.isInteger(amount) || amount < 0) {
          throw new Error("Exact split amounts must be non-negative integers");
        }
        sum += amount;
        return {
          memberId: p.memberId,
          shareAmountMinor: amount,
          rawWeightOrBps: null,
          isAdminOverride: Boolean(p.isAdminOverride),
        };
      });
      if (sum !== totalAmountMinor) {
        throw new Error(
          `Exact split sum (${sum}) does not match expense total (${totalAmountMinor})`,
        );
      }
      break;
    }

    case "PERCENTAGE": {
      let bpsSum = 0;
      const weighted = participants.map((p) => {
        const bps = p.rawWeightOrBps ?? 0;
        if (!Number.isInteger(bps) || bps < 0) {
          throw new Error("Percentage basis points must be non-negative integers");
        }
        bpsSum += bps;
        return { memberId: p.memberId, weight: bps };
      });
      if (bpsSum !== 10_000) {
        throw new Error(
          `Percentages must sum to exactly 100.00% (10000 bps), got ${bpsSum} bps`,
        );
      }
      const shares = allocateLargestRemainder(totalAmountMinor, weighted);
      computed = participants.map((p) => ({
        memberId: p.memberId,
        shareAmountMinor: shares.get(p.memberId) ?? 0,
        rawWeightOrBps: p.rawWeightOrBps ?? 0,
        isAdminOverride: Boolean(p.isAdminOverride),
      }));
      break;
    }

    case "SHARES": {
      let weightSum = 0;
      const weighted = participants.map((p) => {
        const scaledShare = p.rawWeightOrBps ?? 100;
        if (!Number.isInteger(scaledShare) || scaledShare < 0) {
          throw new Error("Share weights must be non-negative integers (e.g. 150 for 1.5x)");
        }
        weightSum += scaledShare;
        return { memberId: p.memberId, weight: scaledShare };
      });
      if (weightSum <= 0) {
        throw new Error("Total shares must be greater than zero");
      }
      const shares = allocateLargestRemainder(totalAmountMinor, weighted);
      computed = participants.map((p) => ({
        memberId: p.memberId,
        shareAmountMinor: shares.get(p.memberId) ?? 0,
        rawWeightOrBps: p.rawWeightOrBps ?? 100,
        isAdminOverride: Boolean(p.isAdminOverride),
      }));
      break;
    }
  }

  const finalSum = computed.reduce((acc, s) => acc + s.shareAmountMinor, 0);
  if (finalSum !== totalAmountMinor) {
    throw new Error(`Split conservation check failed: ${finalSum} !== ${totalAmountMinor}`);
  }

  return computed;
}

export function computeMemberBalances(params: {
  members: TripMemberDTO[];
  expenses: ExpenseDTO[];
  settlementPayments: SettlementPaymentDTO[];
}): MemberBalanceDTO[] {
  const { members, expenses, settlementPayments } = params;

  const paidMap = new Map<string, number>();
  const consumedMap = new Map<string, number>();
  const settledOutMap = new Map<string, number>();
  const settledInMap = new Map<string, number>();

  for (const m of members) {
    paidMap.set(m.id, 0);
    consumedMap.set(m.id, 0);
    settledOutMap.set(m.id, 0);
    settledInMap.set(m.id, 0);
  }

  for (const exp of expenses) {
    paidMap.set(
      exp.paidByMemberId,
      (paidMap.get(exp.paidByMemberId) ?? 0) + exp.amountMinor,
    );
    for (const split of exp.splits) {
      consumedMap.set(
        split.memberId,
        (consumedMap.get(split.memberId) ?? 0) + split.shareAmountMinor,
      );
    }
  }

  for (const payment of settlementPayments) {
    if (payment.voidedAt !== null) continue;
    settledOutMap.set(
      payment.fromMemberId,
      (settledOutMap.get(payment.fromMemberId) ?? 0) + payment.amountMinor,
    );
    settledInMap.set(
      payment.toMemberId,
      (settledInMap.get(payment.toMemberId) ?? 0) + payment.amountMinor,
    );
  }

  return members.map((m) => {
    const expensePaidMinor = paidMap.get(m.id) ?? 0;
    const expenseConsumedMinor = consumedMap.get(m.id) ?? 0;
    const settlementsPaidOutMinor = settledOutMap.get(m.id) ?? 0;
    const settlementsReceivedMinor = settledInMap.get(m.id) ?? 0;
    const netBalanceMinor =
      expensePaidMinor -
      expenseConsumedMinor +
      settlementsPaidOutMinor -
      settlementsReceivedMinor;

    return {
      memberId: m.id,
      displayName: m.displayName,
      avatarColor: m.avatarColor,
      role: m.role,
      isCreator: m.isCreator,
      status: m.status,
      upiId: m.upiId,
      expensePaidMinor,
      expenseConsumedMinor,
      settlementsPaidOutMinor,
      settlementsReceivedMinor,
      netBalanceMinor,
    };
  });
}

function greedyMatchBalances(
  nodes: Array<{ memberId: string; netBalanceMinor: number }>,
): SuggestedTransferDTO[] {
  const creditors = nodes
    .filter((n) => n.netBalanceMinor > 0)
    .map((n) => ({ memberId: n.memberId, amount: n.netBalanceMinor }))
    .sort((a, b) => b.amount - a.amount || a.memberId.localeCompare(b.memberId));

  const debtors = nodes
    .filter((n) => n.netBalanceMinor < 0)
    .map((n) => ({ memberId: n.memberId, amount: -n.netBalanceMinor }))
    .sort((a, b) => b.amount - a.amount || a.memberId.localeCompare(b.memberId));

  const transfers: SuggestedTransferDTO[] = [];
  let ci = 0;
  let di = 0;

  while (ci < creditors.length && di < debtors.length) {
    const credit = creditors[ci];
    const debt = debtors[di];
    const pay = Math.min(credit.amount, debt.amount);

    if (pay > 0) {
      transfers.push({
        fromMemberId: debt.memberId,
        toMemberId: credit.memberId,
        amountMinor: pay,
      });
    }

    credit.amount -= pay;
    debt.amount -= pay;

    if (credit.amount === 0) ci++;
    if (debt.amount === 0) di++;
  }

  return transfers;
}

/**
 * Exact minimum-transactions solver:
 * 1. Removes 0-balance members (already collapses circular debts A->B->C->A).
 * 2. Cancels exact opposing pairs (+X, -X), which provably preserves optimality.
 * 3. For remaining N <= 12 nodes, runs O(3^N) bitmask subset-partition DP to maximize
 *    disjoint zero-sum subgroups (giving true minimum N - k transfers).
 * 4. Falls back to greedy largest-first matching for N > 12 (at most N - 1 transfers).
 */
export function simplifyDebts(
  balances: Array<{ memberId: string; netBalanceMinor: number }>,
): SuggestedTransferDTO[] {
  const totalCheck = balances.reduce((acc, b) => acc + b.netBalanceMinor, 0);
  if (totalCheck !== 0) {
    throw new Error(`Balances must sum to 0, got ${totalCheck}`);
  }

  const nonZero = balances
    .filter((b) => b.netBalanceMinor !== 0)
    .map((b) => ({ memberId: b.memberId, netBalanceMinor: b.netBalanceMinor }))
    .sort((a, b) => a.memberId.localeCompare(b.memberId));

  if (nonZero.length === 0) {
    return [];
  }

  const transfers: SuggestedTransferDTO[] = [];
  const remaining: Array<{ memberId: string; netBalanceMinor: number }> = [];
  const used = new Set<number>();

  // Step 1: Provably optimal exact opposing pair cancellation
  for (let i = 0; i < nonZero.length; i++) {
    if (used.has(i)) continue;
    let matched = false;
    for (let j = i + 1; j < nonZero.length; j++) {
      if (used.has(j)) continue;
      if (nonZero[i].netBalanceMinor + nonZero[j].netBalanceMinor === 0) {
        used.add(i);
        used.add(j);
        const debtor =
          nonZero[i].netBalanceMinor < 0 ? nonZero[i] : nonZero[j];
        const creditor =
          nonZero[i].netBalanceMinor > 0 ? nonZero[i] : nonZero[j];
        transfers.push({
          fromMemberId: debtor.memberId,
          toMemberId: creditor.memberId,
          amountMinor: creditor.netBalanceMinor,
        });
        matched = true;
        break;
      }
    }
    if (!matched) {
      remaining.push(nonZero[i]);
    }
  }

  const n = remaining.length;
  if (n === 0) {
    return transfers;
  }

  if (n > 12) {
    return [...transfers, ...greedyMatchBalances(remaining)];
  }

  // Step 2: Exact bitmask DP to maximize number of disjoint zero-sum subsets
  // Use Float64Array (exact integers up to 2^53 - 1) to avoid 32-bit signed wrap-around
  const fullMask = (1 << n) - 1;
  const subsetSum = new Float64Array(1 << n);
  for (let mask = 1; mask <= fullMask; mask++) {
    const lsb = mask & -mask;
    const bit = Math.clz32(lsb) ^ 31;
    subsetSum[mask] = subsetSum[mask ^ lsb] + remaining[bit].netBalanceMinor;
  }

  // dp[mask] = max number of zero-sum components partitioning `mask` (-1 if unreachable)
  const dp = new Int32Array(1 << n).fill(-1);
  const chosenSub = new Int32Array(1 << n);
  dp[0] = 0;

  for (let mask = 1; mask <= fullMask; mask++) {
    if (subsetSum[mask] !== 0) continue;
    // Pick lowest bit to enforce canonical ordering and cut redundant transitions
    const lowestBit = mask & -mask;
    let best = 1;
    let bestSub = mask;

    for (let sub = (mask - 1) & mask; sub > 0; sub = (sub - 1) & mask) {
      if ((sub & lowestBit) === 0) continue;
      if (subsetSum[sub] === 0 && dp[mask ^ sub] !== -1) {
        const candidate = 1 + dp[mask ^ sub];
        if (candidate > best) {
          best = candidate;
          bestSub = sub;
        }
      }
    }
    dp[mask] = best;
    chosenSub[mask] = bestSub;
  }

  let cur = fullMask;
  while (cur > 0) {
    const sub = chosenSub[cur] || cur;
    const groupNodes: Array<{ memberId: string; netBalanceMinor: number }> = [];
    for (let i = 0; i < n; i++) {
      if ((sub & (1 << i)) !== 0) {
        groupNodes.push(remaining[i]);
      }
    }
    transfers.push(...greedyMatchBalances(groupNodes));
    cur ^= sub;
  }

  return transfers;
}

export function computeTripAnalytics(params: {
  trip: TripSummaryDTO;
  members: TripMemberDTO[];
  stops: RouteStopDTO[];
  expenses: ExpenseDTO[];
  settlementPayments: SettlementPaymentDTO[];
  categoryBudgets: CategoryBudgetDTO[];
}): AnalyticsDTO {
  const { trip, members, stops, expenses, settlementPayments, categoryBudgets } = params;

  const totalCostMinor = expenses.reduce((sum, exp) => sum + exp.amountMinor, 0);
  const memberCount = members.length;
  const activeMemberCount = members.filter((m) => m.status === "ACTIVE").length;
  const perPersonAverageMinor =
    memberCount > 0 ? Math.round(totalCostMinor / memberCount) : 0;

  const budgetByCategory = new Map<ExpenseCategory, number>();
  for (const b of categoryBudgets) {
    budgetByCategory.set(b.category, b.limitMinor);
  }

  const categoryTotals = new Map<ExpenseCategory, { total: number; count: number }>();
  for (const cat of EXPENSE_CATEGORIES) {
    categoryTotals.set(cat, { total: 0, count: 0 });
  }
  for (const exp of expenses) {
    const cur = categoryTotals.get(exp.category) ?? { total: 0, count: 0 };
    categoryTotals.set(exp.category, {
      total: cur.total + exp.amountMinor,
      count: cur.count + 1,
    });
  }

  const categoryBreakdown: CategoryAnalyticsDTO[] = EXPENSE_CATEGORIES.map(
    (category) => {
      const { total, count } = categoryTotals.get(category) ?? { total: 0, count: 0 };
      const percentageBps =
        totalCostMinor > 0 ? Math.round((total * 10_000) / totalCostMinor) : 0;
      return {
        category,
        totalMinor: total,
        percentageBps,
        budgetLimitMinor: budgetByCategory.get(category) ?? null,
        expenseCount: count,
      };
    },
  );

  // Day-wise spending trend grouped by local calendar date in trip.timezone
  const dayMap = new Map<string, { total: number; count: number }>();
  for (const exp of expenses) {
    const localDate = formatLocalDateInZone(exp.incurredAt, trip.timezone);
    const cur = dayMap.get(localDate) ?? { total: 0, count: 0 };
    dayMap.set(localDate, {
      total: cur.total + exp.amountMinor,
      count: cur.count + 1,
    });
  }

  const sortedDates = [...dayMap.keys()].sort();
  let cumulative = 0;
  const dayWiseTrend: DayTrendDTO[] = sortedDates.map((date) => {
    const info = dayMap.get(date)!;
    cumulative += info.total;
    const dayNum = getTripDayNumber(`${date}T12:00:00Z`, trip.startDate, "UTC");
    const label = dayNum >= 1 ? `Day ${dayNum} (${date.slice(5)})` : `Pre (${date.slice(5)})`;
    return {
      date,
      label,
      totalMinor: info.total,
      cumulativeMinor: cumulative,
      expenseCount: info.count,
    };
  });

  const balances = computeMemberBalances({
    members,
    expenses,
    settlementPayments,
  });

  const memberBreakdown: MemberAnalyticsDTO[] = balances.map((b) => ({
    memberId: b.memberId,
    displayName: b.displayName,
    status: b.status,
    paidMinor: b.expensePaidMinor,
    consumedMinor: b.expenseConsumedMinor,
    netExpenseDeltaMinor: b.expensePaidMinor - b.expenseConsumedMinor,
    settlementsPaidOutMinor: b.settlementsPaidOutMinor,
    settlementsReceivedMinor: b.settlementsReceivedMinor,
    remainingBalanceMinor: b.netBalanceMinor,
  }));

  const stopNameMap = new Map<string, string>();
  for (const s of stops) {
    stopNameMap.set(s.id, s.name);
  }
  const stopTotals = new Map<string, { total: number; count: number }>();
  for (const exp of expenses) {
    const key = exp.stopId ?? "__unassigned__";
    const cur = stopTotals.get(key) ?? { total: 0, count: 0 };
    stopTotals.set(key, { total: cur.total + exp.amountMinor, count: cur.count + 1 });
  }
  const stopBreakdown: StopAnalyticsDTO[] = [...stopTotals.entries()].map(
    ([key, val]) => ({
      stopId: key === "__unassigned__" ? null : key,
      stopName:
        key === "__unassigned__"
          ? "General / Unassigned"
          : (stopNameMap.get(key) ?? "Removed Stop"),
      totalMinor: val.total,
      expenseCount: val.count,
    }),
  );

  const suggestedSettlements = simplifyDebts(
    balances.map((b) => ({
      memberId: b.memberId,
      netBalanceMinor: b.netBalanceMinor,
    })),
  );

  return {
    tripId: trip.id,
    baseCurrency: trip.baseCurrency,
    totalCostMinor,
    perPersonAverageMinor,
    budgetMinor: trip.budgetMinor,
    memberCount,
    activeMemberCount,
    expenseCount: expenses.length,
    categoryBreakdown,
    dayWiseTrend,
    memberBreakdown,
    stopBreakdown,
    suggestedSettlements,
    recordedSettlements: settlementPayments.filter((p) => p.voidedAt === null),
  };
}

/**
 * Computes direct person-to-person netted balances for `forMemberId` across
 * all expenses and active settlement transfers.
 * Satisfies: totalToReceiveMinor - totalToGiveMinor === member.netBalanceMinor.
 */
export function computeDirectPairwiseBalances(params: {
  forMemberId: string;
  members: TripMemberDTO[];
  expenses: ExpenseDTO[];
  settlementPayments: SettlementPaymentDTO[];
}): PersonalSettlementSummaryDTO {
  const { forMemberId, members, expenses, settlementPayments } = params;
  const netWithOther = new Map<string, number>();

  for (const m of members) {
    if (m.id !== forMemberId) {
      netWithOther.set(m.id, 0);
    }
  }

  for (const exp of expenses) {
    if (exp.paidByMemberId === forMemberId) {
      for (const split of exp.splits) {
        if (split.memberId !== forMemberId) {
          netWithOther.set(
            split.memberId,
            (netWithOther.get(split.memberId) ?? 0) + split.shareAmountMinor,
          );
        }
      }
    } else {
      const mySplit = exp.splits.find((s) => s.memberId === forMemberId);
      if (mySplit && mySplit.shareAmountMinor > 0) {
        netWithOther.set(
          exp.paidByMemberId,
          (netWithOther.get(exp.paidByMemberId) ?? 0) - mySplit.shareAmountMinor,
        );
      }
    }
  }

  for (const payment of settlementPayments) {
    if (payment.voidedAt !== null) continue;
    if (payment.fromMemberId === forMemberId && payment.toMemberId !== forMemberId) {
      netWithOther.set(
        payment.toMemberId,
        (netWithOther.get(payment.toMemberId) ?? 0) + payment.amountMinor,
      );
    } else if (
      payment.toMemberId === forMemberId &&
      payment.fromMemberId !== forMemberId
    ) {
      netWithOther.set(
        payment.fromMemberId,
        (netWithOther.get(payment.fromMemberId) ?? 0) - payment.amountMinor,
      );
    }
  }

  const toGiveTransfers: SuggestedTransferDTO[] = [];
  const toReceiveTransfers: SuggestedTransferDTO[] = [];

  for (const [otherId, net] of netWithOther.entries()) {
    if (net < 0) {
      toGiveTransfers.push({
        fromMemberId: forMemberId,
        toMemberId: otherId,
        amountMinor: -net,
      });
    } else if (net > 0) {
      toReceiveTransfers.push({
        fromMemberId: otherId,
        toMemberId: forMemberId,
        amountMinor: net,
      });
    }
  }

  toGiveTransfers.sort(
    (a, b) => b.amountMinor - a.amountMinor || a.toMemberId.localeCompare(b.toMemberId),
  );
  toReceiveTransfers.sort(
    (a, b) =>
      b.amountMinor - a.amountMinor || a.fromMemberId.localeCompare(b.fromMemberId),
  );

  const totalToGiveMinor = toGiveTransfers.reduce((s, t) => s + t.amountMinor, 0);
  const totalToReceiveMinor = toReceiveTransfers.reduce(
    (s, t) => s + t.amountMinor,
    0,
  );

  return {
    totalToGiveMinor,
    totalToReceiveMinor,
    overallNetMinor: totalToReceiveMinor - totalToGiveMinor,
    toGiveTransfers,
    toReceiveTransfers,
  };
}

/**
 * Computes a member's settlement summary directly from the group's simplified
 * settlement plan (`simplifyDebts` output), avoiding phantom pairwise offsets
 * after transitive settlements are recorded.
 */
export function computeSimplifiedPersonalSummary(params: {
  forMemberId: string;
  balances: MemberBalanceDTO[];
  suggestedSettlements: SuggestedTransferDTO[];
}): PersonalSettlementSummaryDTO {
  const { forMemberId, balances, suggestedSettlements } = params;
  const toGiveTransfers = suggestedSettlements.filter(
    (tx) => tx.fromMemberId === forMemberId,
  );
  const toReceiveTransfers = suggestedSettlements.filter(
    (tx) => tx.toMemberId === forMemberId,
  );
  const totalToGiveMinor = toGiveTransfers.reduce(
    (sum, tx) => sum + tx.amountMinor,
    0,
  );
  const totalToReceiveMinor = toReceiveTransfers.reduce(
    (sum, tx) => sum + tx.amountMinor,
    0,
  );
  const myBalance = balances.find((b) => b.memberId === forMemberId);
  const overallNetMinor =
    myBalance?.netBalanceMinor ?? totalToReceiveMinor - totalToGiveMinor;

  return {
    totalToGiveMinor,
    totalToReceiveMinor,
    overallNetMinor,
    toGiveTransfers,
    toReceiveTransfers,
  };
}
