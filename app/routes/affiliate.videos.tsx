import { useState } from "react";
import { data, Form, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/affiliate.videos";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { getMyAffiliate, getOffers, getProgram } from "../modules/affiliates/affiliates.server";
import { affiliateErrorText, offerValue, rateLabel, type Offer } from "../modules/affiliates/affiliates";
import { inspectVideoLink } from "../modules/videos/videos.server";
import { PLATFORM_NAME, thumbnailFor, type Platform } from "../modules/videos/videos";
import { formatMoney } from "../lib/money";
import { siteUrlFrom } from "../modules/seo/seo";
import { DashHeader, Panel } from "../components/DashboardWidgets";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Affiliate products & videos — Marzeneb" }, { name: "robots", content: "noindex" }];
}

const UUID = /^[0-9a-f-]{36}$/i;

type MyVideo = {
  id: string; platform: Platform; video_ref: string; title: string; thumbnail_url: string | null; status: string; review_note: string | null;
  views: number; likes: number; buy_clicks: number; created_at: string; stores: { name: string; slug: string } | null;
  store_video_items: { listing_id: string; position: number; listings: { title: string } | null }[];
};

export async function loader({ request }: Route.LoaderArgs) {
  const { supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/affiliate/videos", { headers });
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").slice(0, 80);
  const picked = url.searchParams.getAll("listing").filter((x) => UUID.test(x)).slice(0, 5);
  const [program, me] = await Promise.all([getProgram(supabase), getMyAffiliate(supabase, user.id)]);
  if (!me || me.status !== "approved") throw redirect("/affiliate", { headers });
  const [offers, { data: vids }] = await Promise.all([
    getOffers(supabase, q || null, 30),
    supabase.from("store_videos")
      .select("id, platform, video_ref, title, thumbnail_url, status, review_note, views, likes, buy_clicks, created_at, stores(name, slug), store_video_items(listing_id, position, listings(title))")
      .eq("affiliate_id", user.id).order("created_at", { ascending: false }).limit(200),
  ]);
  // Products chosen for the next video (they stay chosen while searching)
  const chosen = picked.length ? await getOffersById(supabase, picked) : [];
  return data(
    { program, handle: me.handle, offers, chosen, q, videos: ((vids as unknown as MyVideo[] | null) ?? []).map((v) => ({ ...v, thumb: thumbnailFor(v.platform, v.video_ref, v.thumbnail_url) })) },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

async function getOffersById(supabase: Parameters<typeof getOffers>[0], ids: string[]): Promise<Offer[]> {
  // Small list: read the open offers and keep the chosen ones
  const all = await getOffers(supabase, null, 60);
  const found = all.filter((o) => ids.includes(o.listing_id));
  if (found.length === ids.length) return found;
  const { data: rows } = await supabase.from("affiliate_offers").select("listing_id, kind, percent_bps, fixed_minor, listings(title, slug, department, price_minor, store_id, stores(name, slug))").in("listing_id", ids);
  type R = { listing_id: string; kind: "percent" | "fixed"; percent_bps: number | null; fixed_minor: number | null; listings: { title: string; slug: string; department: string; price_minor: number; store_id: string; stores: { name: string; slug: string } | null } | null };
  return ((rows as unknown as R[] | null) ?? []).filter((r) => r.listings).map((r) => ({
    listing_id: r.listing_id, title: r.listings!.title, slug: r.listings!.slug, department: r.listings!.department, price_minor: Number(r.listings!.price_minor),
    store_id: r.listings!.store_id, store_name: r.listings!.stores?.name ?? "", store_slug: r.listings!.stores?.slug ?? "",
    kind: r.kind, percent_bps: r.percent_bps, fixed_minor: r.fixed_minor == null ? null : Number(r.fixed_minor), approved_videos: 0,
  }));
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const fail = (m: string) => data({ error: m, ok: null as string | null }, { status: 400, headers });
  if (intent === "submit") {
    const ids = form.getAll("listing").map(String).filter((x) => UUID.test(x));
    const title = String(form.get("title") ?? "").trim();
    const info = await inspectVideoLink(String(form.get("link") ?? ""));
    if (!info) return fail("Paste a public video link from YouTube, TikTok, Facebook or Snapchat Spotlight.");
    if (!title && !info.title) return fail("Please type a title for this video (Facebook and Snapchat don't share it).");
    const { error } = await supabase.rpc("affiliate_submit_video", {
      new_platform: info.platform, new_ref: info.ref, is_vertical: info.vertical, new_title: title || info.title || "Video",
      new_caption: String(form.get("caption") ?? "").trim() || null, new_thumbnail: info.thumbnail, listing_ids: ids,
    });
    if (error) return fail(affiliateErrorText(error.message));
    return data({ error: null as string | null, ok: "Video sent to the store owner. We'll notify you when they approve it." }, { headers });
  }
  if (intent === "delete") {
    const id = String(form.get("id") ?? "");
    if (!UUID.test(id)) return fail("Video not found.");
    const { error } = await supabase.rpc("affiliate_delete_video", { target: id });
    if (error) return fail(affiliateErrorText(error.message));
    return data({ error: null as string | null, ok: "Video removed from Marzeneb." }, { headers });
  }
  return fail("Unknown action.");
}

const field = "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";
const birr = (m: number) => formatMoney({ amountMinor: Number(m), currency: "ETB" });
const STATUS: Record<string, [string, string]> = {
  pending: ["⏳ Waiting for the store", "bg-amber-50 text-amber-800"],
  active: ["✅ Approved · live", "bg-green-50 text-green-800"],
  rejected: ["✗ Not approved", "bg-red-50 text-red-800"],
  removed: ["Removed by staff", "bg-slate-100 text-slate-600"],
};

export default function AffiliateVideos({ loaderData, actionData, matches }: Route.ComponentProps) {
  const { program, handle, offers, chosen, q, videos } = loaderData;
  const busy = useNavigation().state === "submitting";
  const site = siteUrlFrom(matches);
  const [picked, setPicked] = useState<Offer[]>(chosen);
  const store = picked[0]?.store_id ?? null;
  const toggle = (o: Offer) =>
    setPicked((p) => (p.some((x) => x.listing_id === o.listing_id) ? p.filter((x) => x.listing_id !== o.listing_id) : p.length >= 5 ? p : [...p, o]));

  return (
    <div className="space-y-6">
      <DashHeader title="🎬 Products & videos" subtitle="Pick products that are open for affiliates, make a video, post it on your social media, then submit the link here." />
      {!program.live && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">The affiliate program is paused right now. You can't submit new videos.</p>}
      {actionData?.error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{actionData.error}</p>}
      {actionData?.ok && <p role="status" className="rounded-xl bg-green-50 p-3 text-sm text-green-800">✅ {actionData.ok}</p>}

      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <Panel title="Products open for affiliates">
          <Form method="get" className="mt-3 flex gap-2">
            <input name="q" defaultValue={q} placeholder="Search products or stores…" aria-label="Search" className={`${field} mt-0`} />
            {picked.map((p) => <input key={p.listing_id} type="hidden" name="listing" value={p.listing_id} />)}
            <button className="rounded-lg bg-slate-800 px-4 text-sm font-semibold text-white">Search</button>
          </Form>
          {offers.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">No products found. Sellers open products for affiliates from their dashboard.</p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100">
              {offers.map((o) => {
                const on = picked.some((p) => p.listing_id === o.listing_id);
                const otherStore = !!store && store !== o.store_id;
                return (
                  <li key={o.listing_id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                    <div className="min-w-0 flex-1">
                      <a href={`/listing/${o.slug}`} target="_blank" rel="noreferrer" className="font-semibold text-ink hover:underline">{o.title}</a>
                      <p className="text-xs text-slate-500">{o.store_name} · {birr(o.price_minor)} · {o.approved_videos} affiliate video{o.approved_videos === 1 ? "" : "s"}</p>
                    </div>
                    <span className="rounded-full bg-green-50 px-3 py-1 text-xs font-bold text-green-800">You earn {rateLabel(o.kind, offerValue(o))}</span>
                    <button type="button" onClick={() => toggle(o)} disabled={!on && (otherStore || picked.length >= 5)}
                      title={otherStore ? "One store per video" : undefined}
                      className={`rounded-full px-3 py-1 text-xs font-semibold ${on ? "bg-brand-700 text-white" : "bg-brand-50 text-brand-800 disabled:opacity-40"}`}>
                      {on ? "✓ Tagged" : "+ Tag"}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        <Panel title="Submit a video">
          <Form method="post" className="mt-3 space-y-3" key={actionData?.ok ?? "new"}>
            <input type="hidden" name="intent" value="submit" />
            <div>
              <p className="text-sm font-semibold text-ink">Tagged products ({picked.length}/5, one store)</p>
              {picked.length === 0 ? (
                <p className="mt-1 text-xs text-slate-500">Tap “+ Tag” on products on the left.</p>
              ) : (
                <ul className="mt-1 space-y-1">
                  {picked.map((p) => (
                    <li key={p.listing_id} className="flex items-center gap-2 rounded-lg bg-brand-50 px-2 py-1 text-xs">
                      <input type="hidden" name="listing" value={p.listing_id} />
                      <span className="min-w-0 flex-1 truncate">{p.title}</span>
                      <button type="button" onClick={() => toggle(p)} aria-label={`Remove ${p.title}`} className="font-bold text-slate-500">×</button>
                    </li>
                  ))}
                </ul>
              )}
              {picked[0] && <p className="mt-1 text-xs text-slate-500">Store owner who reviews it: <b>{picked[0].store_name}</b></p>}
            </div>
            <label className="block text-sm font-semibold text-ink">Video link (YouTube, TikTok, Facebook or Snapchat)
              <input name="link" type="url" required placeholder="https://www.tiktok.com/@you/video/…" className={field} />
            </label>
            <label className="block text-sm font-semibold text-ink">Title
              <input name="title" maxLength={150} placeholder="Taken from the video when empty" className={field} />
            </label>
            <label className="block text-sm font-semibold text-ink">Caption (optional)
              <textarea name="caption" maxLength={500} rows={2} className={field} />
            </label>
            <button disabled={busy || picked.length === 0 || !program.live} className="w-full rounded-full bg-brand-700 py-2.5 font-semibold text-white disabled:opacity-50">
              {busy ? "Sending…" : "Send to the store owner"}
            </button>
          </Form>
        </Panel>
      </div>

      <Panel title={`My videos (${videos.length})`}>
        {videos.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">No videos yet.</p>
        ) : (
          <ul className="mt-3 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {videos.map((v) => {
              const [label, tone] = STATUS[v.status] ?? [v.status, "bg-slate-100"];
              const share = `${site}/watch/${v.id}?aff=${handle}`;
              return (
                <li key={v.id} className="overflow-hidden rounded-xl ring-1 ring-slate-200">
                  <div className="flex gap-3 p-3">
                    {v.thumb ? <img src={v.thumb} alt="" className="h-20 w-16 shrink-0 rounded-lg object-cover" /> : <span className="flex h-20 w-16 shrink-0 items-center justify-center rounded-lg bg-brand-950 text-white">▶</span>}
                    <div className="min-w-0 text-sm">
                      <p className="font-semibold text-ink line-clamp-2">{v.title}</p>
                      <p className="text-xs text-slate-500">{PLATFORM_NAME[v.platform]} · {v.stores?.name}</p>
                      <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${tone}`}>{label}</span>
                    </div>
                  </div>
                  {v.status === "rejected" && v.review_note && <p className="mx-3 mb-2 rounded-lg bg-red-50 p-2 text-xs text-red-800">Store: {v.review_note}</p>}
                  <p className="px-3 text-xs text-slate-500">
                    Tags: {[...v.store_video_items].sort((a, b) => a.position - b.position).map((i) => i.listings?.title).filter(Boolean).join(", ")}
                  </p>
                  {v.status === "active" && (
                    <p className="px-3 pt-1 text-xs text-slate-500">👁 {v.views} · ♥ {v.likes} · 🛒 {v.buy_clicks}</p>
                  )}
                  <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 px-3 py-2 text-xs">
                    {v.status === "active" && (
                      <button type="button" onClick={() => void navigator.clipboard?.writeText(share)} className="font-semibold text-brand-700">🔗 Copy share link</button>
                    )}
                    <Form method="post" className="ms-auto" onSubmit={(e) => { if (!confirm("Remove this video from Marzeneb?")) e.preventDefault(); }}>
                      <input type="hidden" name="intent" value="delete" />
                      <input type="hidden" name="id" value={v.id} />
                      <button className="font-semibold text-red-700">Remove</button>
                    </Form>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </div>
  );
}
