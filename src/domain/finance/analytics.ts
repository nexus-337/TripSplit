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
  StopAnalyticsDTO,
  SuggestedTransferDTO,
  TripMemberDTO,
  TripSummaryDTO,
} from "@/contracts/types";
import { EXPENSE_CATEGORIES } from "@/contracts/types";
import { formatLocalDateInZone, getTripDayNumber } from "@/domain/timezone";
import { computeMemberBalances, simplifyDebts } from "./settlement";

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

  const budgetByCategory = new Map<ExpenseCategory, number>(
    categoryBudgets.map((b) => [b.category, b.limitMinor]),
  );

  const categoryTotals = new Map<ExpenseCategory, { total: number; count: number }>(
    EXPENSE_CATEGORIES.map((cat) => [cat, { total: 0, count: 0 }]),
  );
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

  const dayMap = new Map<string, { total: number; count: number }>();
  for (const exp of expenses) {
    const localDate = formatLocalDateInZone(exp.incurredAt, trip.timezone);
    const cur = dayMap.get(localDate) ?? { total: 0, count: 0 };
    dayMap.set(localDate, {
      total: cur.total + exp.amountMinor,
      count: cur.count + 1,
    });
  }

  let cumulative = 0;
  const dayWiseTrend: DayTrendDTO[] = [...dayMap.keys()].sort().map((date) => {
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

  const stopNameMap = new Map(stops.map((s) => [s.id, s.name]));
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
 * Satisfies: `totalToReceiveMinor - totalToGiveMinor === member.netBalanceMinor`.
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
