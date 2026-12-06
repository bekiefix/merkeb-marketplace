// Payment modes and fees — shared by the server and the pages.
//
// 'platform' → buyers pay through Marzeneb; the admin can set a commission
//              (taken from the seller's part) and a service fee (paid by the buyer).
// 'direct'   → "pay each other": buyers send money to the seller's telebirr or
//              bank account; Marzeneb takes nothing.
//
// Percentages are kept as "basis points" (100 = 1%) and money as integer
// santim, exactly like the database, so the numbers always match.

export type PaymentMode = "platform" | "direct";

export type PaymentSettings = {
  mode: PaymentMode;
  commissionBps: number;
  serviceFeeBps: number;
  serviceFeeFixedMinor: number;
  /** Simulated payments allowed (test databases only — never on the live site). */
  testPayments: boolean;
  /** Real payment gateway connected (e.g. "chapa"), or null. */
  gateway: string | null;
};

export const DEFAULT_PAYMENT_SETTINGS: PaymentSettings = { mode: "direct", commissionBps: 0, serviceFeeBps: 0, serviceFeeFixedMinor: 0, testPayments: false, gateway: null };

/** "Pay through Marzeneb" needs a connected gateway (or test payments on a test database). */
export function canUsePlatformMode(s: PaymentSettings) {
  return s.testPayments || s.gateway !== null;
}

/** Highest values the admin may set (the database checks them too). */
export const LIMITS = { commissionBps: 3000, serviceFeeBps: 2000, serviceFeeFixedMinor: 100000 } as const;

/** Same rounding as the database: (amount × bps + 5000) / 10000, whole santim. */
export function percentOf(amountMinor: number, bps: number): number {
  return Math.floor((amountMinor * bps + 5000) / 10000);
}

/** Service fee the buyer pays on top of the order (0 in "pay each other" mode). */
export function serviceFeeMinor(orderTotalMinor: number, s: PaymentSettings): number {
  if (s.mode !== "platform") return 0;
  return percentOf(orderTotalMinor, s.serviceFeeBps) + s.serviceFeeFixedMinor;
}

/** 250 → "2.5" (for showing and for form fields). */
export function bpsToPercentText(bps: number): string {
  return String(Number((bps / 100).toFixed(2)));
}

/** "2.5" → 250. Returns null for anything that isn't 0–max with up to 2 decimals. */
export function parsePercent(text: string, maxBps: number): number | null {
  const v = text.trim().replace(",", ".");
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(v)) return null;
  const bps = Math.round(Number(v) * 100);
  return bps >= 0 && bps <= maxBps ? bps : null;
}

/** "10" or "10.50" birr → 1000 / 1050 santim. Returns null if invalid or above max. */
export function parseBirr(text: string, maxMinor: number): number | null {
  const v = text.trim().replace(",", ".");
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(v)) return null;
  const [whole, frac = ""] = v.split(".");
  const minor = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return minor <= maxMinor ? minor : null;
}

/** Payment methods a seller can add. Bank and wallet names are not translated. */
export const PAYMENT_METHODS = [
  { value: "telebirr", label: "telebirr" },
  { value: "cbe", label: "Commercial Bank of Ethiopia (CBE)" },
  { value: "cbe_birr", label: "CBE Birr" },
  { value: "awash", label: "Awash Bank" },
  { value: "dashen", label: "Dashen Bank" },
  { value: "abyssinia", label: "Bank of Abyssinia" },
  { value: "coop", label: "Cooperative Bank of Oromia" },
  { value: "oromia", label: "Oromia Bank" },
  { value: "amhara", label: "Amhara Bank" },
  { value: "mpesa", label: "M-PESA" },
  { value: "other", label: "Other bank or wallet" },
] as const;

export type PaymentMethod = (typeof PAYMENT_METHODS)[number]["value"];

export function isPaymentMethod(v: string): v is PaymentMethod {
  return PAYMENT_METHODS.some((m) => m.value === v);
}

/** Name to show for an account: the bank's name, or the name the seller typed for "other". */
export function methodName(method: string, providerName?: string | null): string {
  if (method === "other") return providerName?.trim() || "Other";
  return PAYMENT_METHODS.find((m) => m.value === method)?.label ?? method;
}

/** Transaction numbers from telebirr SMS or bank receipts: letters, numbers and . / _ # - */
export const REFERENCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ./_#-]{3,59}$/;
export const ACCOUNT_NUMBER_PATTERN = /^[0-9+][0-9 -]{3,39}$/;
