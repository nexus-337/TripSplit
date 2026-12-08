import type { IncurredPrecision, TripMemberDTO } from "@/contracts/types";
import { formatLocalDateInZone } from "./timezone";

export {
  formatDateTimeInputInZone,
  formatLocalDateInZone,
  formatLocalTimeInZone,
  getTripDayNumber,
  isValidIanaTimeZone,
  localDateTimeToUtcIso,
  zonedDateTimeInputToUtcIso,
} from "./timezone";

export type EligibilityReason =
  | "ELIGIBLE"
  | "JOINED_LATER"
  | "LEFT_EARLY";

export interface MemberEligibilityResult {
  memberId: string;
  eligible: boolean;
  reason: EligibilityReason;
}

export interface EligibilityMemberShape
  extends Pick<TripMemberDTO, "id" | "joinedAt" | "leftAt"> {
  entryStopId?: string | null;
  exitStopId?: string | null;
}

export interface EligibilityEvaluationParams {
  incurredAt: string | Date;
  incurredPrecision: IncurredPrecision;
  timeZone: string;
  expenseStopOrderIndex?: number | null;
  stopOrderById?: Map<string, number>;
}

/**
 * Unified eligibility evaluation:
 * 1. Compares time window `[joinedAt, leftAt]` using calendar-date precision (`DATE`)
 *    or exact UTC instant (`TIMESTAMP`) in `trip.timezone`.
 * 2. When an expense is tagged to a `stopId` and the member has `entryStopId` / `exitStopId`,
 *    enforces `entryOrder <= expenseStopOrder <= exitOrder`.
 */
export function evaluateMemberEligibility(
  member: EligibilityMemberShape,
  params: EligibilityEvaluationParams,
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
  members: EligibilityMemberShape[],
  params: EligibilityEvaluationParams,
): MemberEligibilityResult[] {
  return members.map((member) => evaluateMemberEligibility(member, params));
}
