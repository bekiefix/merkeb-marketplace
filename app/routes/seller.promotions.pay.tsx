import { data, Form, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/seller.promotions.pay";
import { SiteHeader } from "../components/SiteHeader";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { formatMoney } from "../lib/money";
import { getPaymentSettings } from "../modules/payments/settings.server";
import { methodName } from "../modules/payments/settings";
import { getGatewayKeys, getServerSecret } from "../modules/payments/gateways.server";
import type { GatewayName } from "../modules/payments/gateways";

type Account = { method: string; provider_name: string | null; account_name: string; account_number: string };
type Promo = {
  id: string; days: number; price_minor: number; currency: string; listings: { title: string } | null;
  pay_method: string | null; pay_reference: string | null; pay_reported_at: string | null; review_note: string | null;
};

export function meta({}: Route.MetaArgs) {
  return [{ title: "Pay for promotion — Marzeneb" }, { name: "robots", content: "noindex" }];
}

const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request, params }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect(`/login?redirectTo=/seller/promotions/${params.id}/pay`, { headers });
  if (!UUID.test(params.id)) throw new Response("Not found", { status: 404, headers });
  // Row-level security: only the store owner can read it
  const { data: promo } = await supabase
    .from("promotions")
    .select("id, days, price_minor, currency, status, created_at, pay_method, pay_reference, pay_reported_at, review_note, listings(title)")
    .eq("id", params.id)
    .maybeSingle();
  if (!promo) throw new Response("Not found", { status: 404, headers });
  if (promo.status !== "pending_payment") throw redirect("/seller/promotions", { headers });
  const [settings, { data: accounts }, { data: gws }] = await Promise.all([
    getPaymentSettings(supabase),
    supabase.from("marzeneb_payment_accounts").select("method, provider_name, account_name, account_number").order("created_at"),
    supabase.from("payment_gateways").select("name").eq("enabled", true),
  ]);
  const keys = getGatewayKeys();
  const onlineReady = ((gws as { name: GatewayName }[] | null) ?? []).some((g) => keys[g.name]) && getServerSecret() !== null;
  const notice = new URL(request.url).searchParams.get("payment");
  return data(
    { headerUser, promo: promo as unknown as Promo, testPayments: settings.testPayments, accounts: (accounts as Account[] | null) ?? [], onlineReady, notice: notice === "pending" || notice === "failed" || notice === "late" ? (notice as "pending" | "failed" | "late") : null },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request, params }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  if (!UUID.test(params.id)) throw new Response("Not found", { status: 404, headers });
  const form = await request.formData();

  // Live site: the seller paid Marzeneb's account and types the transaction number
  if (form.get("intent") === "report") {
    const { error } = await supabase.rpc("seller_report_promotion_payment", {
      target_promotion: params.id,
      paid_with: String(form.get("method") ?? "").slice(0, 40),
      reference: String(form.get("reference") ?? "").trim().slice(0, 60),
    });
    if (error) {
      const msg = error.message.includes("INVALID_REFERENCE")
        ? "Enter the transaction number from your SMS or receipt (4–60 letters and numbers)."
        : error.message.includes("INVALID_METHOD") ? "Choose the account you paid to." : "This promotion can't be paid any more.";
      return data({ message: msg, failed: true }, { status: 400, headers });
    }
    return data({ message: "✅ Thanks! Marzeneb will check the payment and start your promotion. You'll get a notification.", failed: false }, { headers });
  }

  const succeeded = form.get("outcome") === "succeed";
  const { data: status, error } = await supabase.rpc("mock_promotion_payment", { target_promotion: params.id, succeeded });
  if (error) {
    const msg = error.message.includes("PROMOTION_EXPIRED")
      ? "This payment waited more than 30 minutes and was cancelled. Please start the promotion again."
      : "This promotion can't be paid any more.";
    return data({ message: msg, failed: true }, { status: 400, headers });
  }
  if (status === "active") throw redirect("/seller/promotions?paid=1", { headers });
  return data({ message: "❌ The payment failed (simulated). Nothing was charged — you can try again.", failed: true }, { headers });
}

