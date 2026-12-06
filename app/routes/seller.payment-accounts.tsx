import { useState } from "react";
import { data, Form, useNavigation } from "react-router";
import type { Route } from "./+types/seller.payment-accounts";
import { SiteHeader } from "../components/SiteHeader";
import { requireUser } from "../modules/auth/session.server";
import { requireMyStore } from "../modules/catalog/seller-listings.server";
import {
  accountErrorText,
  getPaymentSettings,
  listStoreAccounts,
  readAccountForm,
  type AccountFormErrors,
} from "../modules/payments/settings.server";
import { methodName, PAYMENT_METHODS } from "../modules/payments/settings";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Payment accounts — Seller — Marzeneb" }, { name: "robots", content: "noindex" }];
}

const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request }: Route.LoaderArgs) {
  const { user, supabase, headers } = await requireUser(request);
  const store = await requireMyStore(supabase, user.id, headers);
  const [accounts, settings, { data: profile }] = await Promise.all([
    listStoreAccounts(supabase, store.id),
    getPaymentSettings(supabase),
    supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle(),
  ]);
  return data(
    { displayName: profile?.display_name ?? user.email ?? "Seller", accounts, mode: settings.mode },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  const form = await request.formData();

  if (form.get("intent") === "remove") {
    const id = String(form.get("id") ?? "");
    const { error } = UUID.test(id) ? await supabase.rpc("seller_remove_payment_account", { target_account: id }) : { error: { message: "NOT_FOUND" } };
    return data({ ok: !error, message: error ? accountErrorText(error.message) : "Account removed.", errors: {} as AccountFormErrors }, { headers });
  }

  const { errors, values } = readAccountForm(form);
  if (Object.keys(errors).length) return data({ ok: false, message: "", errors }, { status: 400, headers });
  const { error } = await supabase.rpc("seller_add_payment_account", {
    method: values.method,
    account_name: values.accountName,
    account_number: values.accountNumber,
    provider_name: values.method === "other" ? values.providerName : null,
  });
  if (error) return data({ ok: false, message: accountErrorText(error.message), errors: {} as AccountFormErrors }, { status: 400, headers });
  return data({ ok: true, message: "Account added. Buyers see it on their order after they place it.", errors: {} as AccountFormErrors }, { headers });
}

export default function SellerPaymentAccounts({ loaderData, actionData }: Route.ComponentProps) {
  const { displayName, accounts, mode } = loaderData;
  const errors: AccountFormErrors = actionData?.errors ?? {};
  const busy = useNavigation().state === "submitting";
  const [method, setMethod] = useState("telebirr");
  const input = (bad?: string) =>
    `mt-1 w-full rounded-xl border bg-white px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-100 ${bad ? "border-red-400" : "border-brand-200"}`;

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={{ displayName }} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        <a href="/seller" className="text-sm font-semibold text-brand-700">← Seller dashboard</a>
        <h1 className="mt-3 text-3xl font-bold text-ink">💳 Payment accounts</h1>
        <p className="mt-2 text-slate-600">
          Where buyers send you money. Add your telebirr number, bank account or wallet. Buyers only see these on an order
          they placed with you — never on your public store page.
        </p>

        <p className={`mt-4 rounded-xl p-4 text-sm ${mode === "direct" ? (accounts.length === 0 ? "bg-red-50 text-red-800" : "bg-brand-50 text-brand-800") : "bg-slate-100 text-slate-700"}`}>
          {mode === "direct"
            ? accounts.length === 0
              ? "⚠️ Marzeneb is in “pay each other” mode: buyers pay you directly. Until you add an account, buyers can't check out with your items."
              : "🤝 Marzeneb is in “pay each other” mode: buyers send money to these accounts and type the transaction number. Check your account, then confirm the payment on the order."
            : "🏦 Right now buyers pay through Marzeneb. Keep your accounts here anyway — they are used if Marzeneb switches to “pay each other”."}
        </p>

        {actionData?.message && (
          <p role={actionData.ok ? "status" : "alert"} className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>
            {actionData.message}
          </p>
        )}

        <section className="mt-6 space-y-3">
          {accounts.length === 0 && (
            <p className="rounded-2xl border border-dashed border-brand-200 bg-white p-6 text-center text-sm text-slate-600">No accounts yet.</p>
          )}
          {accounts.map((a) => (
            <div key={a.id} className="flex flex-wrap items-center gap-4 rounded-2xl border border-brand-100 bg-white p-4">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-ink">{methodName(a.method, a.provider_name)}</p>
                <p className="text-sm text-slate-600"><span dir="ltr" className="font-mono">{a.account_number}</span> · {a.account_name}</p>
              </div>
              <Form method="post" onSubmit={(e) => { if (!confirm("Remove this account? Buyers with open orders will no longer see it.")) e.preventDefault(); }}>
                <input type="hidden" name="id" value={a.id} />
                <button name="intent" value="remove" className="rounded-full px-4 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-50">Remove</button>
              </Form>
            </div>
          ))}
        </section>

        {accounts.length < 6 && (
          <Form method="post" className="mt-6 space-y-4 rounded-2xl border border-gold-300 bg-gold-50 p-6" noValidate>
            <h2 className="font-semibold text-ink">Add an account</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="method" className="block text-sm font-medium text-ink">Bank or wallet</label>
                <select id="method" name="method" value={method} onChange={(e) => setMethod(e.currentTarget.value)} className={input(errors.method)}>
                  {PAYMENT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
                {errors.method && <p className="mt-1 text-xs text-red-700">{errors.method}</p>}
              </div>
              {method === "other" && (
                <div>
                  <label htmlFor="providerName" className="block text-sm font-medium text-ink">Bank or wallet name</label>
                  <input id="providerName" name="providerName" maxLength={60} placeholder="e.g. Zemen Bank" className={input(errors.providerName)} />
                  {errors.providerName && <p className="mt-1 text-xs text-red-700">{errors.providerName}</p>}
                </div>
              )}
              <div>
                <label htmlFor="accountNumber" className="block text-sm font-medium text-ink">{method === "telebirr" || method === "mpesa" || method === "cbe_birr" ? "Phone number" : "Account number"}</label>
                <input id="accountNumber" name="accountNumber" inputMode="numeric" dir="ltr" maxLength={40} placeholder={method === "telebirr" ? "09xx xxx xxx" : "1000…"} className={input(errors.accountNumber)} />
                {errors.accountNumber && <p className="mt-1 text-xs text-red-700">{errors.accountNumber}</p>}
              </div>
              <div>
                <label htmlFor="accountName" className="block text-sm font-medium text-ink">Name on the account</label>
                <input id="accountName" name="accountName" maxLength={80} placeholder="As buyers see it when they send money" className={input(errors.accountName)} />
                {errors.accountName && <p className="mt-1 text-xs text-red-700">{errors.accountName}</p>}
              </div>
            </div>
            <p className="text-xs text-slate-600">
              🔒 Double-check the number: buyers send money exactly here. Marzeneb never asks for your PIN or password — don't write them anywhere.
            </p>
            <button disabled={busy} className="rounded-full bg-brand-700 px-6 py-2.5 font-semibold text-white hover:bg-brand-600 disabled:opacity-60">
              {busy ? "Saving…" : "Add account"}
            </button>
          </Form>
        )}
      </main>
    </div>
  );
}

export function ErrorBoundary() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <h1 className="text-2xl font-bold text-ink">Something went wrong</h1>
      <a href="/seller" className="mt-6 font-semibold text-brand-700">← Seller dashboard</a>
    </div>
  );
}
