import { useState } from "react";
import { data, Form, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/seller.affiliates";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { requireMyStore } from "../modules/catalog/seller-listings.server";
import { getProgram } from "../modules/affiliates/affiliates.server";
import { affiliateErrorText, parseCommission, rateLabel, STATE_LABEL } from "../modules/affiliates/affiliates";
import { embedUrl, PLATFORM_NAME, type Platform } from "../modules/videos/videos";
import { formatMoney } from "../lib/money";
import { DashHeader, MetricCards, Panel } from "../components/DashboardWidgets";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Affiliate marketers — Marzeneb" }, { name: "robots", content: "noindex" }];
}

const UUID = /^[0-9a-f-]{36}$/i;

type Listing = { id: string; title: string; price_minor: number; status: string; affiliate_offers: { kind: "percent" | "fixed"; percent_bps: number | null; fixed_minor: number | null; active: boolean } | null };
type Pending = {
  id: string; platform: Platform; video_ref: string; vertical: boolean; title: string; caption: string | null; status: string; created_at: string;
  affiliate_id: string; store_video_items: { listings: { title: string } | null }[];
};
type Commission = { id: string; created_at: string; title: string; affiliate_handle: string; order_number: string; seller_order_id: string; amount_minor: number; rate_kind: string; rate_value: number; state: string };

