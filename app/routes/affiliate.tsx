import { useState } from "react";
import { data, redirect } from "react-router";
import type { Route } from "./+types/affiliate";
import { getHeaderUser } from "../modules/auth/session.server";
import { getMyAffiliate, getProgram } from "../modules/affiliates/affiliates.server";
import { STATE_LABEL } from "../modules/affiliates/affiliates";
import { siteUrlFrom } from "../modules/seo/seo";
import { formatMoney } from "../lib/money";
import { DashHeader, MetricCards, Panel } from "../components/DashboardWidgets";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Affiliate — Marzeneb" }, { name: "robots", content: "noindex" }];
}

type Summary = { status: string; handle: string; visits: number; videos_live: number; videos_pending: number; waiting_minor: number; payable_minor: number; paid_minor: number; sales: number };
type Commission = { id: string; created_at: string; title: string; store_name: string; amount_minor: number; state: string };

export async function loader({ request }: Route.LoaderArgs) {
  const { supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/affiliate", { headers });
  const [program, me] = await Promise.all([getProgram(supabase), getMyAffiliate(supabase, user.id)]);
  let summary: Summary | null = null;
  let recent: Commission[] = [];
  if (me?.status === "approved" || me?.status === "suspended") {
    const [{ data: s }, { data: c }] = await Promise.all([supabase.rpc("affiliate_summary"), supabase.rpc("affiliate_my_commissions", { how_many: 5 })]);
    summary = (s as Summary[] | null)?.[0] ?? null;
    recent = (c as Commission[] | null) ?? [];
  }
  const saved = new URL(request.url).searchParams.get("saved");
  return data({ program, me, summary, recent, saved }, { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } });
}

const birr = (m: number) => formatMoney({ amountMinor: Number(m), currency: "ETB" });

function CopyLink({ url }: { url: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <code className="min-w-0 flex-1 truncate rounded-lg bg-slate-100 px-3 py-2 text-sm">{url}</code>
      <button type="button" onClick={() => { void navigator.clipboard?.writeText(url).then(() => setDone(true)); }}
        className="rounded-full bg-brand-700 px-4 py-2 text-sm font-semibold text-white">{done ? "Copied ✓" : "Copy"}</button>
    </div>
  );
}

