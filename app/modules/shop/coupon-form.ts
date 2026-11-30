// Discount codes: form reading and labels (safe for the browser).
import { parseMoneyToMinor } from "../catalog/listing-form";
import { formatMoney } from "../../lib/money";
import type { MessageKey } from "../../i18n/translate";

export type CouponRow = {
  id: string;
  code: string;
  kind: "percent" | "fixed";
  percent_off: number | null;
  amount_off_minor: number | null;
  min_subtotal_minor: number;
  starts_at: string;
  ends_at: string | null;
  max_uses: number | null;
  max_uses_per_buyer: number;
  times_used: number;
  is_active: boolean;
  created_at: string;
};

const birr = (minor: number) => formatMoney({ amountMinor: minor, currency: "ETB" });

export function describeDiscount(c: Pick<CouponRow, "kind" | "percent_off" | "amount_off_minor">) {
  return c.kind === "percent" ? `${c.percent_off}% off` : `${birr(c.amount_off_minor ?? 0)} off`;
}

/** "Active", "Off", "Expired", "Scheduled", "Used up" */
export function couponState(c: CouponRow, now = Date.now()) {
  if (!c.is_active) return { label: "Off", className: "bg-slate-100 text-slate-600" };
  if (c.ends_at && new Date(c.ends_at).getTime() <= now) return { label: "Expired", className: "bg-slate-100 text-slate-600" };
  if (new Date(c.starts_at).getTime() > now) return { label: "Scheduled", className: "bg-gold-100 text-gold-900" };
  if (c.max_uses !== null && c.times_used >= c.max_uses) return { label: "Used up", className: "bg-slate-100 text-slate-600" };
  return { label: "Active", className: "bg-brand-100 text-brand-800" };
}

export type CouponFormErrors = Partial<Record<"code" | "amount" | "minSubtotal" | "endsOn" | "maxUses" | "perBuyer" | "form", string>>;

/** Reads the "new code" form. Dates are days in Ethiopian time (end of day). */
export function readCouponForm(form: FormData) {
  const code = String(form.get("code") ?? "").trim().toUpperCase();
  const kind = form.get("kind") === "fixed" ? "fixed" : "percent";
  const amountText = String(form.get("amount") ?? "").trim();
  const minText = String(form.get("minSubtotal") ?? "").trim();
  const endsOn = String(form.get("endsOn") ?? "").trim();
  const maxUsesText = String(form.get("maxUses") ?? "").trim();
  const perBuyerText = String(form.get("perBuyer") ?? "1").trim();
  const errors: CouponFormErrors = {};

  if (!/^[A-Z0-9]{4,20}$/.test(code)) errors.code = "Use 4–20 letters and numbers only, e.g. SAVE10.";

  let percent: number | null = null;
  let amountMinor: number | null = null;
  if (kind === "percent") {
    percent = /^\d{1,2}$/.test(amountText) ? Number(amountText) : NaN;
    if (!Number.isInteger(percent) || percent < 1 || percent > 90) errors.amount = "Enter a percentage from 1 to 90.";
  } else {
    amountMinor = parseMoneyToMinor(amountText) ?? null;
    if (amountMinor === null || amountMinor < 100) errors.amount = "Enter an amount of at least 1 birr.";
  }

  let minSubtotalMinor = 0;
  if (minText) {
    const m = parseMoneyToMinor(minText) ?? null;
    if (m === null) errors.minSubtotal = "Enter an amount in birr, or leave empty.";
    else minSubtotalMinor = m;
  }

  let endsAt: string | null = null;
  if (endsOn) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(endsOn)) errors.endsOn = "Choose a date.";
    else {
      endsAt = `${endsOn}T23:59:59+03:00`; // end of that day in Ethiopia
      if (new Date(endsAt).getTime() <= Date.now()) errors.endsOn = "The end date must be in the future.";
    }
  }

  let maxUses: number | null = null;
  if (maxUsesText) {
    maxUses = /^\d{1,6}$/.test(maxUsesText) ? Number(maxUsesText) : NaN;
    if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 100000) errors.maxUses = "Enter a number from 1 to 100,000, or leave empty.";
  }

  const perBuyer = /^\d{1,2}$/.test(perBuyerText) ? Number(perBuyerText) : NaN;
  if (!Number.isInteger(perBuyer) || perBuyer < 1 || perBuyer > 10) errors.perBuyer = "Choose 1 to 10.";

  return {
    values: { code, kind, amountText, minText, endsOn, maxUsesText, perBuyerText },
    record: {
      code,
      kind,
      percent_off: percent,
      amount_off_minor: amountMinor,
      min_subtotal_minor: minSubtotalMinor,
      ends_at: endsAt,
      max_uses: maxUses,
      max_uses_per_buyer: perBuyer,
    },
    errors,
  };
}

type Translator = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** Friendly text for the database's COUPON_* codes (translated when t is given). */
export function couponErrorText(message: string, t?: Translator) {
  const [code, detail] = message.split(":");
  if (t) {
    const keys: Record<string, MessageKey> = {
      COUPON_NOT_FOUND: "coupon.not_found",
      COUPON_INACTIVE: "coupon.inactive",
      COUPON_NOT_STARTED: "coupon.not_started",
      COUPON_EXPIRED: "coupon.expired",
      COUPON_USED_UP: "coupon.used_up",
      COUPON_ALREADY_USED: "coupon.already_used",
      COUPON_MIN_SUBTOTAL: "coupon.min_subtotal",
    };
    const key = keys[code];
    return key ? t(key, { amount: birr(Number(detail) || 0) }) : null;
  }
  switch (code) {
    case "COUPON_NOT_FOUND": return "This code doesn't exist for the stores in your cart.";
    case "COUPON_INACTIVE": return "This code is switched off by the seller.";
    case "COUPON_NOT_STARTED": return "This code isn't active yet.";
    case "COUPON_EXPIRED": return "This code has expired.";
    case "COUPON_USED_UP": return "This code has been used up.";
    case "COUPON_ALREADY_USED": return "You've already used this code.";
    case "COUPON_MIN_SUBTOTAL": return `This code needs at least ${birr(Number(detail) || 0)} from that store.`;
    default: return null;
  }
}
