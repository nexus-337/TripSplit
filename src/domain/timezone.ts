const formatterCache = new Map<string, Intl.DateTimeFormat>();
const MAX_FORMATTER_CACHE_SIZE = 64;

function getCachedFormatter(
  cacheKey: string,
  locale: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const cached = formatterCache.get(cacheKey);
  if (cached) return cached;

  if (formatterCache.size >= MAX_FORMATTER_CACHE_SIZE) {
    const oldestKey = formatterCache.keys().next().value;
    if (oldestKey !== undefined) {
      formatterCache.delete(oldestKey);
    }
  }
  const formatter = new Intl.DateTimeFormat(locale, options);
  formatterCache.set(cacheKey, formatter);
  return formatter;
}

function toValidDate(instant: Date | string, caller: string): Date {
  const date = typeof instant === "string" ? new Date(instant) : instant;
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid date passed to ${caller}: ${String(instant)}`);
  }
  return date;
}

function getPartValue(
  parts: Intl.DateTimeFormatPart[],
  type: Intl.DateTimeFormatPartTypes,
): string | undefined {
  return parts.find((p) => p.type === type)?.value;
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
    getCachedFormatter(`validate|${trimmed}`, "en-US", { timeZone: trimmed });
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
  const date = toValidDate(instant, "formatLocalDateInZone");
  const formatter = getCachedFormatter(`date|${timeZone}`, "en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = formatter.formatToParts(date);
  return `${getPartValue(parts, "year")}-${getPartValue(parts, "month")}-${getPartValue(parts, "day")}`;
}

/**
 * Formats an instant into HH:mm (24h) in the given IANA timezone.
 */
export function formatLocalTimeInZone(
  instant: Date | string,
  timeZone: string,
): string {
  const date = toValidDate(instant, "formatLocalTimeInZone");
  const formatter = getCachedFormatter(`time|${timeZone}`, "en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const hour = getPartValue(parts, "hour") ?? "12";
  const min = getPartValue(parts, "minute") ?? "00";
  return `${hour === "24" ? "00" : hour}:${min}`;
}

/**
 * Formats an instant into "YYYY-MM-DDTHH:mm" for `<input type="datetime-local">`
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

  const formatter = getCachedFormatter(`wall|${timeZone}`, "en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

  let guess = desiredUtcWall;
  for (let i = 0; i < 3; i++) {
    const zoneParts = formatter.formatToParts(new Date(guess));
    const zy = Number(getPartValue(zoneParts, "year"));
    const zm = Number(getPartValue(zoneParts, "month"));
    const zd = Number(getPartValue(zoneParts, "day"));
    let zh = Number(getPartValue(zoneParts, "hour"));
    if (zh === 24) zh = 0;
    const zmin = Number(getPartValue(zoneParts, "minute"));
    const zsec = Number(getPartValue(zoneParts, "second"));

    const wallInZone = Date.UTC(zy, zm - 1, zd, zh, zmin, zsec);
    const diff = desiredUtcWall - wallInZone;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess).toISOString();
}

/**
 * Converts a `<input type="datetime-local">` value ("YYYY-MM-DDTHH:mm")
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

/**
 * Computes the 1-based trip day index for `instant` relative to `tripStartDate` in `timeZone`.
 */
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
