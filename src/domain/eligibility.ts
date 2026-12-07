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
 * Checks whether a string is a valid IANA timezone identifier accepted by Intl.DateTimeFormat.
 * Rejects ambiguous short abbreviations (like "IST" or "PST") by requiring Area/Location or UTC/GMT.
 */
export function isValidIanaTimeZone(timeZone: string): boolean {
  const trimmed = timeZone.trim();
  if (!trimmed) return false;
  if (trimmed !== "UTC" && trimmed !== "GMT" && !trimmed.includes("/")) {
    return false;
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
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

/**
 * Formats an instant into HH:mm (24h) in the given IANA timezone.
 */
export function formatLocalTimeInZone(
  instant: Date | string,
  timeZone: string,
): string {
  const date = typeof instant === "string" ? new Date(instant) : instant;
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid date passed to formatLocalTimeInZone: ${String(instant)}`);
  }
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const hour = parts.find((p) => p.type === "hour")?.value ?? "12";
  const min = parts.find((p) => p.type === "minute")?.value ?? "00";
  return `${hour === "24" ? "00" : hour}:${min}`;
}

/**
 * Formats an instant into "YYYY-MM-DDTHH:mm" for <input type="datetime-local">
 * in the trip's IANA timezone rather than the user's browser timezone.
 */
export function formatDateTimeInputInZone(
  iso: string | Date | null,
  timeZone: string,
): string {
  if (!iso) return "";
  const d = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return "";
  return `${formatLocalDateInZone(d, timeZone)}T${formatLocalTimeInZone(d, timeZone)}`;
}

/**
 * Converts a YYYY-MM-DD date + HH:mm wall clock time in `timeZone` to a UTC ISO string.
 */
export function localDateTimeToUtcIso(
  dateStr: string,
  timeStr: string,
  timeZone: string,
): string {
  const safeTime = /^\d{2}:\d{2}$/.test(timeStr) ? timeStr : "12:00";
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm] = safeTime.split(":").map(Number);
  const desiredUtcWall = Date.UTC(y, m - 1, d, hh, mm, 0);
  if (Number.isNaN(desiredUtcWall)) {
    throw new Error(`Invalid date/time input: ${dateStr} ${timeStr}`);
  }

  let guess = desiredUtcWall;
  for (let i = 0; i < 3; i++) {
    const dt = new Date(guess);
    const zoneParts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).formatToParts(dt);

    const zy = Number(zoneParts.find((p) => p.type === "year")?.value);
    const zm = Number(zoneParts.find((p) => p.type === "month")?.value);
    const zd = Number(zoneParts.find((p) => p.type === "day")?.value);
    let zh = Number(zoneParts.find((p) => p.type === "hour")?.value);
    if (zh === 24) zh = 0;
    const zmin = Number(zoneParts.find((p) => p.type === "minute")?.value);
    const zsec = Number(zoneParts.find((p) => p.type === "second")?.value);

    const wallInZone = Date.UTC(zy, zm - 1, zd, zh, zmin, zsec);
    const diff = desiredUtcWall - wallInZone;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess).toISOString();
}

/**
 * Converts a <input type="datetime-local"> value ("YYYY-MM-DDTHH:mm")
 * interpreted in `timeZone` into a UTC ISO string.
 */
export function zonedDateTimeInputToUtcIso(
  dateTimeInput: string,
  timeZone: string,
): string {
  const trimmed = dateTimeInput.trim();
  const [datePart, timePart = "00:00"] = trimmed.split("T");
  return localDateTimeToUtcIso(datePart, timePart.slice(0, 5), timeZone);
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