export default function AffiliateHome({ loaderData, matches }: Route.ComponentProps) {
  const { program, me, summary, recent, saved } = loaderData;
  const site = siteUrlFrom(matches);

  if (!program.ready) return <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">Run migration 0045 first (Supabase → SQL Editor).</p>;

  if (!me) {
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <DashHeader title="🎥 Earn as an affiliate marketer" subtitle="Make videos about products and services on Marzeneb and earn a commission from every sale." />
        {!program.live && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">The affiliate program is not open right now. Please come back later.</p>}
        <ol className="grid gap-3 sm:grid-cols-2">
          {[
            ["1. Apply", "Tell us your social media accounts and how to pay you. An admin approves you."],
            ["2. Pick products", "Sellers open products for affiliates and set the commission (a percent or a fixed amount)."],
            ["3. Make a video", "Post it on TikTok, YouTube, Facebook or Snapchat, then submit the link to the store. The store owner approves it."],
            ["4. Earn", `Buyers who watch your video or open your link and buy within ${program.attributionDays} days earn you the commission, paid after the order is completed.`],
          ].map(([h, p]) => (
            <li key={h} className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
              <p className="font-bold text-ink">{h}</p>
              <p className="mt-1 text-sm text-slate-600">{p}</p>
            </li>
          ))}
        </ol>
        {program.live && <a href="/affiliate/profile" className="inline-block rounded-full bg-brand-700 px-6 py-2.5 font-semibold text-white">Apply now</a>}
      </div>
    );
  }

  if (me.status !== "approved") {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <DashHeader title="🎥 Affiliate" />
        {saved === "applied" && <p role="status" className="rounded-xl bg-green-50 p-3 text-sm text-green-800">✅ Application sent.</p>}
        <div className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
          {me.status === "pending" && <p className="text-slate-700">⏳ Your application (<b>@{me.handle}</b>) is waiting for an admin. We will notify you.</p>}
          {me.status === "rejected" && <p className="text-slate-700">Your application was not approved{me.status_reason ? `: ${me.status_reason}` : "."}</p>}
          {me.status === "suspended" && <p className="text-slate-700">⏸️ Your affiliate account is paused{me.status_reason ? `: ${me.status_reason}` : "."} Contact support if you think this is a mistake.</p>}
          <a href="/affiliate/profile" className="mt-4 inline-block font-semibold text-brand-700 underline">{me.status === "rejected" ? "Update and apply again" : "Edit my details"}</a>
          {me.status === "suspended" && <a href="/affiliate/earnings" className="ms-4 mt-4 inline-block font-semibold text-brand-700 underline">My earnings</a>}
        </div>
      </div>
    );
  }

  const pageUrl = `${site}/a/${me.handle}`;
  return (
    <div className="space-y-6">
      <DashHeader title={`🎥 Hi, ${me.display_name}`} subtitle={`Your creator page: /a/${me.handle}`}
        actions={<a href="/affiliate/videos" className="rounded-full bg-brand-700 px-5 py-2 text-sm font-semibold text-white">+ Submit a video</a>} />
      {saved === "1" && <p role="status" className="rounded-xl bg-green-50 p-3 text-sm text-green-800">✅ Saved.</p>}
      {!program.live && (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          The affiliate program is paused by Marzeneb right now: your videos are hidden and new sales don't earn commission. Money you already earned is still paid.
        </p>
      )}
      <MetricCards items={[
        { label: "Ready to be paid", value: birr(summary?.payable_minor ?? 0), icon: "💸", tone: "green", href: "/affiliate/earnings" },
        { label: "Waiting (orders not completed)", value: birr(summary?.waiting_minor ?? 0), icon: "⏳", tone: "gold", href: "/affiliate/earnings" },
        { label: "Paid to you", value: birr(summary?.paid_minor ?? 0), icon: "✅", tone: "brand" },
        { label: "Sales · page visits", value: `${Number(summary?.sales ?? 0)} · ${Number(summary?.visits ?? 0)}`, icon: "🛍️", tone: "blue" },
      ]} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="🔗 Your link — share it everywhere">
          <div className="mt-3 space-y-3 text-sm text-slate-600">
            <CopyLink url={pageUrl} />
            <p>Anyone who opens your link or watches your approved video on Marzeneb and buys a tagged product within <b>{program.attributionDays} days</b> earns you the commission.</p>
            <p>Tip: add <code className="rounded bg-slate-100 px-1">?aff={me.handle}</code> to any product link on Marzeneb.</p>
          </div>
        </Panel>
        <Panel title="🎬 Your videos" action={{ href: "/affiliate/videos", label: "Manage" }}>
          <p className="mt-3 text-sm text-slate-600">
            <b>{Number(summary?.videos_live ?? 0)}</b> live · <b>{Number(summary?.videos_pending ?? 0)}</b> waiting for the store owner
          </p>
          <a href={`/a/${me.handle}`} className="mt-3 inline-block text-sm font-semibold text-brand-700 underline">See my public page</a>
        </Panel>
      </div>
      <Panel title="Latest sales" action={{ href: "/affiliate/earnings", label: "All earnings" }}>
        {recent.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">No sales yet. Share your videos to start earning.</p>
        ) : (
          <ul className="mt-2 divide-y divide-slate-100">
            {recent.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span className="min-w-0 truncate"><b>{c.title}</b> · {c.store_name}</span>
                <span className="text-slate-500">{STATE_LABEL[c.state] ?? c.state}</span>
                <span className="font-bold text-ink">{birr(c.amount_minor)}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
