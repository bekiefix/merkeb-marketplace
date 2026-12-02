import { data, Form, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/seller.promotions.pay";
import { SiteHeader } from "../components/SiteHeader";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { formatMoney } from "../lib/money";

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
    .select("id, days, price_minor, currency, status, created_at, listings(title)")
    .eq("id", params.id)
    .maybeSingle();
  if (!promo) throw new Response("Not found", { status: 404, headers });
  if (promo.status !== "pending_payment") throw redirect("/seller/promotions", { headers });
  return data(
    { headerUser, promo: promo as unknown as { id: string; days: number; price_minor: number; currency: string; listings: { title: string } | null } },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request, params }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  if (!UUID.test(params.id)) throw new Response("Not found", { status: 404, headers });
  const succeeded = (await request.formData()).get("outcome") === "succeed";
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
  const { headerUser, promo } = loaderData;
  const busy = useNavigation().state === "submitting";
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-md flex-1 px-4 py-12">
        <div className="rounded-2xl bg-white p-6 ring-1 ring-brand-100">
          <p className="text-xs font-semibold uppercase tracking-wider text-gold-700">🧪 Test payment page</p>
          <h1 className="mt-2 text-2xl font-bold text-ink">Pay for promotion</h1>
          <dl className="mt-4 space-y-2 text-sm">
            <div className="flex justify-between gap-4"><dt className="text-slate-600">Listing</dt><dd className="text-right font-semibold text-ink">{promo.listings?.title}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-slate-600">Duration</dt><dd className="font-semibold text-ink">{promo.days} days</dd></div>
            <div className="flex justify-between gap-4 border-t border-brand-50 pt-2 text-base"><dt className="font-semibold text-ink">Total</dt><dd className="font-bold text-brand-700">{formatMoney({ amountMinor: promo.price_minor, currency: "ETB" })}</dd></div>
          </dl>
          {actionData?.message && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{actionData.message}</p>}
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
          <a href="/seller/promotions" className="mt-4 block text-center text-sm font-semibold text-slate-600 hover:underline">← Back to promotions</a>
        </div>
      </main>
    </div>
  );
}
