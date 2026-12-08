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
 * Parses a decimal string or number (e.g. "123.45", ".50", "5.", 1e-2) into
 * exact integer minor units without binary floating-point drift (e.g. 19.99 * 100 === 1999).
 */
export function majorToMinor(
  input: string | number,
  currencyCode: SupportedCurrency,
): number {
  const decimals = getCurrencyDecimals(currencyCode);
  if (typeof input === "number" && !Number.isFinite(input)) {
    throw new Error(`Invalid monetary amount: "${String(input)}"`);
  }
  const raw = typeof input === "number" ? String(input) : input.trim();
  const match = raw.match(
    /^(-?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/,
  );
  if (!raw || !match) {
    throw new Error(`Invalid monetary amount: "${raw}"`);
  }

  const negative = match[1] === "-";
  const wholeDigits = match[2] ?? "0";
  const fracDigits = match[3] ?? match[4] ?? "";
  const exponent = match[5] ? Number.parseInt(match[5], 10) : 0;
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 30) {
    throw new Error(`Invalid monetary amount exponent: "${raw}"`);
  }

  // Represent value as digits * 10^decimalOffset where decimal point sits after `digits.length + decimalOffset`
  // Shift decimal point right by `exponent`
  const combinedDigits = `${wholeDigits}${fracDigits}`;
  const pointPos = wholeDigits.length + exponent;

  // Target minor units = value * 10^decimals => shift pointPos right by `decimals`
  const minorPointPos = pointPos + decimals;

  let keptDigits: string;
  let roundDigitChar: string;
  if (minorPointPos <= 0) {
    keptDigits = "0";
    roundDigitChar =
      minorPointPos === 0 ? (combinedDigits[0] ?? "0") : "0";
  } else if (minorPointPos >= combinedDigits.length) {
    keptDigits =
      combinedDigits + "0".repeat(minorPointPos - combinedDigits.length);
    roundDigitChar = "0";
  } else {
    keptDigits = combinedDigits.slice(0, minorPointPos);
    roundDigitChar = combinedDigits[minorPointPos] ?? "0";
  }

  let minor = Number(keptDigits);
  if (Number(roundDigitChar) >= 5) {
    minor += 1;
  }
  if (!Number.isSafeInteger(minor)) {
    throw new Error(`Monetary amount exceeds safe integer range: "${raw}"`);
  }
  if (minor === 0) {
    return 0;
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

  let rounded: bigint;
  if (baseDecimals >= origDecimals) {
    const scale = 10n ** BigInt(baseDecimals - origDecimals);
    const numerator = amount * rate * scale;
    rounded = (numerator + microScale / 2n) / microScale;
  } else {
    const invScale = 10n ** BigInt(origDecimals - baseDecimals);
    const denominator = microScale * invScale;
    const numerator = amount * rate;
    rounded = (numerator + denominator / 2n) / denominator;
  }

  if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Converted monetary amount exceeds safe integer range");
  }
  return Number(rounded);
}
