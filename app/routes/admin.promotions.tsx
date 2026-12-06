import { useState } from "react";
import { data, Form } from "react-router";
import type { Route } from "./+types/admin.promotions";
import { SiteHeader } from "../components/SiteHeader";
import { AdminShell, ReasonAction } from "../components/AdminShell";
import { getHeaderUser } from "../modules/auth/session.server";
import { adminErrorText, requireStaff } from "../modules/admin/admin.server";
import { readAccountForm, type AccountFormErrors } from "../modules/payments/settings.server";
import { methodName, PAYMENT_METHODS } from "../modules/payments/settings";
import { formatMoney } from "../lib/money";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Promotion payments — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

type Pending = {
  promotion_id: string; store_name: string; listing_title: string; days: number; price_minor: number;
  pay_method: string | null; pay_reference: string | null; pay_reported_at: string; created_at: string;
};
type Account = { id: string; method: string; provider_name: string | null; account_name: string; account_number: string };
const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const [{ data: pending }, { data: accounts }] = await Promise.all([
    supabase.rpc("admin_promotion_payments", { max_rows: 200 }),
    supabase.from("marzeneb_payment_accounts").select("id, method, provider_name, account_name, account_number").order("created_at"),
  ]);
  return data(
    {
      headerUser, roles,
      pending: ((pending as Pending[] | null) ?? []).map((p) => ({ ...p, price_minor: Number(p.price_minor) })),
      accounts: (accounts as Account[] | null) ?? [],
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireStaff(request, ["admin"]);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const id = String(form.get("id") ?? "");
  const fail = (message: string) => data({ ok: false, message, errors: {} as AccountFormErrors }, { status: 400, headers });
  const done = (message: string) => data({ ok: true, message, errors: {} as AccountFormErrors }, { headers });

  if (intent === "confirm" || intent === "reject") {
    if (!UUID.test(id)) return fail("Unknown promotion.");
    const { error } = intent === "confirm"
      ? await supabase.rpc("admin_confirm_promotion_payment", { target_promotion: id })
      : await supabase.rpc("admin_reject_promotion_payment", { target_promotion: id, reason: String(form.get("reason") ?? "").slice(0, 1000) });
    if (error) return fail(error.message.includes("PROMOTION_CLOSED") ? "Already handled — refresh the page." : error.message.includes("ALREADY_PROMOTED") ? "This listing already has a running promotion." : adminErrorText(error.message));
    return done(intent === "confirm" ? "Confirmed. The promotion is live and the seller was notified." : "Rejected. The seller was asked to check the payment.");
  }
  if (intent === "remove-account") {
    if (!UUID.test(id)) return fail("Unknown account.");
    const { error } = await supabase.rpc("admin_remove_marzeneb_account", { target_account: id });
    return error ? fail(adminErrorText(error.message)) : done("Account removed.");
  }
  if (intent === "add-account") {
    const { errors, values } = readAccountForm(form);
    if (Object.keys(errors).length) return data({ ok: false, message: "Please fix the fields marked in red.", errors }, { status: 400, headers });
    const { error } = await supabase.rpc("admin_add_marzeneb_account", {
      method: values.method, account_name: values.accountName, account_number: values.accountNumber,
      provider_name: values.method === "other" ? values.providerName : null,
    });
    if (error) return fail(error.message.includes("ACCOUNT_EXISTS") ? "This account is already listed." : adminErrorText(error.message));
    return done("Account added. Sellers now see it when paying for promotions.");
  }
  return fail("Unknown action.");
}

export default function AdminPromotions({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, roles, pending, accounts } = loaderData;
  const errors: AccountFormErrors = actionData?.errors ?? {};
  const [method, setMethod] = useState("telebirr");
  const money = (m: number) => formatMoney({ amountMinor: m, currency: "ETB" });
  const input = (bad?: string) => `mt-1 w-full rounded-xl border bg-white px-3 py-2 text-sm ${bad ? "border-red-400" : "border-brand-200"}`;

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <AdminShell roles={roles} active="/admin/promotions" title="Promotion payments">
        <p className="mt-2 max-w-3xl text-sm text-slate-600">
          Sellers pay promotions into Marzeneb's accounts below and type the transaction number. Check that the money
          arrived in your telebirr / bank app <strong>before</strong> confirming.
        </p>
        {actionData?.message && (
          <p role={actionData.ok ? "status" : "alert"} className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{actionData.message}</p>
        )}

        <h2 className="mt-6 text-sm font-semibold uppercase tracking-wider text-slate-500">To check ({pending.length})</h2>
        <div className="mt-2 overflow-x-auto rounded-2xl border border-brand-100 bg-white">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead className="bg-cream text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-3">Store / listing</th><th className="px-4 py-3">Plan</th><th className="px-4 py-3">Paid with</th><th className="px-4 py-3">Reference</th><th className="px-4 py-3" /></tr>
            </thead>
            <tbody className="divide-y divide-brand-50">
              {pending.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-500">Nothing to check.</td></tr>}
              {pending.map((p) => (
                <tr key={p.promotion_id} className="align-top">
                  <td className="px-4 py-3"><span className="font-semibold text-ink">{p.store_name}</span><span className="block text-xs text-slate-500">{p.listing_title}</span></td>
                  <td className="px-4 py-3">{p.days} days · <strong>{money(p.price_minor)}</strong></td>
                  <td className="px-4 py-3">{methodName(p.pay_method ?? "")}<span className="block text-xs text-slate-500">{formatDateTime(p.pay_reported_at)}</span></td>
                  <td className="px-4 py-3 font-mono" dir="ltr">{p.pay_reference}</td>
                  <td className="space-x-2 px-4 py-3 text-end">
                    <Form method="post" className="inline" onSubmit={(e) => { if (!confirm(`Did ${money(p.price_minor)} with reference ${p.pay_reference} arrive in Marzeneb's account?`)) e.preventDefault(); }}>
                      <input type="hidden" name="id" value={p.promotion_id} />
                      <button name="intent" value="confirm" className="rounded-full bg-brand-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-600">✅ Money received</button>
                    </Form>
                    <ReasonAction intent="reject" id={p.promotion_id} label="Not found" danger placeholder="What should the seller check? (sent to them)" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h2 className="mt-8 text-sm font-semibold uppercase tracking-wider text-slate-500">Marzeneb's accounts for promotion payments</h2>
        <div className="mt-2 max-w-3xl space-y-2">
          {accounts.length === 0 && <p className="rounded-2xl border border-dashed border-red-200 bg-red-50 p-4 text-sm text-red-800">No account yet — sellers can't pay for promotions until you add one.</p>}
          {accounts.map((a) => (
            <div key={a.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-brand-100 bg-white p-4 text-sm">
              <span className="flex-1"><strong>{methodName(a.method, a.provider_name)}</strong> · <span className="font-mono" dir="ltr">{a.account_number}</span> · {a.account_name}</span>
              <Form method="post" onSubmit={(e) => { if (!confirm("Remove this account?")) e.preventDefault(); }}>
                <input type="hidden" name="id" value={a.id} />
                <button name="intent" value="remove-account" className="text-xs font-semibold text-red-700 hover:underline">Remove</button>
              </Form>
            </div>
          ))}
          <Form method="post" className="grid gap-3 rounded-2xl border border-gold-300 bg-gold-50 p-4 sm:grid-cols-2" noValidate>
            <div>
              <label htmlFor="method" className="block text-xs font-medium text-ink">Bank or wallet</label>
              <select id="method" name="method" value={method} onChange={(e) => setMethod(e.currentTarget.value)} className={input(errors.method)}>
                {PAYMENT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select>
            </div>
            {method === "other" && (
              <div>
                <label htmlFor="providerName" className="block text-xs font-medium text-ink">Bank or wallet name</label>
                <input id="providerName" name="providerName" maxLength={60} className={input(errors.providerName)} />
              </div>
            )}
            <div>
              <label htmlFor="accountNumber" className="block text-xs font-medium text-ink">Phone or account number</label>
              <input id="accountNumber" name="accountNumber" dir="ltr" inputMode="numeric" maxLength={40} className={input(errors.accountNumber)} />
              {errors.accountNumber && <p className="mt-1 text-xs text-red-700">{errors.accountNumber}</p>}
            </div>
            <div>
              <label htmlFor="accountName" className="block text-xs font-medium text-ink">Name on the account</label>
              <input id="accountName" name="accountName" maxLength={80} className={input(errors.accountName)} />
              {errors.accountName && <p className="mt-1 text-xs text-red-700">{errors.accountName}</p>}
            </div>
            <div className="sm:col-span-2">
              <button name="intent" value="add-account" className="rounded-full bg-brand-700 px-5 py-2 text-sm font-semibold text-white hover:bg-brand-600">Add account</button>
            </div>
          </Form>
        </div>
      </AdminShell>
    </div>
  );
}

export function ErrorBoundary() {
  return <div className="p-10 text-center"><h1 className="text-2xl font-bold">Page not found</h1><a href="/" className="mt-4 inline-block text-brand-700">← Home</a></div>;
}
