import { data, Form } from "react-router";
import type { Route } from "./+types/admin.seo";
import { SiteHeader } from "../components/SiteHeader";
import { AdminShell } from "../components/AdminShell";
import { getHeaderUser } from "../modules/auth/session.server";
import { requireStaff } from "../modules/admin/admin.server";
import { getIndexNowKey, getSiteUrl, getVerification, isSiteUrlConfigured, pingIndexNow } from "../modules/seo/seo.server";

export function meta({}: Route.MetaArgs) {
  return [{ title: "SEO — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

type Overview = {
  top: { term: string; searches: number; last_results: number }[];
  zero: { term: string; searches: number; zero_results: number }[];
  weak: { id: string; title: string; slug: string; store_slug: string; store_name: string; description_length: number; photos: number }[];
  counts: { listings: number; stores: number; categories: number; terms: number };
};

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin", "moderator"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const { data: o } = await supabase.rpc("admin_seo_overview");
  const site = getSiteUrl(request);
  const verify = getVerification();
  return data(
    {
      headerUser, roles, site,
      isAdmin: roles.includes("admin"),
      overview: (o as Overview | null) ?? { top: [], zero: [], weak: [], counts: { listings: 0, stores: 0, categories: 0, terms: 0 } },
      setup: {
        siteUrlConfigured: isSiteUrlConfigured(),
        google: Boolean(verify.google),
        bing: Boolean(verify.bing),
        indexNow: Boolean(getIndexNowKey()),
      },
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { headers } = await requireStaff(request, ["admin"]);
  if (!getIndexNowKey()) return data({ ok: false, message: "Add the INDEXNOW_KEY setting first (steps below)." }, { status: 400, headers });
  // Re-announce the main pages (sitemaps tell them about everything else)
  const status = await pingIndexNow(request, ["/", "/d/physical", "/d/digital", "/d/service"]);
  const ok = status === 200 || status === 202;
  const why: Record<number, string> = { 400: "bad request", 403: "key not accepted — check /indexnow.txt shows your key", 422: "addresses don't match your domain (check SITE_URL)", 429: "too many requests — try later" };
  return data(
    { ok, message: ok ? `IndexNow accepted (${status}). Bing, Yandex, Naver, Seznam and Yep were told.` : `IndexNow answered ${status ?? "nothing"}${status && why[status] ? `: ${why[status]}` : ""}.` },
    { headers },
  );
}

function Step({ done, title, children }: { done: boolean; title: string; children: React.ReactNode }) {
  return (
    <li className="rounded-2xl border border-brand-100 bg-white p-4">
      <p className="font-semibold text-ink">{done ? "✅" : "⬜"} {title}</p>
      <div className="mt-1 space-y-1 text-slate-700">{children}</div>
    </li>
  );
}

export default function AdminSeo({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, roles, site, overview, setup, isAdmin } = loaderData;
  const code = "rounded bg-cream px-1.5 py-0.5 font-mono text-xs";
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <AdminShell roles={roles} active="/admin/seo" title="SEO">
        <h1 className="mt-4 text-2xl font-bold text-ink">🔎 Search engines (SEO)</h1>
        <p className="max-w-3xl text-sm text-slate-600">
          Every active store, product, service and category is listed in your <a href={`${site}/sitemap.xml`} className="font-semibold text-brand-700 underline" target="_blank" rel="noopener noreferrer">sitemap</a> and
          carries price, stock and rating data for Google. Search engines usually need a few days to a few weeks to show new sites.
        </p>
        {actionData?.message && <p role={actionData.ok ? "status" : "alert"} className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{actionData.message}</p>}

        <dl className="mt-4 grid max-w-3xl grid-cols-2 gap-3 sm:grid-cols-4">
          {[["Listings in sitemap", overview.counts.listings], ["Stores", overview.counts.stores], ["Categories", overview.counts.categories], ["Search words seen", overview.counts.terms]].map(([k, v]) => (
            <div key={k} className="rounded-2xl border border-brand-100 bg-white p-4"><dt className="text-xs text-slate-500">{k}</dt><dd className="text-2xl font-bold text-ink">{v}</dd></div>
          ))}
        </dl>

        <section className="mt-8 max-w-3xl">
          <h2 className="text-lg font-bold text-ink">Setup checklist</h2>
          <ol className="mt-2 space-y-2 text-sm">
            <Step done={setup.siteUrlConfigured} title="1. Your own domain is the main address">
              <p>Main address now: <span className={code}>{site}</span></p>
              <p>Add your domain in Cloudflare → Workers → marzeneb → Settings → Domains & Routes, then run <span className={code}>npx wrangler secret put SITE_URL</span> and type e.g. <span className={code}>https://marzeneb.com</span>. The old workers.dev address then tells search engines to use your domain.</p>
            </Step>
            <Step done={setup.google} title="2. Google Search Console">
              <p>Open search.google.com/search-console → Add property → <strong>URL prefix</strong> with your address → choose <strong>HTML tag</strong> and copy only the code inside <span className={code}>content="…"</span>.</p>
              <p>Run <span className={code}>npx wrangler secret put GOOGLE_SITE_VERIFICATION</span>, paste the code, deploy, then click Verify. (Or use the <strong>Domain</strong> property with Cloudflare DNS — no code needed.)</p>
              <p>Then: Sitemaps → enter <span className={code}>sitemap.xml</span> → Submit.</p>
            </Step>
            <Step done={setup.bing} title="3. Bing Webmaster Tools (Bing results are also used by Yahoo and DuckDuckGo)">
              <p>bing.com/webmasters → you can <strong>Import from Google Search Console</strong> (easiest), or add the site and use the meta tag: <span className={code}>npx wrangler secret put BING_SITE_VERIFICATION</span>.</p>
              <p>Submit <span className={code}>{site}/sitemap.xml</span> there too.</p>
            </Step>
            <Step done={setup.indexNow} title="4. Instant updates (IndexNow)">
              <p>Make a key in PowerShell: <span className={code}>[guid]::NewGuid().ToString("N")</span> then <span className={code}>npx wrangler secret put INDEXNOW_KEY</span> and paste it.</p>
              <p>Check <a href={`${site}/indexnow.txt`} className="underline" target="_blank" rel="noopener noreferrer">{site}/indexnow.txt</a> shows the key. From then on every published or changed listing is announced automatically.</p>
              {isAdmin && setup.indexNow && (
                <Form method="post"><button className="mt-2 rounded-full bg-brand-700 px-4 py-1.5 text-xs font-semibold text-white">Test IndexNow now</button></Form>
              )}
            </Step>
          </ol>
        </section>

        <div className="mt-8 grid max-w-5xl gap-6 lg:grid-cols-2">
          <section>
            <h2 className="text-lg font-bold text-ink">🔥 Top searches (90 days)</h2>
            <p className="text-xs text-slate-500">Share these with sellers: they are the words buyers use.</p>
            <ol className="mt-2 divide-y divide-brand-50 rounded-2xl border border-brand-100 bg-white text-sm">
              {overview.top.length === 0 && <li className="p-4 text-slate-500">No searches yet.</li>}
              {overview.top.map((r) => (
                <li key={r.term} className="flex justify-between gap-2 px-4 py-2"><a href={`/search?q=${encodeURIComponent(r.term)}`} className="truncate text-ink hover:underline">{r.term}</a><span className="text-slate-500">{r.searches}×</span></li>
              ))}
            </ol>
          </section>
          <section>
            <h2 className="text-lg font-bold text-ink">🕳️ Searches that found nothing</h2>
            <p className="text-xs text-slate-500">Demand nobody serves yet — invite sellers who have these.</p>
            <ol className="mt-2 divide-y divide-brand-50 rounded-2xl border border-brand-100 bg-white text-sm">
              {overview.zero.length === 0 && <li className="p-4 text-slate-500">None. 🎉</li>}
              {overview.zero.map((r) => (
                <li key={r.term} className="flex justify-between gap-2 px-4 py-2"><span className="truncate text-ink">{r.term}</span><span className="text-slate-500">{r.searches}×</span></li>
              ))}
            </ol>
          </section>
        </div>

        <section className="mt-8 max-w-5xl">
          <h2 className="text-lg font-bold text-ink">🩹 Listings that are hard to find ({overview.weak.length})</h2>
          <p className="text-xs text-slate-500">Short titles, short descriptions or no photos. Sellers see tips and a score when they edit.</p>
          <div className="mt-2 overflow-x-auto rounded-2xl border border-brand-100 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-cream text-start text-xs text-slate-600"><tr><th className="px-3 py-2 text-start">Listing</th><th className="px-3 py-2 text-start">Store</th><th className="px-3 py-2">Description</th><th className="px-3 py-2">Photos</th></tr></thead>
              <tbody className="divide-y divide-brand-50">
                {overview.weak.length === 0 && <tr><td colSpan={4} className="p-4 text-center text-slate-500">All good.</td></tr>}
                {overview.weak.map((w) => (
                  <tr key={w.id}>
                    <td className="px-3 py-2"><a href={`/store/${w.store_slug}/${w.slug}`} className="text-ink underline">{w.title}</a>{w.title.length < 15 && <span className="ms-1 text-xs text-red-700">short title</span>}</td>
                    <td className="px-3 py-2"><a href={`/store/${w.store_slug}`} className="text-slate-600 hover:underline">{w.store_name}</a></td>
                    <td className={`px-3 py-2 text-center ${w.description_length < 80 ? "text-red-700" : ""}`}>{w.description_length} chars</td>
                    <td className={`px-3 py-2 text-center ${w.photos === 0 ? "text-red-700" : ""}`}>{w.photos}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </AdminShell>
    </div>
  );
}
