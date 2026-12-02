import { data, Form, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/disputes.new";
import { SiteHeader } from "../components/SiteHeader";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { DISPUTE_REASONS } from "../modules/disputes/dispute-labels";
import { disputeErrorText } from "../modules/disputes/disputes.server";
import { parseMoneyToMinor, minorToInput } from "../modules/catalog/listing-form";
import { formatMoney } from "../lib/money";
import { serverT } from "../modules/i18n/locale.server";
import { useT, useTx } from "../i18n/useT";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Report a problem with an order — Marzeneb" }, { name: "robots", content: "noindex" }];
}

const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect(`/login?redirectTo=${encodeURIComponent(url.pathname + url.search)}`, { headers });
  const soId = url.searchParams.get("so") ?? "";
  if (!UUID.test(soId)) throw new Response("Not found", { status: 404, headers });

  // Row-level security: buyers only see their own orders
  const { data: so } = await supabase
    .from("seller_orders")
    .select("id, order_id, order_number, status, stores(name), orders!inner(buyer_id)")
    .eq("id", soId)
    .maybeSingle();
  const row = so as unknown as { id: string; order_id: string; order_number: string; status: string; stores: { name: string } | null; orders: { buyer_id: string } } | null;
  if (!row || row.orders.buyer_id !== user.id) throw new Response("Not found", { status: 404, headers });

  const { data: refundable } = await supabase.rpc("dispute_refundable", { target_seller_order: soId });
  return data(
    { headerUser, so: { id: row.id, orderId: row.order_id, number: row.order_number, store: row.stores?.name ?? serverT(request)("disp.the_store"), status: row.status }, maxMinor: Number(refundable ?? 0) },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

type Errors = Partial<Record<"reason" | "description" | "amount" | "form", string>>;

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  const form = await request.formData();
  const soId = String(form.get("so") ?? "");
  const reason = String(form.get("reason") ?? "");
  const description = String(form.get("description") ?? "").trim();
  const amount = parseMoneyToMinor(String(form.get("amount") ?? ""));
  const errors: Errors = {};
  if (!UUID.test(soId)) errors.form = "disp.err_unknown_order";
  if (!DISPUTE_REASONS.some((r) => r.value === reason)) errors.reason = "disp.err_reason";
  if (description.length < 10 || description.length > 2000) errors.description = "disp.err_description";
  if (!amount || amount < 1) errors.amount = "disp.err_amount_missing";
  if (Object.keys(errors).length) return data({ errors }, { status: 400, headers });

  const { data: id, error } = await supabase.rpc("open_dispute", {
    target_seller_order: soId,
    dispute_reason: reason,
    details: description,
    requested_refund: amount,
  });
  if (error || typeof id !== "string") return data({ errors: { form: disputeErrorText(error?.message ?? "", serverT(request)) } as Errors }, { status: 400, headers });
  throw redirect(`/disputes/${id}`, { headers });
}

const inputClass = "mt-1 w-full rounded-xl border border-brand-200 bg-white px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-100";

export default function NewDispute({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, so, maxMinor } = loaderData;
  const errors: Errors = actionData?.errors ?? {};
  const busy = useNavigation().state === "submitting";
  const money = (m: number) => formatMoney({ amountMinor: m, currency: "ETB" });
  const t = useT();
  const tx = useTx();

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-10">
        <a href={`/orders/${so.orderId}`} className="text-sm font-semibold text-brand-700">{t("disp.back_order")}</a>
        <h1 className="mt-3 text-3xl font-bold text-ink">{t("disp.new_title")}</h1>
        <p className="mt-2 text-slate-600">
          <strong>{t("disp.new_intro", { number: so.number, store: so.store })}</strong> {t("disp.new_tip")}
        </p>

        {maxMinor <= 0 ? (
          <p className="mt-6 rounded-2xl bg-slate-100 p-5 text-slate-700">{t("disp.all_refunded")}</p>
        ) : (
          <Form method="post" className="mt-6 space-y-5 rounded-2xl bg-white p-6 ring-1 ring-brand-100" noValidate>
            <input type="hidden" name="so" value={so.id} />
            {errors.form && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{tx(errors.form)}</p>}
            <fieldset>
              <legend className="text-sm font-semibold text-ink">{t("disp.what_wrong")}</legend>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {DISPUTE_REASONS.map((r) => (
                  <label key={r.value} className="flex items-center gap-2 rounded-xl border border-brand-200 px-3 py-2.5 text-sm">
                    <input type="radio" name="reason" value={r.value} /> {t(`dreason.${r.value}`)}
                  </label>
                ))}
              </div>
              {errors.reason && <p className="mt-1 text-xs text-red-700">{tx(errors.reason)}</p>}
            </fieldset>
            <div>
              <label htmlFor="description" className="text-sm font-semibold text-ink">{t("disp.explain")}</label>
              <textarea id="description" name="description" rows={5} maxLength={2000} placeholder={t("disp.explain_placeholder")} className={inputClass} />
              {errors.description && <p className="mt-1 text-xs text-red-700">{tx(errors.description)}</p>}
            </div>
            <div>
              <label htmlFor="amount" className="text-sm font-semibold text-ink">{t("disp.refund_asked_label")}</label>
              <input id="amount" name="amount" inputMode="decimal" defaultValue={minorToInput(maxMinor)} className={inputClass} />
              <p className="mt-1 text-xs text-slate-500">{t("disp.up_to_store", { amount: money(maxMinor) })}</p>
              {errors.amount && <p className="mt-1 text-xs text-red-700">{tx(errors.amount)}</p>}
            </div>
            <p className="rounded-xl bg-cream p-3 text-xs text-slate-600">
              {t("disp.three_days")}
            </p>
            <button disabled={busy} className="w-full rounded-full bg-brand-700 py-3 font-semibold text-white hover:bg-brand-600 disabled:opacity-60">
              {busy ? t("disp.sending") : t("disp.open")}
            </button>
          </Form>
        )}
      </main>
    </div>
  );
}

export function ErrorBoundary() {
  const t = useT();
  return <div className="p-10 text-center"><h1 className="text-2xl font-bold">{t("order.not_found")}</h1><a href="/orders" className="mt-4 inline-block text-brand-700">{t("order.back")}</a></div>;
}
