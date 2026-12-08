import { MAX_FX_RATE_MICROS, MAX_MONEY_MINOR } from "@/contracts/schemas";
import type {
  ExpenseCategory,
  ExpenseDTO,
  IncurredPrecision,
  SplitType,
  SupportedCurrency,
  TripMemberDTO,
} from "@/contracts/types";
import {
  convertMinorToBase,
  majorToMinor,
  microsToRate,
  minorToMajorString,
  rateToMicros,
} from "@/domain/currency";
import {
  evaluateMemberEligibility,
  formatLocalDateInZone,
  formatLocalTimeInZone,
  type MemberEligibilityResult,
} from "@/domain/eligibility";

export interface ParsedExpenseAmount {
  origMinor: number;
  fxMicros: number;
  baseMinor: number;
}

export interface InitialExpenseFormState {
  title: string;
  category: ExpenseCategory;
  originalCurrency: SupportedCurrency;
  amountInput: string;
  fxRateInput: string;
  dateStr: string;
  timeStr: string;
  precision: IncurredPrecision;
  isAdvanceFixed: boolean;
  paidByMemberId: string;
  stopId: string;
  splitType: SplitType;
  notes: string;
  selectedMap: Record<string, boolean>;
  exactInputs: Record<string, string>;
  pctInputs: Record<string, string>;
  shareInputs: Record<string, string>;
  touchedParticipants: boolean;
}

