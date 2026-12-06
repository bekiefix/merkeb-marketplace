import { useState } from "react";
import { data, Form, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/seller.promotions";
import { SiteHeader } from "../components/SiteHeader";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { requireMyStore } from "../modules/catalog/seller-listings.server";
import { formatMoney } from "../lib/money";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Promote listings — Marzeneb" }, { name: "robots", content: "noindex" }];
}

const UUID = /^[0-9a-f-]{36}$/i;

type Plan = { id: string; days: number; price_minor: number; currency: string };
type PromotionRow = {
  id: string;
  plan_id: string;
  days: number;
  price_minor: number;
  currency: string;
  status: "pending_payment" | "active" | "ended" | "cancelled";
  starts_at: string | null;
  ends_at: string | null;
  impressions: number;
  clicks: number;
  created_at: string;
  pay_reported_at: string | null;
  listings: { title: string } | null;
};

export async function loader({ request }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/seller/promotions", { headers });
  const store = await requireMyStore(supabase, user.id, headers);

  const [{ data: plans }, { data: listings }, { data: promotions }] = await Promise.all([
    supabase.from("promotion_plans").select("id, days, price_minor, currency").order("sort_order"),
    supabase.from("listings").select("id, title").eq("store_id", store.id).eq("status", "active").order("title").limit(500),
    supabase
      .from("promotions")
      .select("id, plan_id, days, price_minor, currency, status, starts_at, ends_at, impressions, clicks, created_at, pay_reported_at, listings(title)")
      .eq("store_id", store.id)
      .order("created_at", { ascending: false })
      .limit(100),
  ]);

  const url = new URL(request.url);
  const wanted = url.searchParams.get("listing");
  return data(
    {
      headerUser,
      storeName: store.name,
      plans: (plans as Plan[] | null) ?? [],
      listings: (listings as { id: string; title: string }[] | null) ?? [],
      promotions: (promotions as unknown as PromotionRow[] | null) ?? [],
      preselect: wanted && UUID.test(wanted) ? wanted : "",
      paid: url.searchParams.get("paid") === "1",
      now: Date.now(),
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

function promoError(message: string) {
  if (message.includes("ALREADY_PROMOTED")) return "This listing already has a promotion running (or waiting for payment).";
  if (message.includes("LISTING_NOT_ACTIVE")) return "Only active (published) listings can be promoted.";
  if (message.includes("TOO_MANY_PROMOTIONS")) return "You can run at most 20 promotions at the same time.";
  if (message.includes("INVALID_PLAN")) return "Choose how many days to promote.";
  if (message.includes("PROMOTION_CLOSED")) return "This promotion can't be changed any more.";
  return "Something went wrong. Please try again.";
}

export async function action({ request }: Route.ActionArgs) {
  const { user, supabase, headers } = await requireUser(request);
  await requireMyStore(supabase, user.id, headers);
  const form = await request.formData();
  const intent = form.get("intent");

  if (intent === "create") {
    const listingId = String(form.get("listingId") ?? "");
    const plan = String(form.get("plan") ?? "");
    if (!UUID.test(listingId)) return data({ message: "Choose a listing to promote." }, { status: 400, headers });
    const { data: id, error } = await supabase.rpc("create_promotion", { target_listing: listingId, plan });
    if (error || typeof id !== "string") return data({ message: promoError(error?.message ?? "") }, { status: 400, headers });
    throw redirect(`/seller/promotions/${id}/pay`, { headers });
  }
  if (intent === "cancel") {
    const id = String(form.get("id") ?? "");
    if (!UUID.test(id)) return data({ message: "" }, { status: 400, headers });
    const { error } = await supabase.rpc("cancel_promotion", { target_promotion: id });
    return data({ message: error ? promoError(error.message) : "Promotion cancelled." }, { headers });
  }
  return data({ message: "" }, { status: 400, headers });
}

function stateOf(p: PromotionRow, now: number) {
  if (p.status === "active" && p.ends_at && new Date(p.ends_at).getTime() <= now) return { label: "Ended", className: "bg-slate-100 text-slate-600" };
  if (p.status === "pending_payment" && p.pay_reported_at) return { label: "Payment being checked", className: "bg-brand-50 text-brand-800" };
  if (p.status === "pending_payment" && new Date(p.created_at).getTime() < now - 24 * 60 * 60 * 1000) return { label: "Expired", className: "bg-slate-100 text-slate-600" };
  return {
    active: { label: "Running", className: "bg-brand-100 text-brand-800" },
    pending_payment: { label: "Waiting for payment", className: "bg-gold-100 text-gold-900" },
    ended: { label: "Ended", className: "bg-slate-100 text-slate-600" },
    cancelled: { label: "Cancelled", className: "bg-slate-100 text-slate-600" },
  }[p.status];
}

export default function SellerPromotions({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, storeName, plans, listings, promotions, preselect, paid, now } = loaderData;
  const busy = useNavigation().state === "submitting";
  const [plan, setPlan] = useState(plans[1]?.id ?? plans[0]?.id ?? "");
  const money = (minor: number) => formatMoney({ amountMinor: minor, currency: "ETB" });

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10">
        <a href="/seller" className="text-sm font-semibold text-brand-700">← Seller dashboard</a>
        <h1 className="mt-3 text-3xl font-bold text-ink">📣 Promote listings</h1>
        <p className="mt-2 text-slate-600">
          Show a listing from <strong>{storeName}</strong> at the top of search and category pages, labelled “Sponsored”. One fixed price — no surprises.
        </p>

        {paid && <p role="status" className="mt-4 rounded-xl bg-brand-50 p-3 text-sm text-brand-800">✅ Payment received — your promotion is running now!</p>}
        {actionData?.message && <p role="alert" className="mt-4 rounded-xl bg-gold-50 p-3 text-sm text-gold-900">{actionData.message}</p>}

        {/* New promotion */}
        <Form method="post" className="mt-6 rounded-2xl bg-white p-6 ring-1 ring-brand-100">
          <input type="hidden" name="intent" value="create" />
          <h2 className="text-lg font-bold text-ink">New promotion</h2>
          {listings.length === 0 ? (
            <p className="mt-3 text-sm text-slate-600">You have no active listings yet. <a href="/seller/listings/new" className="font-semibold text-brand-700">Add a listing</a> first.</p>
          ) : (
            <>
              <label htmlFor="listingId" className="mt-4 block text-sm font-semibold text-ink">Listing</label>
              <select id="listingId" name="listingId" required defaultValue={preselect} className="mt-1 w-full rounded-xl border border-brand-200 bg-white px-3 py-2.5 text-sm">
                <option value="" disabled>Choose a listing…</option>
                {listings.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}
              </select>

              <fieldset className="mt-5">
                <legend className="text-sm font-semibold text-ink">How long?</legend>
                <div className="mt-2 grid gap-3 sm:grid-cols-3">
                  {plans.map((p) => (
                    <label key={p.id} className={`cursor-pointer rounded-2xl border-2 p-4 text-center ${plan === p.id ? "border-brand-700 bg-brand-50" : "border-brand-100 hover:border-brand-300"}`}>
                      <input type="radio" name="plan" value={p.id} checked={plan === p.id} onChange={() => setPlan(p.id)} className="sr-only" />
                      <span className="block text-2xl font-bold text-ink">{p.days} days</span>
                      <span className="mt-1 block font-semibold text-brand-700">{money(p.price_minor)}</span>
                      <span className="mt-1 block text-xs text-slate-500">{money(Math.round(p.price_minor / p.days))} per day</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <button disabled={busy || !plan} className="mt-5 w-full rounded-full bg-brand-700 py-3 font-semibold text-white hover:bg-brand-600 disabled:opacity-60 sm:w-auto sm:px-10">
                {busy ? "Please wait…" : "Continue to payment"}
              </button>
            </>
          )}
        </Form>

        {/* My promotions */}
        <h2 className="mt-10 text-xl font-bold text-ink">My promotions</h2>
        {promotions.length === 0 ? (
          <p className="mt-3 rounded-2xl border border-dashed border-brand-200 bg-white p-8 text-center text-sm text-slate-600">No promotions yet.</p>
        ) : (
          <div className="mt-3 overflow-x-auto rounded-2xl border border-brand-100 bg-white">
            <table className="w-full min-w-[680px] text-left text-sm">
              <thead className="bg-cream text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Listing</th>
                  <th className="px-4 py-3">Plan</th>
                  <th className="px-4 py-3">Dates</th>
                  <th className="px-4 py-3 text-right">Views</th>
                  <th className="px-4 py-3 text-right">Clicks</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-50">
                {promotions.map((p) => {
                  const st = stateOf(p, now);
                  const ctr = p.impressions > 0 ? ((p.clicks / p.impressions) * 100).toFixed(1) : null;
                  const waiting = st.label === "Waiting for payment";
                  return (
                    <tr key={p.id}>
                      <td className="px-4 py-3 font-semibold text-ink">{p.listings?.title ?? "—"}</td>
                      <td className="px-4 py-3 text-slate-700">{p.days} days · {money(p.price_minor)}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {p.starts_at && p.ends_at ? <>{formatDateTime(p.starts_at)}<br />→ {formatDateTime(p.ends_at)}</> : "—"}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">{p.impressions.toLocaleString("en")}</td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {p.clicks.toLocaleString("en")}
                        {ctr && <span className="block text-xs text-slate-500">{ctr}%</span>}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${st.className}`}>{st.label}</span>
                        {waiting && (
                          <span className="mt-2 flex gap-3 text-xs">
                            <a href={`/seller/promotions/${p.id}/pay`} className="font-semibold text-brand-700 hover:underline">Pay now</a>
                            <Form method="post">
                              <input type="hidden" name="id" value={p.id} />
                              <button name="intent" value="cancel" className="font-semibold text-slate-600 hover:underline">Cancel</button>
                            </Form>
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-xs text-slate-500">Views = how many times the sponsored card was shown. Clicks = how many times it was opened. Numbers are approximate.</p>
      </main>
    </div>
  );
}
