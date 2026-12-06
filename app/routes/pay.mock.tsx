import { data, Form, redirect, useNavigation } from "react-router";
import { getPaymentSettings } from "../modules/payments/settings.server";
import type { Route } from "./+types/pay.mock";
import { Logo } from "../components/Logo";
import { requireUser } from "../modules/auth/session.server";
import { formatMoney } from "../lib/money";
import { useT } from "../i18n/useT";

// MARZENEB TEST PAYMENT PAGE — stands in for a real payment provider.
// No real money. With a real provider, the buyer pays on the provider's site
// and the provider notifies Marzeneb's server through a verified webhook.

export function meta({}: Route.MetaArgs) {
  return [{ title: "Test payment — Marzeneb" }, { name: "robots", content: "noindex" }];
}

const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request, params }: Route.LoaderArgs) {
  const { supabase, headers } = await requireUser(request);
  if (!UUID.test(params.paymentId)) throw new Response("Not found", { status: 404, headers });
  // The simulated payment page only exists on test databases
  if (!(await getPaymentSettings(supabase)).testPayments) throw new Response("Not found", { status: 404, headers });
  const { data: payment } = await supabase
    .from("payments")
    .select("id, status, amount_minor, currency, provider, orders(id, order_number, status)")
    .eq("id", params.paymentId)
    .maybeSingle();
  const p = payment as unknown as {
    id: string; status: string; amount_minor: number; currency: "ETB"; provider: string;
    orders: { id: string; order_number: string; status: string } | null;
  } | null;
  if (!p || !p.orders || p.provider !== "mock") throw new Response("Not found", { status: 404, headers });
  if (p.status !== "initiated" || p.orders.status !== "pending_payment") throw redirect(`/orders/${p.orders.id}`, { headers });

  // One event ID per page view: clicking twice sends the SAME event → counted once.
  return data(
    { payment: p, eventId: `evt_${crypto.randomUUID().replaceAll("-", "")}` },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request, params }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  const form = await request.formData();
  const outcome = form.get("outcome");
  const eventId = String(form.get("eventId") ?? "");

  const { data: payment } = await supabase.from("payments").select("order_id").eq("id", params.paymentId).maybeSingle();
  if (!payment) throw new Response("Not found", { status: 404, headers });
  const orderId = payment.order_id as string;

  if (outcome === "cancel") {
    await supabase.rpc("cancel_unpaid_order", { target_order: orderId });
    throw redirect(`/orders/${orderId}?payment=cancelled`, { headers });
  }

  const eventKind = outcome === "succeed" ? "payment.succeeded" : "payment.failed";
  const { data: result, error } = await supabase.rpc("mock_payment_event", {
    target_payment: params.paymentId,
    event_kind: eventKind,
    event_id: eventId,
  });
  const status = error ? "error" : result === "paid" ? "paid" : result === "failed" ? "failed" : "unchanged";
  throw redirect(`/orders/${orderId}?payment=${status}`, { headers });
}

export default function MockPay({ loaderData }: Route.ComponentProps) {
  const { payment, eventId } = loaderData;
  const busy = useNavigation().state !== "idle";
  const t = useT();

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-100 px-4 py-12">
      <div className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-lg">
        <div className="bg-gold-400 px-6 py-2 text-center text-xs font-bold uppercase tracking-wider text-ink">
          {t("pay.banner")}
        </div>
        <div className="p-6 sm:p-8">
          <Logo size={30} />
          <p className="mt-6 text-sm text-slate-500">{t("pay.order", { number: payment.orders?.order_number ?? "" })}</p>
          <p className="mt-1 text-4xl font-bold text-ink">{formatMoney({ amountMinor: payment.amount_minor, currency: payment.currency })}</p>
          <p className="mt-4 text-sm text-slate-600">
            {t("pay.explain")}
          </p>

          <Form method="post" className="mt-6 space-y-3">
            <input type="hidden" name="eventId" value={eventId} />
            <button name="outcome" value="succeed" disabled={busy} className="w-full rounded-full bg-brand-700 py-3 font-semibold text-white hover:bg-brand-600 disabled:opacity-60">
              {t("pay.succeed")}
            </button>
            <button name="outcome" value="fail" disabled={busy} className="w-full rounded-full border border-red-300 py-3 font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60">
              {t("pay.fail")}
            </button>
            <button name="outcome" value="cancel" disabled={busy} className="w-full rounded-full py-2 text-sm font-semibold text-slate-500 hover:bg-slate-50 disabled:opacity-60">
              {t("pay.cancel")}
            </button>
          </Form>
        </div>
      </div>
    </div>
  );
}