export function buildInitialExpenseFormState(params: {
  editingExpense: ExpenseDTO | null;
  members: TripMemberDTO[];
  baseCurrency: SupportedCurrency;
  timezone: string;
  currentMemberId?: string;
}): InitialExpenseFormState {
  const { editingExpense, members, baseCurrency, timezone, currentMemberId } =
    params;

  if (editingExpense) {
    const incurred = new Date(editingExpense.incurredAt);
    const selectedMap: Record<string, boolean> = {};
    const exactInputs: Record<string, string> = {};
    const pctInputs: Record<string, string> = {};
    const shareInputs: Record<string, string> = {};

    for (const m of members) {
      const sp = editingExpense.splits.find((s) => s.memberId === m.id);
      selectedMap[m.id] = Boolean(sp);
      exactInputs[m.id] = sp
        ? minorToMajorString(sp.shareAmountMinor, baseCurrency)
        : "";
      pctInputs[m.id] =
        sp &&
        editingExpense.splitType === "PERCENTAGE" &&
        sp.rawWeightOrBps != null
          ? (sp.rawWeightOrBps / 100).toFixed(2)
          : "";
      shareInputs[m.id] =
        sp && editingExpense.splitType === "SHARES" && sp.rawWeightOrBps != null
          ? String(sp.rawWeightOrBps / 100)
          : "1";
    }

    return {
      title: editingExpense.title,
      category: editingExpense.category,
      originalCurrency: editingExpense.originalCurrency,
      amountInput: minorToMajorString(
        editingExpense.originalAmountMinor,
        editingExpense.originalCurrency,
      ),
      fxRateInput: String(microsToRate(editingExpense.fxRateMicros)),
      dateStr: formatLocalDateInZone(incurred, timezone),
      timeStr: formatLocalTimeInZone(incurred, timezone),
      precision: editingExpense.incurredPrecision,
      isAdvanceFixed: editingExpense.isAdvanceFixed,
      paidByMemberId: editingExpense.paidByMemberId,
      stopId: editingExpense.stopId ?? "",
      splitType: editingExpense.splitType,
      notes: editingExpense.notes ?? "",
      selectedMap,
      exactInputs,
      pctInputs,
      shareInputs,
      touchedParticipants: true,
    };
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const selectedMap: Record<string, boolean> = {};
  const shareInputs: Record<string, string> = {};
  for (const m of members) {
    const elig = evaluateMemberEligibility(m, {
      incurredAt: nowIso,
      incurredPrecision: "TIMESTAMP",
      timeZone: timezone,
    });
    selectedMap[m.id] = elig.eligible;
    shareInputs[m.id] = "1";
  }

  return {
    title: "",
    category: "FOOD",
    originalCurrency: baseCurrency,
    amountInput: "",
    fxRateInput: "1",
    dateStr: formatLocalDateInZone(now, timezone),
    timeStr: formatLocalTimeInZone(now, timezone),
    precision: "TIMESTAMP",
    isAdvanceFixed: false,
    paidByMemberId: currentMemberId ?? members[0]?.id ?? "",
    stopId: "",
    splitType: "EQUAL",
    notes: "",
    selectedMap,
    exactInputs: {},
    pctInputs: {},
    shareInputs,
    touchedParticipants: false,
  };
}

export function computeEligibilityByMember(params: {
  members: TripMemberDTO[];
  incurredAtIso: string;
  precision: IncurredPrecision;
  timeZone: string;
  stopId: string;
  stopOrderById: Map<string, number>;
}): Map<string, MemberEligibilityResult> {
  const { members, incurredAtIso, precision, timeZone, stopId, stopOrderById } =
    params;
  const expenseStopOrderIndex = stopId
    ? (stopOrderById.get(stopId) ?? null)
    : null;
  const map = new Map<string, MemberEligibilityResult>();
  for (const m of members) {
    map.set(
      m.id,
      evaluateMemberEligibility(m, {
        incurredAt: incurredAtIso,
        incurredPrecision: precision,
        timeZone,
        expenseStopOrderIndex,
        stopOrderById,
      }),
    );
  }
  return map;
}

export function reconcileParticipantSelection(params: {
  prevSelected: Record<string, boolean>;
  touchedParticipants: boolean;
  canOverrideEligibility: boolean;
  members: TripMemberDTO[];
  eligibilityByMember: Map<string, MemberEligibilityResult>;
}): Record<string, boolean> {
  const {
    prevSelected,
    touchedParticipants,
    canOverrideEligibility,
    members,
    eligibilityByMember,
  } = params;

  if (!touchedParticipants) {
    const next: Record<string, boolean> = {};
    for (const m of members) {
      next[m.id] = eligibilityByMember.get(m.id)?.eligible ?? true;
    }
    return next;
  }

  if (canOverrideEligibility) return prevSelected;

  let changed = false;
  const next = { ...prevSelected };
  for (const m of members) {
    const isEligible = eligibilityByMember.get(m.id)?.eligible ?? true;
    if (!isEligible && next[m.id]) {
      next[m.id] = false;
      changed = true;
    }
  }
  return changed ? next : prevSelected;
}

export function parseExpenseAmountState(params: {
  amountInput: string;
  originalCurrency: SupportedCurrency;
  baseCurrency: SupportedCurrency;
  fxRateInput: string;
}): { valid: ParsedExpenseAmount | null; error: string | null } {
  const { amountInput, originalCurrency, baseCurrency, fxRateInput } = params;
  try {
    if (!amountInput.trim()) return { valid: null, error: null };
    const origMinor = majorToMinor(amountInput.trim(), originalCurrency);
    if (origMinor <= 0) {
      return { valid: null, error: "Enter a positive amount." };
    }
    if (origMinor > MAX_MONEY_MINOR) {
      return {
        valid: null,
        error: "Amount exceeds the maximum supported limit.",
      };
    }
    const rateNum =
      originalCurrency === baseCurrency ? 1 : Number(fxRateInput || "0");
    if (!Number.isFinite(rateNum) || rateNum <= 0) {
      return { valid: null, error: "Enter a valid positive FX rate." };
    }
    const fxMicros = rateToMicros(rateNum);
    if (fxMicros > MAX_FX_RATE_MICROS) {
      return {
        valid: null,
        error: "FX rate exceeds the maximum supported limit.",
      };
    }
    const baseMinor = convertMinorToBase({
      originalAmountMinor: origMinor,
      originalCurrency,
      baseCurrency,
      fxRateMicros: fxMicros,
    });
    if (baseMinor <= 0) {
      return {
        valid: null,
        error: `Converted amount rounds to 0 in ${baseCurrency}. Increase amount or FX rate.`,
      };
    }
    if (!Number.isSafeInteger(baseMinor) || baseMinor > MAX_MONEY_MINOR) {
      return {
        valid: null,
        error: `Converted ${baseCurrency} amount exceeds the maximum supported limit.`,
      };
    }
    return { valid: { origMinor, fxMicros, baseMinor }, error: null };
  } catch {
    return {
      valid: null,
      error: "Enter a valid positive amount and FX rate.",
    };
  }
}

export function buildParticipantInputs(params: {
  splitType: SplitType;
  selectedMembers: TripMemberDTO[];
  exactInputs: Record<string, string>;
  pctInputs: Record<string, string>;
  shareInputs: Record<string, string>;
  baseCurrency: SupportedCurrency;
  eligibilityByMember?: Map<string, MemberEligibilityResult>;
  includeOverrideFlag?: boolean;
}) {
  const {
    splitType,
    selectedMembers,
    exactInputs,
    pctInputs,
    shareInputs,
    baseCurrency,
    eligibilityByMember,
    includeOverrideFlag = false,
  } = params;

  return selectedMembers.map((m) => {
    const elig = eligibilityByMember?.get(m.id);
    const overrideEntry =
      includeOverrideFlag && elig ? { isAdminOverride: !elig.eligible } : {};

    if (splitType === "EXACT") {
      return {
        memberId: m.id,
        exactAmountMinor: majorToMinor(
          exactInputs[m.id]?.trim() || "0",
          baseCurrency,
        ),
        ...overrideEntry,
      };
    }
    if (splitType === "PERCENTAGE") {
      return {
        memberId: m.id,
        rawWeightOrBps: Math.round(Number(pctInputs[m.id] || "0") * 100),
        ...overrideEntry,
      };
    }
    if (splitType === "SHARES") {
      return {
        memberId: m.id,
        rawWeightOrBps: Math.round(Number(shareInputs[m.id] || "1") * 100),
        ...overrideEntry,
      };
    }
    return { memberId: m.id, ...overrideEntry };
  });
}