export async function loader({ request }: Route.LoaderArgs) {
  const { supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/seller/affiliates", { headers });
  const store = await requireMyStore(supabase, user.id, headers);
  const [program, { data: listings }, { data: pending }, { data: live }, { data: commissions }] = await Promise.all([
    getProgram(supabase),
    supabase.from("listings").select("id, title, price_minor, status, affiliate_offers(kind, percent_bps, fixed_minor, active)")
      .eq("store_id", store.id).in("status", ["active", "paused"]).order("title").limit(500),
    supabase.from("store_videos").select("id, platform, video_ref, vertical, title, caption, status, created_at, affiliate_id, store_video_items(listings(title))")
      .eq("store_id", store.id).eq("status", "pending").not("affiliate_id", "is", null).order("created_at").limit(50),
    supabase.from("store_videos").select("id, title, status, views, buy_clicks, affiliate_id")
      .eq("store_id", store.id).eq("status", "active").not("affiliate_id", "is", null).order("created_at", { ascending: false }).limit(100),
    supabase.rpc("seller_affiliate_commissions", { how_many: 200 }),
  ]);
  return data(
    {
      program,
      listings: (listings as unknown as Listing[] | null) ?? [],
      pending: (pending as unknown as Pending[] | null) ?? [],
      live: (live as { id: string; title: string; views: number; buy_clicks: number }[] | null) ?? [],
      commissions: (commissions as Commission[] | null) ?? [],
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const fail = (m: string) => data({ error: m, ok: null as string | null }, { status: 400, headers });
  const ok = (m: string) => data({ error: null as string | null, ok: m }, { headers });
  const id = String(form.get("id") ?? "");
  if (!UUID.test(id)) return fail("Not found. Reload the page.");

  if (intent === "offer") {
    const turnOn = form.get("on") === "1";
    const parsed = turnOn ? parseCommission(String(form.get("kind")), String(form.get("amount") ?? "")) : null;
    if (turnOn && !parsed) return fail("Type the commission: a percent (for example 10) or an amount in birr (for example 50).");
    const { error } = await supabase.rpc("seller_set_affiliate_offer", {
      target_listing: id, offer_kind: parsed?.kind ?? "percent", amount: parsed?.amount ?? 1, turn_on: turnOn,
    });
    if (error) return fail(affiliateErrorText(error.message));
    return ok(turnOn ? "Open for affiliates. Approved affiliates can now make videos for it." : "Closed for affiliates (earlier sales still earn their commission).");
  }
  if (intent === "approve" || intent === "reject") {
    const { error } = await supabase.rpc("seller_review_affiliate_video", {
      target: id, approve: intent === "approve", note: String(form.get("note") ?? "").trim() || null,
    });
    if (error) return fail(affiliateErrorText(error.message));
    return ok(intent === "approve" ? "Approved. The video is live on your store, in Watch and on the product pages." : "Rejected. The affiliate sees your note.");
  }
  if (intent === "takedown") {
    const { error } = await supabase.rpc("seller_review_affiliate_video", { target: id, approve: false, note: String(form.get("note") ?? "").trim() });
    if (error) return fail(affiliateErrorText(error.message));
    return ok("The video is no longer shown.");
  }
  return fail("Unknown action.");
}

const birr = (m: number) => formatMoney({ amountMinor: Number(m), currency: "ETB" });
const field = "rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm";

function OfferRow({ l, disabled }: { l: Listing; disabled: boolean }) {
  const o = l.affiliate_offers;
  const on = !!o?.active;
  const [kind, setKind] = useState<"percent" | "fixed">(o?.kind ?? "percent");
  const current = o ? (o.kind === "percent" ? (o.percent_bps ?? 0) / 100 : Number(o.fixed_minor ?? 0) / 100) : 10;
  return (
    <li className="flex flex-wrap items-center gap-2 py-3 text-sm">
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold text-ink">{l.title}</p>
        <p className="text-xs text-slate-500">
          {birr(l.price_minor)} · {on && o ? <span className="font-semibold text-green-700">Open · {rateLabel(o.kind, Number(o.kind === "percent" ? o.percent_bps : o.fixed_minor))}</span> : "Not open"}
        </p>
      </div>
      <Form method="post" className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="intent" value="offer" />
        <input type="hidden" name="id" value={l.id} />
        <input type="hidden" name="on" value="1" />
        <select name="kind" value={kind} onChange={(e) => setKind(e.target.value as "percent" | "fixed")} aria-label="Commission type" className={field}>
          <option value="percent">Percent %</option>
          <option value="fixed">Fixed birr / item</option>
        </select>
        <input name="amount" defaultValue={current} inputMode="decimal" aria-label="Commission" className={`${field} w-24`} />
        <button disabled={disabled} className="rounded-full bg-brand-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40">{on ? "Update" : "Open"}</button>
      </Form>
      {on && (
        <Form method="post">
          <input type="hidden" name="intent" value="offer" />
          <input type="hidden" name="id" value={l.id} />
          <input type="hidden" name="on" value="0" />
          <button className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700">Close</button>
        </Form>
      )}
    </li>
  );
}

export default function SellerAffiliates({ loaderData, actionData }: Route.ComponentProps) {
  const { program, listings, pending, live, commissions } = loaderData;
  const busy = useNavigation().state === "submitting";
  const [q, setQ] = useState("");
  const sum = (s: string) => commissions.filter((c) => c.state === s).reduce((a, c) => a + Number(c.amount_minor), 0);
  const openCount = listings.filter((l) => l.affiliate_offers?.active).length;
  const shown = listings.filter((l) => l.title.toLowerCase().includes(q.toLowerCase())).slice(0, 100);

  return (
    <div className="space-y-6">
      <DashHeader title="🎥 Affiliate marketers"
        subtitle="Let creators make videos about your products. You approve each video. When a buyer buys from it, the creator earns the commission you set — taken from your part of the sale, only after the order is completed." />
      {!program.ready && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">Run migration 0045 first (Supabase → SQL Editor).</p>}
      {program.ready && !program.live && (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          The affiliate program is off right now{!program.platformPayments ? " (it works only when buyers pay through Marzeneb)" : ""}. Affiliate videos are hidden and new sales don't earn commission.
        </p>
      )}
      {actionData?.error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{actionData.error}</p>}
      {actionData?.ok && <p role="status" className="rounded-xl bg-green-50 p-3 text-sm text-green-800">✅ {actionData.ok}</p>}

      <MetricCards items={[
        { label: "Videos to review", value: String(pending.length), icon: "🎬", tone: pending.length ? "red" : "brand", href: "#review" },
        { label: "Products open", value: String(openCount), icon: "🏷️", tone: "brand", href: "#offers" },
        { label: "Commission waiting", value: birr(sum("waiting")), icon: "⏳", tone: "gold", href: "#commissions" },
        { label: "Commission earned (to be / paid)", value: birr(sum("payable") + sum("paid")), icon: "💸", tone: "green", href: "#commissions" },
      ]} />

      <div id="review">
        <Panel title={`Videos waiting for you (${pending.length})`}>
          {pending.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">Nothing to review. Affiliates' videos for your products appear here.</p>
          ) : (
            <ul className="mt-3 grid gap-5 md:grid-cols-2">
              {pending.map((v) => (
                <li key={v.id} className="rounded-xl p-3 ring-1 ring-slate-200">
                  <div className={`mx-auto overflow-hidden rounded-lg bg-black ${v.vertical ? "aspect-[9/16] max-h-[420px]" : "aspect-video"}`}>
                    <iframe src={embedUrl(v.platform, v.video_ref, { muted: true })} title={v.title} className="h-full w-full" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" loading="lazy" />
                  </div>
                  <p className="mt-2 font-semibold text-ink">{v.title}</p>
                  {v.caption && <p className="text-sm text-slate-600">{v.caption}</p>}
                  <p className="mt-1 text-xs text-slate-500">{PLATFORM_NAME[v.platform]} · Tags: {v.store_video_items.map((i) => i.listings?.title).filter(Boolean).join(", ")}</p>
                  <Form method="post" className="mt-3 space-y-2">
                    <input type="hidden" name="id" value={v.id} />
                    <input name="note" maxLength={500} placeholder="Note to the creator (required to reject)" className={`${field} w-full`} />
                    <div className="flex gap-2">
                      <button name="intent" value="approve" disabled={busy} className="flex-1 rounded-full bg-green-700 py-2 text-sm font-semibold text-white">✓ Approve</button>
                      <button name="intent" value="reject" disabled={busy} className="flex-1 rounded-full bg-red-50 py-2 text-sm font-semibold text-red-800 ring-1 ring-red-200">✗ Reject</button>
                    </div>
                  </Form>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <div id="offers">
        <Panel title="Open products for affiliates">
          <p className="mt-1 text-xs text-slate-500">
            Percent: up to {program.maxPercentBps / 100}% of the price. Fixed: birr per item sold, less than the price. Changing it affects only new sales.
          </p>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search my listings…" aria-label="Search my listings" className={`${field} mt-3 w-full`} />
          <ul className="mt-2 divide-y divide-slate-100">
            {shown.map((l) => <OfferRow key={l.id} l={l} disabled={busy || !program.live} />)}
          </ul>
        </Panel>
      </div>

      {live.length > 0 && (
        <Panel title={`Approved affiliate videos (${live.length})`}>
          <ul className="mt-2 divide-y divide-slate-100">
            {live.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <a href={`/watch/${v.id}`} className="min-w-0 flex-1 truncate font-semibold text-ink hover:underline">{v.title}</a>
                <span className="text-xs text-slate-500">👁 {v.views} · 🛒 {v.buy_clicks}</span>
                <Form method="post" className="flex gap-1" onSubmit={(e) => { if (!confirm("Stop showing this video?")) e.preventDefault(); }}>
                  <input type="hidden" name="intent" value="takedown" />
                  <input type="hidden" name="id" value={v.id} />
                  <input name="note" required minLength={5} placeholder="Why?" className={`${field} w-32`} />
                  <button className="rounded-full bg-slate-100 px-3 text-xs font-semibold text-slate-700">Take down</button>
                </Form>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <div id="commissions">
        <Panel title="Commission on your sales">
          <p className="mt-1 text-xs text-slate-500">Marzeneb pays the creator and keeps this amount from your part of the order.</p>
          {commissions.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">No affiliate sales yet.</p>
          ) : (
            <ul className="mt-2 divide-y divide-slate-100">
              {commissions.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                  <span className="text-xs text-slate-500">{new Date(c.created_at).toLocaleDateString("en-GB")}</span>
                  <a href={`/seller/orders/${c.seller_order_id}`} className="min-w-0 flex-1 truncate hover:underline"><b>{c.title}</b> · {c.order_number}</a>
                  <span className="text-xs text-slate-500">@{c.affiliate_handle} · {rateLabel(c.rate_kind, Number(c.rate_value))}</span>
                  <span className="text-xs">{STATE_LABEL[c.state] ?? c.state}</span>
                  <span className="font-bold">{birr(c.amount_minor)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
