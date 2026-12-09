import { useState } from "react";
import { data, redirect } from "react-router";
import type { Route } from "./+types/seller.facebook";
import { getHeaderUser } from "../modules/auth/session.server";
import { requireMyStore } from "../modules/catalog/seller-listings.server";
import { findListings } from "../modules/catalog/listings.server";
import { loadReport } from "../modules/analytics/analytics.server";
import { getSiteUrl } from "../modules/seo/seo.server";
import { marketplaceText, withFacebookTag } from "../modules/facebook/feed";
import { SOURCE_LABEL } from "../modules/analytics/analytics";
import { DashHeader, lastDays, MetricCards, Panel } from "../components/DashboardWidgets";
import { formatMoney } from "../lib/money";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Facebook & Instagram — Marzeneb" }, { name: "robots", content: "noindex" }];
}

type Item = { id: string; title: string; priceMinor: number; link: string; image: string | null; description: string; kind: string };

export async function loader({ request }: Route.LoaderArgs) {
  const { supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/seller/facebook", { headers });
  const store = await requireMyStore(supabase, user.id, headers);
  const site = getSiteUrl(request);
  const range = lastDays(30);
  const [cards, { data: rows }, { data: bySource }, report] = await Promise.all([
    findListings(supabase, { storeId: store.id as string, limit: 300 }),
    supabase.from("listings").select("id, description").eq("store_id", store.id).eq("status", "active").limit(300),
    supabase.rpc("seller_orders_by_source", { days: 30 }),
    loadReport(supabase, "seller", range.from, range.to),
  ]);
  const desc = new Map(((rows as { id: string; description: string | null }[] | null) ?? []).map((r) => [r.id, r.description ?? ""]));
  const items: Item[] = cards.flatMap((c) => {
    const id = c.kind === "product" ? c.product.id : c.service.id;
    if (!id) return [];
    const href = (c.kind === "product" ? c.product.href : c.service.href) ?? "/";
    return [{
      id, kind: c.kind, title: c.kind === "product" ? c.product.title : c.service.title,
      priceMinor: (c.kind === "product" ? c.product.price : c.service.startingPrice).amountMinor,
      link: new URL(href, site).toString(), image: c.kind === "product" ? c.product.imageUrl ?? null : c.service.seller.logoUrl ?? null,
      description: desc.get(id) ?? "",
    }];
  });
  const sources = ((bySource as { source: string; orders: number; sales_minor: number }[] | null) ?? []).map((s) => ({ ...s, orders: Number(s.orders), sales_minor: Number(s.sales_minor) }));
  const fbVisits = (report?.traffic.sources ?? []).filter((s) => s.name === "facebook" || s.name === "instagram").reduce((n, s) => n + Number(s.visits), 0);
  return data(
    {
      store: { name: store.name as string, slug: store.slug as string },
      feedUrl: `${site}/feeds/meta/${store.slug}.csv`,
      items, sources, fbVisits,
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

const birr = (m: number) => formatMoney({ amountMinor: m, currency: "ETB" });

function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="shrink-0 rounded-full border border-brand-300 px-3 py-1 text-xs font-semibold text-brand-800 hover:bg-brand-50"
      onClick={async () => {
        try { await navigator.clipboard.writeText(text); setDone(true); window.setTimeout(() => setDone(false), 1500); } catch { /* copy by hand */ }
      }}>
      {done ? "✓ Copied" : label}
    </button>
  );
}

async function downloadImage(url: string, name: string) {
  try {
    const blob = await (await fetch(url)).blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    URL.revokeObjectURL(a.href);
  } catch {
    window.open(url, "_blank", "noopener");
  }
}

export default function SellerFacebook({ loaderData }: Route.ComponentProps) {
  const { store, feedUrl, items, sources, fbVisits } = loaderData;
  const [open, setOpen] = useState<string | null>(null);
  const fbOrders = sources.filter((s) => s.source === "facebook" || s.source === "instagram");

  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:py-8">
      <DashHeader title="Facebook & Instagram" subtitle="Bring buyers from Facebook to your Marzeneb store — every link opens your product here, where they sign in and order safely." />

      <MetricCards items={[
        { label: "Visits from Facebook & Instagram · 30 days", value: String(fbVisits), icon: "👀", tone: "blue" },
        { label: "Orders from Facebook & Instagram", value: String(fbOrders.reduce((n, s) => n + s.orders, 0)), icon: "🛒", tone: "green" },
        { label: "Sales from Facebook & Instagram", value: birr(fbOrders.reduce((n, s) => n + s.sales_minor, 0)), icon: "💰", tone: "gold" },
        { label: "Products ready to share", value: String(items.length), icon: "📦", tone: "brand" },
      ]} />

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel title="1 · Product feed for Facebook & Instagram ads" className="lg:col-span-2">
          <p className="text-sm text-slate-600">
            Connect this link once in <strong>Meta Commerce Manager</strong>. Your products then appear in Facebook and Instagram <em>catalog ads</em>{" "}
            (you pay Meta for the ads). It updates by itself — new products and prices follow within an hour.
          </p>
          <div className="mt-3 flex items-center gap-2 rounded-xl bg-slate-50 p-2 ring-1 ring-slate-200">
            <code className="min-w-0 flex-1 truncate px-2 text-xs" dir="ltr">{feedUrl}</code>
            <CopyButton text={feedUrl} label="Copy link" />
          </div>
          <ol className="mt-4 list-decimal space-y-1.5 ps-5 text-sm text-slate-700">
            <li>Open <a href="https://business.facebook.com/commerce" target="_blank" rel="noopener noreferrer" className="font-semibold text-brand-700 underline">business.facebook.com/commerce</a> and create a <strong>catalog</strong> (type: E-commerce).</li>
            <li>Catalog → <strong>Data sources</strong> → <strong>Add items</strong> → <strong>Data feed</strong> → <strong>Scheduled feed</strong>.</li>
            <li>Paste the link above, choose <strong>Hourly</strong> or <strong>Daily</strong>, currency <strong>ETB</strong>.</li>
            <li>In Ads Manager, create a campaign with <strong>Catalog</strong> turned on, and pick this catalog.</li>
          </ol>
          <p className="mt-3 text-xs text-slate-500">Products without a photo are left out (Meta needs a picture). Meta Shops and Facebook Marketplace listing by apps are not available for businesses in Ethiopia yet.</p>
        </Panel>

        <Panel title="Orders by source · 30 days">
          {sources.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">No orders in the last 30 days.</p> : (
            <ul className="divide-y divide-slate-100 text-sm">
              {sources.map((s) => (
                <li key={s.source} className="flex items-center justify-between gap-3 py-2">
                  <span className="font-medium text-ink">{SOURCE_LABEL[s.source] ?? s.source}</span>
                  <span className="text-slate-600">{s.orders} · {birr(s.sales_minor)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="2 · Post to Facebook  ·  3 · Copy for Facebook Marketplace">
        <p className="text-sm text-slate-600">
          <strong>Share</strong> opens Facebook with your product's photo, name and price — post it on your Page, your profile or a group.
          <strong> Marketplace</strong> gives you the title, price, description (with your Marzeneb link) and photo to paste when you list it yourself on Facebook Marketplace.
          Facebook sometimes hides outside links in Marketplace listings, so also reply to buyers' messages with your link.
        </p>
        {items.length === 0 ? <p className="mt-4 text-sm text-slate-500">You have no active listings yet.</p> : (
          <ul className="mt-4 divide-y divide-slate-100">
            {items.map((it) => {
              const mp = marketplaceText({ title: it.title, priceMinor: it.priceMinor, description: it.description, link: it.link, storeName: store.name });
              const share = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(withFacebookTag(it.link, "share"))}`;
              return (
                <li key={it.id} className="py-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-slate-100">
                      {it.image ? <img src={it.image} alt="" className="h-full w-full object-cover" /> : "📦"}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-ink">{it.title}</span>
                      <span className="block text-xs text-slate-500">{birr(it.priceMinor)}</span>
                    </span>
                    <a href={share} target="_blank" rel="noopener noreferrer" className="rounded-full bg-[#1877f2] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#166fe5]">Share to Facebook</a>
                    <button type="button" onClick={() => setOpen(open === it.id ? null : it.id)} aria-expanded={open === it.id}
                      className="rounded-full border border-slate-300 px-4 py-1.5 text-xs font-semibold text-ink hover:bg-slate-50">
                      {open === it.id ? "Close" : "Marketplace text"}
                    </button>
                  </div>
                  {open === it.id && (
                    <div className="mt-3 space-y-2 rounded-xl bg-slate-50 p-3 text-sm ring-1 ring-slate-200">
                      {([["Title", mp.title], ["Price (ETB)", mp.price], ["Description", mp.description]] as const).map(([k, v]) => (
                        <div key={k} className="flex items-start gap-2">
                          <span className="w-24 shrink-0 pt-1 text-xs font-semibold text-slate-500">{k}</span>
                          <p className="min-w-0 flex-1 whitespace-pre-line break-words rounded-lg bg-white p-2 ring-1 ring-slate-200">{v}</p>
                          <CopyButton text={v} />
                        </div>
                      ))}
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {it.image && <button type="button" onClick={() => downloadImage(it.image!, `${it.title.slice(0, 40)}.jpg`)} className="rounded-full border border-brand-300 px-3 py-1 text-xs font-semibold text-brand-800 hover:bg-brand-50">⬇ Download photo</button>}
                        <a href="https://www.facebook.com/marketplace/create/item" target="_blank" rel="noopener noreferrer" className="rounded-full bg-[#1877f2] px-3 py-1 text-xs font-semibold text-white">Open Facebook Marketplace ↗</a>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </main>
  );
}
