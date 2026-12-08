export function formatShortDateTime(
  iso: string | Date,
  timeZone: string,
  options?: { includeTime?: boolean; includeYear?: boolean },
): string {
  const date = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(date.getTime())) return String(iso);
  const { includeTime = true, includeYear = false } = options ?? {};
  return date.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    ...(includeYear ? { year: "numeric" } : {}),
    ...(includeTime ? { hour: "2-digit", minute: "2-digit" } : {}),
    timeZone,
  });
}

export function formatDuration(mins: number | null): string | null {
  if (!mins || mins <= 0) return null;
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const rem = mins % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (rem > 0 && days === 0) parts.push(`${rem}m`);
  return parts.join(" ") || "0m";
}

export function extractInviteCode(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/\/join\/([A-Za-z0-9_-]+)/);
  if (match?.[1]) return match[1].toUpperCase();
  return trimmed.toUpperCase();
}

export function toLocalDateInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
