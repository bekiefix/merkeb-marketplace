// Reading and changing the payment mode (server-only).
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ACCOUNT_NUMBER_PATTERN,
  DEFAULT_PAYMENT_SETTINGS,
  isPaymentMethod,
  LIMITS,
  parseBirr,
  parsePercent,
  type PaymentSettings,
} from "./settings";

/** The current mode and fees (anyone may read them). */
export async function getPaymentSettings(supabase: SupabaseClient): Promise<PaymentSettings> {
  const [{ data }, { data: gws }] = await Promise.all([
    supabase.rpc("payment_settings"),
    supabase.from("payment_gateways").select("name").eq("enabled", true).order("sort"),
  ]);
  const enabled = ((gws as { name: string }[] | null) ?? []).map((g) => g.name);
  type Row = { payment_mode: string; commission_bps: number; service_fee_bps: number; service_fee_fixed_minor: number; test_payments_enabled: boolean; gateway_name: string | null };
  const row = (data as Row[] | null)?.[0];
  if (!row) return DEFAULT_PAYMENT_SETTINGS;
  return {
    mode: row.payment_mode === "direct" ? "direct" : "platform",
    commissionBps: Number(row.commission_bps),
    serviceFeeBps: Number(row.service_fee_bps),
    serviceFeeFixedMinor: Number(row.service_fee_fixed_minor),
    testPayments: row.test_payments_enabled === true,
    // Switched-on gateways (Chapa, Stripe, PayPal) — or the older single gateway name
    gateway: enabled.length > 0 ? enabled.join(", ") : (row.gateway_name ?? null),
  };
}

export type SettingsFormErrors = Partial<Record<"mode" | "commission" | "feePercent" | "feeFixed" | "reason", string>>;

/** Reads the admin form. Commission and fees are kept even in "pay each other" mode (used again when switching back). */
export function readSettingsForm(form: FormData) {
  const mode = String(form.get("mode") ?? "");
  const commission = parsePercent(String(form.get("commission") ?? "0"), LIMITS.commissionBps);
  const feePercent = parsePercent(String(form.get("feePercent") ?? "0"), LIMITS.serviceFeeBps);
  const feeFixed = parseBirr(String(form.get("feeFixed") ?? "0"), LIMITS.serviceFeeFixedMinor);
  const reason = String(form.get("reason") ?? "").trim().slice(0, 1000);

  const errors: SettingsFormErrors = {};
  if (mode !== "platform" && mode !== "direct") errors.mode = "Choose how buyers pay.";
  if (commission === null) errors.commission = `Enter a commission from 0 to ${LIMITS.commissionBps / 100}% (up to 2 decimals).`;
  if (feePercent === null) errors.feePercent = `Enter a service fee from 0 to ${LIMITS.serviceFeeBps / 100}%.`;
  if (feeFixed === null) errors.feeFixed = `Enter a fixed fee from 0 to ${LIMITS.serviceFeeFixedMinor / 100} birr.`;
  if (reason.length < 5) errors.reason = "Write why you are changing this (at least 5 characters). It is saved in the audit log.";
  return {
    errors,
    values: { mode: mode as PaymentSettings["mode"], commissionBps: commission ?? 0, serviceFeeBps: feePercent ?? 0, serviceFeeFixedMinor: feeFixed ?? 0, reason },
  };
}

export async function savePaymentSettings(supabase: SupabaseClient, v: ReturnType<typeof readSettingsForm>["values"]) {
  const { error } = await supabase.rpc("admin_update_payment_settings", {
    new_mode: v.mode,
    new_commission_bps: v.commissionBps,
    new_service_fee_bps: v.serviceFeeBps,
    new_service_fee_fixed: v.serviceFeeFixedMinor,
    reason: v.reason,
  });
  return error?.message ?? null;
}

// --- Sellers' payment accounts --------------------------------------------

export type PaymentAccount = {
  id: string;
  method: string;
  provider_name: string | null;
  account_name: string;
  account_number: string;
  created_at: string;
};

export async function listStoreAccounts(supabase: SupabaseClient, storeId: string) {
  const { data } = await supabase
    .from("seller_payment_accounts")
    .select("id, method, provider_name, account_name, account_number, created_at")
    .eq("store_id", storeId)
    .order("created_at");
  return (data as PaymentAccount[] | null) ?? [];
}

export type AccountFormErrors = Partial<Record<"method" | "providerName" | "accountName" | "accountNumber" | "form", string>>;

export function readAccountForm(form: FormData) {
  const method = String(form.get("method") ?? "");
  const providerName = String(form.get("providerName") ?? "").trim();
  const accountName = String(form.get("accountName") ?? "").trim();
  const accountNumber = String(form.get("accountNumber") ?? "").trim().replace(/\s+/g, " ");
  const errors: AccountFormErrors = {};
  if (!isPaymentMethod(method)) errors.method = "Choose telebirr, a bank or a wallet.";
  if (method === "other" && (providerName.length < 2 || providerName.length > 60)) errors.providerName = "Enter the bank or wallet name.";
  if (accountName.length < 2 || accountName.length > 80) errors.accountName = "Enter the name on the account (as the buyer will see it in their app).";
  if (!ACCOUNT_NUMBER_PATTERN.test(accountNumber)) errors.accountNumber = "Enter the phone or account number (numbers only, spaces allowed).";
  return { errors, values: { method, providerName, accountName, accountNumber } };
}

export function accountErrorText(message: string) {
  if (message.includes("TOO_MANY_ACCOUNTS")) return "You can add up to 6 accounts. Remove one first.";
  if (message.includes("ACCOUNT_EXISTS")) return "You already added this account.";
  if (message.includes("ACCOUNT_SUSPENDED")) return "Your account is suspended. Please contact support.";
  if (message.includes("NO_STORE")) return "Open your store first.";
  if (message.includes("INVALID_ACCOUNT")) return "Check the account details and try again.";
  return "Something went wrong. Please try again.";
}

// --- Direct payments on orders --------------------------------------------

export type OrderPaymentAccount = { seller_order_id: string; method: string; provider_name: string | null; account_name: string; account_number: string };

/** The accounts of the sellers in the buyer's own "pay each other" order. */
export async function getOrderPaymentAccounts(supabase: SupabaseClient, orderId: string) {
  const { data } = await supabase.rpc("order_payment_accounts", { target_order: orderId });
  return (data as OrderPaymentAccount[] | null) ?? [];
}

/** Database error → phrase key for the buyer's order page. */
export function directPaymentErrorKey(message: string) {
  if (message.includes("INVALID_REFERENCE")) return "order.direct_err_reference" as const;
  if (message.includes("INVALID_METHOD")) return "order.direct_err_method" as const;
  if (message.includes("PAYMENT_ALREADY_HANDLED")) return "order.direct_err_handled" as const;
  return "order.direct_err_generic" as const;
}
