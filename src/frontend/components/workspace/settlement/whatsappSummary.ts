import type {
  AnalyticsDTO,
  SupportedCurrency,
  TripMemberDTO,
  TripSummaryDTO,
} from "@/contracts/types";
import { formatCurrency } from "@/domain/currency";

export function buildWhatsAppSummary(params: {
  trip: TripSummaryDTO;
  analytics: AnalyticsDTO;
  memberMap: Map<string, TripMemberDTO>;
}): string {
  const { trip, analytics, memberMap } = params;
  const currency: SupportedCurrency = trip.baseCurrency;

  const lines = [
    `*${trip.name}* (${trip.origin} -> ${trip.destination})`,
    `Status: ${trip.status} | Total Cost: ${formatCurrency(analytics.totalCostMinor, currency)}`,
    "",
    `*Per-Person Breakdown:*`,
    ...analytics.memberBreakdown.map(
      (m) =>
        `• ${m.displayName}: Paid ${formatCurrency(m.paidMinor, currency)} | Share ${formatCurrency(m.consumedMinor, currency)} | Net ${m.remainingBalanceMinor >= 0 ? "+" : ""}${formatCurrency(m.remainingBalanceMinor, currency)}`,
    ),
    "",
    `*Settlement Plan:*`,
    ...(analytics.suggestedSettlements.length === 0
      ? ["All settled up! No transfers needed."]
      : analytics.suggestedSettlements.map((tx) => {
          const from = memberMap.get(tx.fromMemberId)?.displayName ?? "Member";
          const to = memberMap.get(tx.toMemberId)?.displayName ?? "Member";
          return `• ${from} pays ${to}: ${formatCurrency(tx.amountMinor, currency)}`;
        })),
  ];

  return lines.join("\n");
}
