import type { SupportedCurrency } from "@/contracts/types";
import { minorToMajorString } from "@/domain/currency";

export function buildUpiPayLink(params: {
  tripName: string;
  baseCurrency: SupportedCurrency;
  recipientName: string;
  upiId: string;
  amountMinor: number;
}): string {
  const query = new URLSearchParams({
    pa: params.upiId.trim(),
    pn: params.recipientName,
    am: minorToMajorString(params.amountMinor, params.baseCurrency),
    cu: params.baseCurrency,
    tn: `TripSplit: ${params.tripName}`,
  });
  return `upi://pay?${query.toString()}`;
}
