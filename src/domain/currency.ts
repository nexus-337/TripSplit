import type { SupportedCurrency } from "@/contracts/types";

export interface CurrencyMeta {
  code: SupportedCurrency;
  symbol: string;
  name: string;
  decimals: number;
  locale: string;
  defaultRateToInr: number;
}

export const CURRENCY_META: Record<SupportedCurrency, CurrencyMeta> = {
  INR: { code: "INR", symbol: "₹", name: "Indian Rupee", decimals: 2, locale: "en-IN", defaultRateToInr: 1 },
  USD: { code: "USD", symbol: "$", name: "US Dollar", decimals: 2, locale: "en-US", defaultRateToInr: 85.0 },
  EUR: { code: "EUR", symbol: "€", name: "Euro", decimals: 2, locale: "en-IE", defaultRateToInr: 91.5 },
  GBP: { code: "GBP", symbol: "£", name: "British Pound", decimals: 2, locale: "en-GB", defaultRateToInr: 108.0 },
  AED: { code: "AED", symbol: "AED", name: "UAE Dirham", decimals: 2, locale: "en-AE", defaultRateToInr: 23.15 },
  THB: { code: "THB", symbol: "฿", name: "Thai Baht", decimals: 2, locale: "th-TH", defaultRateToInr: 2.5 },
  SGD: { code: "SGD", symbol: "S$", name: "Singapore Dollar", decimals: 2, locale: "en-SG", defaultRateToInr: 63.5 },
  JPY: { code: "JPY", symbol: "¥", name: "Japanese Yen", decimals: 0, locale: "ja-JP", defaultRateToInr: 0.56 },
  AUD: { code: "AUD", symbol: "A$", name: "Australian Dollar", decimals: 2, locale: "en-AU", defaultRateToInr: 55.0 },
  CAD: { code: "CAD", symbol: "C$", name: "Canadian Dollar", decimals: 2, locale: "en-CA", defaultRateToInr: 61.0 },
  KWD: { code: "KWD", symbol: "KD", name: "Kuwaiti Dinar", decimals: 3, locale: "en-KW", defaultRateToInr: 277.0 },
};

export function getCurrencyMeta(code: SupportedCurrency): CurrencyMeta {
  return CURRENCY_META[code];
}

export function getCurrencyDecimals(code: SupportedCurrency): number {
  return CURRENCY_META[code].decimals;
}

export function getDefaultFxRate(
  originalCurrency: SupportedCurrency,
  baseCurrency: SupportedCurrency,
): number {
  if (originalCurrency === baseCurrency) return 1;
  const origInr = CURRENCY_META[originalCurrency].defaultRateToInr;
  const baseInr = CURRENCY_META[baseCurrency].defaultRateToInr;
  return Number((origInr / baseInr).toFixed(6));
}

export function rateToMicros(rate: number): number {
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error("FX rate must be a positive finite number");
  }
  const micros = Math.round(rate * 1_000_000);
  if (micros <= 0) {
    throw new Error("FX rate is too small");
  }
  return micros;
}

export function microsToRate(fxRateMicros: number): number {
  return fxRateMicros / 1_000_000;
}

/**
 * Parses a decimal string or number (e.g. "123.45") into exact integer minor units
 * without binary floating-point drift (e.g. 19.99 * 100 === 1999).
 */
export function majorToMinor(
  input: string | number,
  currencyCode: SupportedCurrency,
): number {
  const decimals = getCurrencyDecimals(currencyCode);
  const raw = typeof input === "number" ? String(input) : input.trim();
  if (!raw || !/^-?\d+(\.\d+)?$/.test(raw)) {
    throw new Error(`Invalid monetary amount: "${raw}"`);
  }

  const negative = raw.startsWith("-");
  const unsigned = negative ? raw.slice(1) : raw;
  const [wholePart, fracPart = ""] = unsigned.split(".");

  if (decimals === 0) {
    const rounded = Number(wholePart) + (fracPart.length > 0 && Number(fracPart[0]) >= 5 ? 1 : 0);
    return negative ? -rounded : rounded;
  }

  const padded = (fracPart + "0".repeat(decimals + 1)).slice(0, decimals + 1);
  const kept = padded.slice(0, decimals);
  const roundDigit = Number(padded[decimals]);
  let minor = Number(wholePart) * 10 ** decimals + Number(kept);
  if (roundDigit >= 5) {
    minor += 1;
  }
  return negative ? -minor : minor;
}

export function minorToMajorNumber(
  minor: number,
  currencyCode: SupportedCurrency,
): number {
  const decimals = getCurrencyDecimals(currencyCode);
  return minor / 10 ** decimals;
}

export function minorToMajorString(
  minor: number,
  currencyCode: SupportedCurrency,
): string {
  const decimals = getCurrencyDecimals(currencyCode);
  const negative = minor < 0;
  const abs = Math.abs(Math.trunc(minor));
  if (decimals === 0) {
    return `${negative ? "-" : ""}${abs}`;
  }
  const factor = 10 ** decimals;
  const whole = Math.floor(abs / factor);
  const frac = String(abs % factor).padStart(decimals, "0");
  return `${negative ? "-" : ""}${whole}.${frac}`;
}

export function formatCurrency(
  minor: number,
  currencyCode: SupportedCurrency,
): string {
  const meta = getCurrencyMeta(currencyCode);
  const major = minorToMajorNumber(minor, currencyCode);
  const formatted = new Intl.NumberFormat(meta.locale, {
    style: "currency",
    currency: meta.code,
    minimumFractionDigits: meta.decimals,
    maximumFractionDigits: meta.decimals,
  }).format(Math.abs(major));

  return minor < 0 ? `-${formatted}` : formatted;
}

/**
 * Deterministic ISO-4217 scaled conversion from original currency minor units
 * to trip base currency minor units using BigInt half-up rounding.
 */
export function convertMinorToBase(params: {
  originalAmountMinor: number;
  originalCurrency: SupportedCurrency;
  baseCurrency: SupportedCurrency;
  fxRateMicros: number;
}): number {
  const { originalAmountMinor, originalCurrency, baseCurrency, fxRateMicros } = params;
  if (!Number.isInteger(originalAmountMinor) || originalAmountMinor < 0) {
    throw new Error("originalAmountMinor must be a non-negative integer");
  }
  if (!Number.isInteger(fxRateMicros) || fxRateMicros <= 0) {
    throw new Error("fxRateMicros must be a positive integer");
  }
  if (originalCurrency === baseCurrency && fxRateMicros === 1_000_000) {
    return originalAmountMinor;
  }

  const origDecimals = getCurrencyDecimals(originalCurrency);
  const baseDecimals = getCurrencyDecimals(baseCurrency);
  const amount = BigInt(originalAmountMinor);
  const rate = BigInt(fxRateMicros);
  const microScale = 1_000_000n;

  if (baseDecimals >= origDecimals) {
    const scale = 10n ** BigInt(baseDecimals - origDecimals);
    const numerator = amount * rate * scale;
    const rounded = (numerator + microScale / 2n) / microScale;
    return Number(rounded);
  }

  const invScale = 10n ** BigInt(origDecimals - baseDecimals);
  const denominator = microScale * invScale;
  const numerator = amount * rate;
  const rounded = (numerator + denominator / 2n) / denominator;
  return Number(rounded);
}