export default function PayPromotion({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, promo, testPayments, accounts, onlineReady, notice } = loaderData;
  const NOTICE = { pending: "The payment isn't confirmed yet. If money left your account, wait a minute and reload this page.", failed: "The online payment didn't go through. Nothing was charged — you can try again.", late: "Your payment arrived after this promotion had closed. Marzeneb will refund it." } as const;
  const busy = useNavigation().state === "submitting";
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-md flex-1 px-4 py-12">
        <div className="rounded-2xl bg-white p-6 ring-1 ring-brand-100">
          {testPayments && <p className="text-xs font-semibold uppercase tracking-wider text-gold-700">🧪 Test payment page</p>}
          <h1 className="mt-2 text-2xl font-bold text-ink">Pay for promotion</h1>
          <dl className="mt-4 space-y-2 text-sm">
            <div className="flex justify-between gap-4"><dt className="text-slate-600">Listing</dt><dd className="text-right font-semibold text-ink">{promo.listings?.title}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-slate-600">Duration</dt><dd className="font-semibold text-ink">{promo.days} days</dd></div>
            <div className="flex justify-between gap-4 border-t border-brand-50 pt-2 text-base"><dt className="font-semibold text-ink">Total</dt><dd className="font-bold text-brand-700">{formatMoney({ amountMinor: promo.price_minor, currency: "ETB" })}</dd></div>
          </dl>
          {notice && <p role="alert" className="mt-4 rounded-xl bg-gold-50 p-3 text-sm text-gold-900">{NOTICE[notice]}</p>}
          {onlineReady && !promo.pay_reported_at && (
            <a href={`/pay/promotion/${promo.id}`} className="mt-4 block w-full rounded-full bg-brand-700 py-3 text-center font-semibold text-white hover:bg-brand-600">💳 Pay online now (Chapa, card or PayPal)</a>
          )}
          {onlineReady && !promo.pay_reported_at && accounts.length > 0 && !testPayments && <p className="mt-3 text-center text-xs text-slate-500">— or pay by transfer —</p>}
          {actionData?.message && <p role={actionData.failed ? "alert" : "status"} className={`mt-4 rounded-xl p-3 text-sm ${actionData.failed ? "bg-red-50 text-red-800" : "bg-brand-50 text-brand-800"}`}>{actionData.message}</p>}
          {!testPayments ? (
            <div className="mt-4 space-y-4 text-sm">
              {promo.review_note && !promo.pay_reported_at && (
                <p className="rounded-xl bg-red-50 p-3 text-red-800">Marzeneb couldn't find your last payment: “{promo.review_note}”. Check it and send the transaction number again.</p>
              )}
              {promo.pay_reported_at ? (
                <p className="rounded-xl bg-brand-50 p-3 text-brand-800">
                  ⏳ You reported paying with {methodName(promo.pay_method ?? "")} (reference <span className="font-mono" dir="ltr">{promo.pay_reference}</span>).
                  Marzeneb is checking the payment — your promotion starts as soon as it is confirmed.
                </p>
              ) : accounts.length === 0 ? (
                <p className="rounded-xl bg-gold-50 p-3 text-gold-900">Promotion payments aren't open yet. Please try again later or contact support.</p>
              ) : (
                <>
                  <p className="text-slate-700">Send <strong>{formatMoney({ amountMinor: promo.price_minor, currency: "ETB" })}</strong> to one of Marzeneb's accounts:</p>
                  <ul className="space-y-2">
                    {accounts.map((a, i) => (
                      <li key={i} className="rounded-xl bg-cream px-3 py-2 ring-1 ring-brand-100">
                        <span className="font-semibold text-ink">{methodName(a.method, a.provider_name)}</span>
                        <span className="block select-all font-mono text-base text-ink" dir="ltr">{a.account_number}</span>
                        <span className="text-xs text-slate-600">{a.account_name}</span>
                      </li>
                    ))}
                  </ul>
                  <Form method="post" className="space-y-3">
                    <div>
                      <label htmlFor="method" className="block text-xs font-medium text-ink">I paid to</label>
                      <select id="method" name="method" className="mt-1 w-full rounded-xl border border-brand-200 bg-white px-3 py-2">
                        {[...new Map(accounts.map((a) => [a.method, a])).values()].map((a) => <option key={a.method} value={a.method}>{methodName(a.method, a.provider_name)}</option>)}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="reference" className="block text-xs font-medium text-ink">Transaction number (from the SMS or receipt)</label>
                      <input id="reference" name="reference" required minLength={4} maxLength={60} dir="ltr" autoComplete="off" className="mt-1 w-full rounded-xl border border-brand-200 px-3 py-2 font-mono" />
                    </div>
                    <button name="intent" value="report" disabled={busy} className="w-full rounded-full bg-brand-700 py-3 font-semibold text-white hover:bg-brand-600 disabled:opacity-60">I have paid</button>
                  </Form>
                  <p className="text-xs text-slate-500">Unpaid promotions are cancelled after 24 hours.</p>
                </>
              )}
            </div>
          ) : (<>
          <p className="mt-4 rounded-xl bg-gold-50 p-3 text-xs text-gold-900">
            This page simulates a payment provider. No real money is charged. Choose what should happen:
          </p>
          <Form method="post" className="mt-4 space-y-3">
            <button name="outcome" value="succeed" disabled={busy} className="w-full rounded-full bg-brand-700 py-3 font-semibold text-white hover:bg-brand-600 disabled:opacity-60">
              ✅ Simulate successful payment
            </button>
            <button name="outcome" value="fail" disabled={busy} className="w-full rounded-full border border-red-300 py-3 font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60">
              ❌ Simulate failed payment
            </button>
          </Form>
          </>)}
          <a href="/seller/promotions" className="mt-4 block text-center text-sm font-semibold text-slate-600 hover:underline">← Back to promotions</a>
        </div>
      </main>
    </div>
  );
}
