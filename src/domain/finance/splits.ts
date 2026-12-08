import type { SplitType } from "@/contracts/types";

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
 * Guarantees exact conservation: `sum(shares) === totalAmountMinor`.
 * Tie-breaking sorts deterministically by `memberId` ascending.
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
  const remainingMinor = totalAmountMinor - allocatedSum;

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

function computeWeightedSplits(params: {
  totalAmountMinor: number;
  participants: SplitParticipantInput[];
  getWeight: (p: SplitParticipantInput) => number;
  getStoredWeight: (p: SplitParticipantInput) => number | null;
}): ComputedSplit[] {
  const { totalAmountMinor, participants, getWeight, getStoredWeight } = params;
  const shares = allocateLargestRemainder(
    totalAmountMinor,
    participants.map((p) => ({ memberId: p.memberId, weight: getWeight(p) })),
  );
  return participants.map((p) => ({
    memberId: p.memberId,
    shareAmountMinor: shares.get(p.memberId) ?? 0,
    rawWeightOrBps: getStoredWeight(p),
    isAdminOverride: Boolean(p.isAdminOverride),
  }));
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
      computed = computeWeightedSplits({
        totalAmountMinor,
        participants,
        getWeight: () => 1,
        getStoredWeight: () => null,
      });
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
      for (const p of participants) {
        const bps = p.rawWeightOrBps ?? 0;
        if (!Number.isInteger(bps) || bps < 0) {
          throw new Error("Percentage basis points must be non-negative integers");
        }
        bpsSum += bps;
      }
      if (bpsSum !== 10_000) {
        throw new Error(
          `Percentages must sum to exactly 100.00% (10000 bps), got ${bpsSum} bps`,
        );
      }
      computed = computeWeightedSplits({
        totalAmountMinor,
        participants,
        getWeight: (p) => p.rawWeightOrBps ?? 0,
        getStoredWeight: (p) => p.rawWeightOrBps ?? 0,
      });
      break;
    }

    case "SHARES": {
      let weightSum = 0;
      for (const p of participants) {
        const scaledShare = p.rawWeightOrBps ?? 100;
        if (!Number.isInteger(scaledShare) || scaledShare < 0) {
          throw new Error(
            "Share weights must be non-negative integers (e.g. 150 for 1.5x)",
          );
        }
        weightSum += scaledShare;
      }
      if (weightSum <= 0) {
        throw new Error("Total shares must be greater than zero");
      }
      computed = computeWeightedSplits({
        totalAmountMinor,
        participants,
        getWeight: (p) => p.rawWeightOrBps ?? 100,
        getStoredWeight: (p) => p.rawWeightOrBps ?? 100,
      });
      break;
    }
  }

  const finalSum = computed.reduce((acc, s) => acc + s.shareAmountMinor, 0);
  if (finalSum !== totalAmountMinor) {
    throw new Error(`Split conservation check failed: ${finalSum} !== ${totalAmountMinor}`);
  }

  return computed;
}
