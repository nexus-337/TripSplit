import type { IncurredPrecision, TripMemberDTO } from "@/contracts/types";

export type EligibilityReason =
  | "ELIGIBLE"
  | "JOINED_LATER"
  | "LEFT_EARLY";

export interface MemberEligibilityResult {
  memberId: string;
  eligible: boolean;
  reason: EligibilityReason;
}

/**
 * Formats an instant into YYYY-MM-DD in the given IANA timezone (e.g. Asia/Kolkata).
 */
export function formatLocalDateInZone(
  instant: Date | string,
  timeZone: string,
): string {
  const date = typeof instant === "string" ? new Date(instant) : instant;
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid date passed to formatLocalDateInZone: ${String(instant)}`);
  }

  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;
  return `${year}-${month}-${day}`;
}

export function getTripDayNumber(
  instant: Date | string,
  tripStartDate: string,
  timeZone: string,
): number {
  const localDate = formatLocalDateInZone(instant, timeZone);
  const [ly, lm, ld] = localDate.split("-").map(Number);
  const [sy, sm, sd] = tripStartDate.split("-").map(Number);
  const localUtcMidnight = Date.UTC(ly, lm - 1, ld);
  const startUtcMidnight = Date.UTC(sy, sm - 1, sd);
  return Math.floor((localUtcMidnight - startUtcMidnight) / 86_400_000) + 1;
}

/**
 * Unified eligibility evaluation:
 * 1. Compares time window [joinedAt, leftAt] using calendar-date precision (`DATE`)
 *    or exact UTC instant (`TIMESTAMP`) in `trip.timezone`.
 * 2. When an expense is tagged to a `stopId` and the member has `entryStopId` / `exitStopId`,
 *    enforces `entryOrder <= expenseStopOrder <= exitOrder` cleanly.
 */
export function evaluateMemberEligibility(
  member: Pick<TripMemberDTO, "id" | "joinedAt" | "leftAt"> & {
    entryStopId?: string | null;
    exitStopId?: string | null;
  },
  params: {
    incurredAt: string | Date;
    incurredPrecision: IncurredPrecision;
    timeZone: string;
    expenseStopOrderIndex?: number | null;
    stopOrderById?: Map<string, number>;
  },
): MemberEligibilityResult {
  const {
    incurredAt,
    incurredPrecision,
    timeZone,
    expenseStopOrderIndex,
    stopOrderById,
  } = params;

  if (incurredPrecision === "DATE") {
    const expenseDay = formatLocalDateInZone(incurredAt, timeZone);
    const joinedDay = formatLocalDateInZone(member.joinedAt, timeZone);
    if (expenseDay < joinedDay) {
      return { memberId: member.id, eligible: false, reason: "JOINED_LATER" };
    }
    if (member.leftAt) {
      const leftDay = formatLocalDateInZone(member.leftAt, timeZone);
      if (expenseDay > leftDay) {
        return { memberId: member.id, eligible: false, reason: "LEFT_EARLY" };
      }
    }
  } else {
    const expenseMs = new Date(incurredAt).getTime();
    const joinedMs = new Date(member.joinedAt).getTime();
    if (expenseMs < joinedMs) {
      return { memberId: member.id, eligible: false, reason: "JOINED_LATER" };
    }
    if (member.leftAt) {
      const leftMs = new Date(member.leftAt).getTime();
      if (expenseMs > leftMs) {
        return { memberId: member.id, eligible: false, reason: "LEFT_EARLY" };
      }
    }
  }

  // Stop-index bounds check when expense is tied to a stop
  if (expenseStopOrderIndex != null && stopOrderById) {
    const entryOrder = member.entryStopId
      ? stopOrderById.get(member.entryStopId)
      : undefined;
    const exitOrder = member.exitStopId
      ? stopOrderById.get(member.exitStopId)
      : undefined;

    if (entryOrder != null && expenseStopOrderIndex < entryOrder) {
      return { memberId: member.id, eligible: false, reason: "JOINED_LATER" };
    }
    if (exitOrder != null && expenseStopOrderIndex > exitOrder) {
      return { memberId: member.id, eligible: false, reason: "LEFT_EARLY" };
    }
  }

  return { memberId: member.id, eligible: true, reason: "ELIGIBLE" };
}

export function evaluateGroupEligibility(
  members: Array<
    Pick<TripMemberDTO, "id" | "joinedAt" | "leftAt"> & {
      entryStopId?: string | null;
      exitStopId?: string | null;
    }
  >,
  params: {
    incurredAt: string | Date;
    incurredPrecision: IncurredPrecision;
    timeZone: string;
    expenseStopOrderIndex?: number | null;
    stopOrderById?: Map<string, number>;
  },
): MemberEligibilityResult[] {
  return members.map((member) => evaluateMemberEligibility(member, params));
}
