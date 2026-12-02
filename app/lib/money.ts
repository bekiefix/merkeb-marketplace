// Money helpers for Marzeneb.
//
// RULE: money is ALWAYS stored as an integer number of minor units
// (ETB 1,250.50 is stored as 125050 santim) together with a currency code.
// Never do money calculations with decimal (floating-point) numbers.

export type CurrencyCode = "ETB" | "USD" | "EUR" | "GBP";

export type Money = {
  amountMinor: number; // integer, e.g. 125050 = 1,250.50
  currency: CurrencyCode;
};

// How many minor units make one major unit (ETB 1 = 100 santim).
const MINOR_UNITS: Record<CurrencyCode, number> = {
  ETB: 100,
  USD: 100,
  EUR: 100,
  GBP: 100,
};

/** Format money for display only. Example: formatMoney({amountMinor: 125050, currency: "ETB"}) → "ETB 1,250.50" */
export function formatMoney(money: Money, locale = "en"): string {
  if (!Number.isInteger(money.amountMinor)) {
    throw new Error("amountMinor must be an integer");
  }
  const major = money.amountMinor / MINOR_UNITS[money.currency];
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: money.currency,
    currencyDisplay: "code",
  }).format(major);
}

/** Whole-number discount percentage between the original and the sale price (integer math). */
export function discountPercent(original: Money, sale: Money): number {
  if (original.currency !== sale.currency || original.amountMinor <= 0) return 0;
  const saved = original.amountMinor - sale.amountMinor;
  if (saved <= 0) return 0;
  return Math.floor((saved * 100) / original.amountMinor);
}
