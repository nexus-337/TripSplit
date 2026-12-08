import type {
  ExpenseDTO,
  MemberBalanceDTO,
  SettlementPaymentDTO,
  SuggestedTransferDTO,
  TripMemberDTO,
} from "@/contracts/types";

interface BalanceNode {
  memberId: string;
  netBalanceMinor: number;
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

function greedyMatchBalances(nodes: BalanceNode[]): SuggestedTransferDTO[] {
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

function cancelExactOpposingPairs(nodes: BalanceNode[]): {
  transfers: SuggestedTransferDTO[];
  remaining: BalanceNode[];
} {
  const transfers: SuggestedTransferDTO[] = [];
  const remaining: BalanceNode[] = [];
  const used = new Set<number>();

  for (let i = 0; i < nodes.length; i++) {
    if (used.has(i)) continue;
    let matched = false;
    for (let j = i + 1; j < nodes.length; j++) {
      if (used.has(j)) continue;
      if (nodes[i].netBalanceMinor + nodes[j].netBalanceMinor === 0) {
        used.add(i);
        used.add(j);
        const debtor = nodes[i].netBalanceMinor < 0 ? nodes[i] : nodes[j];
        const creditor = nodes[i].netBalanceMinor > 0 ? nodes[i] : nodes[j];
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
      remaining.push(nodes[i]);
    }
  }

  return { transfers, remaining };
}

/**
 * Exact O(3^N) bitmask DP maximizing disjoint zero-sum subgroups (N <= 12).
 * Uses Float64Array (exact up to 2^53 - 1) to avoid 32-bit signed overflow.
 */
function solveExactZeroSumComponents(remaining: BalanceNode[]): SuggestedTransferDTO[] {
  const n = remaining.length;
  const fullMask = (1 << n) - 1;
  const subsetSum = new Float64Array(1 << n);

  for (let mask = 1; mask <= fullMask; mask++) {
    const lsb = mask & -mask;
    const bit = Math.clz32(lsb) ^ 31;
    subsetSum[mask] = subsetSum[mask ^ lsb] + remaining[bit].netBalanceMinor;
  }

  const dp = new Int32Array(1 << n).fill(-1);
  const chosenSub = new Int32Array(1 << n);
  dp[0] = 0;

  for (let mask = 1; mask <= fullMask; mask++) {
    if (subsetSum[mask] !== 0) continue;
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

  const transfers: SuggestedTransferDTO[] = [];
  let cur = fullMask;
  while (cur > 0) {
    const sub = chosenSub[cur] || cur;
    const groupNodes: BalanceNode[] = [];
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

/**
 * Exact minimum-transactions solver:
 * 1. Removes 0-balance members (already collapses circular debts A->B->C->A).
 * 2. Cancels exact opposing pairs (+X, -X), which provably preserves optimality.
 * 3. For remaining N <= 12 nodes, solves exact disjoint zero-sum subgroup partitioning.
 * 4. Falls back to greedy largest-first matching for N > 12 (at most N - 1 transfers).
 */
export function simplifyDebts(balances: BalanceNode[]): SuggestedTransferDTO[] {
  const totalCheck = balances.reduce((acc, b) => acc + b.netBalanceMinor, 0);
  if (totalCheck !== 0) {
    throw new Error(`Balances must sum to 0, got ${totalCheck}`);
  }

  const nonZero = balances
    .filter((b) => b.netBalanceMinor !== 0)
    .map((b) => ({ memberId: b.memberId, netBalanceMinor: b.netBalanceMinor }))
    .sort((a, b) => a.memberId.localeCompare(b.memberId));

  if (nonZero.length === 0) return [];

  const { transfers, remaining } = cancelExactOpposingPairs(nonZero);
  if (remaining.length === 0) return transfers;

  const solved =
    remaining.length > 12
      ? greedyMatchBalances(remaining)
      : solveExactZeroSumComponents(remaining);

  return [...transfers, ...solved];
}
