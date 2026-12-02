import { useState } from "react";
import { data, redirect } from "react-router";
import type { Route } from "./+types/account.referrals";
import { SiteHeader } from "../components/SiteHeader";
import { getHeaderUser } from "../modules/auth/session.server";
import { listMyVouchers } from "../modules/referrals/referrals.server";
import { formatMoney } from "../lib/money";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Invite friends — Marzeneb" }, { name: "robots", content: "noindex" }];
}

type Referral = { id: string; referred_name: string; status: "signed_up" | "rewarded" | "not_rewarded"; created_at: string; rewarded_at: string | null };

export async function loader({ request }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/account/referrals", { headers });

  const [{ data: profile }, { data: referrals }, vouchers] = await Promise.all([
    supabase.from("profiles").select("referral_code").eq("id", user.id).single(),
    supabase
      .from("referrals")
      .select("id, referred_name, status, created_at, rewarded_at")
      .eq("referrer_id", user.id)
      .order("created_at", { ascending: false })
      .limit(200),
    listMyVouchers(supabase),
  ]);

  const origin = new URL(request.url).origin;
  return data(
    {
      headerUser,
      link: profile?.referral_code ? `${origin}/r/${profile.referral_code}` : null,
      referrals: (referrals as Referral[] | null) ?? [],
      vouchers,
      now: Date.now(),
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

const STATUS = {
  signed_up: { label: "Joined — waiting for first order", className: "bg-gold-100 text-gold-900" },
  rewarded: { label: "🎁 Reward earned", className: "bg-brand-100 text-brand-800" },
  not_rewarded: { label: "Joined (reward limit reached)", className: "bg-slate-100 text-slate-600" },
} as const;

export default function Referrals({ loaderData }: Route.ComponentProps) {
  const { headerUser, link, referrals, vouchers, now } = loaderData;
  const [copied, setCopied] = useState(false);
  const money = (minor: number) => formatMoney({ amountMinor: minor, currency: "ETB" });
  const earned = referrals.filter((r) => r.status === "rewarded").length;
  const shareText = "Join me on Marzeneb — buy and sell in Ethiopia. Sign up with my link and we both get a 100-birr reward:";

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  }

  function voucherState(v: (typeof vouchers)[number]) {
    if (v.status === "used") return { label: "Used", className: "bg-slate-100 text-slate-600" };
    if (v.status === "cancelled") return { label: "Cancelled by Marzeneb", className: "bg-red-100 text-red-800" };
    if (v.status === "reserved") return { label: "In an unpaid order", className: "bg-gold-100 text-gold-900" };
    if (new Date(v.expires_at).getTime() <= now) return { label: "Expired", className: "bg-slate-100 text-slate-600" };
    return { label: "Ready to use", className: "bg-brand-100 text-brand-800" };
  }

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        <a href="/account" className="text-sm font-semibold text-brand-700">← My account</a>

        <section className="mt-4 rounded-2xl bg-brand-700 p-6 text-white sm:p-8">
          <p className="text-4xl" aria-hidden="true">🎁</p>
          <h1 className="mt-2 text-3xl font-bold">Invite friends, get 100 birr</h1>
          <p className="mt-2 text-brand-100">
            Share your link. When a friend signs up and pays for their first order of <strong className="text-white">300 birr or more</strong>,
            you <em>both</em> get a <strong className="text-gold-300">100-birr reward</strong> for orders of 500 birr or more.
          </p>

          {link && (
            <>
              <label htmlFor="ref-link" className="mt-6 block text-sm font-semibold text-brand-100">Your invite link</label>
              <div className="mt-1 flex flex-wrap gap-2">
                <input id="ref-link" readOnly value={link} onFocus={(e) => e.currentTarget.select()}
                  className="min-w-0 flex-1 rounded-full border-0 bg-white px-4 py-2.5 font-mono text-sm text-ink" />
                <button type="button" onClick={copy} className="rounded-full bg-gold-400 px-5 py-2.5 text-sm font-semibold text-ink hover:bg-gold-300">
                  {copied ? "✓ Copied" : "Copy link"}
                </button>
              </div>
              <div className="mt-3 flex flex-wrap gap-2 text-sm">
                <a href={`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(shareText)}`} target="_blank" rel="noopener noreferrer"
                  className="rounded-full bg-white/10 px-4 py-2 font-semibold hover:bg-white/20">Share on Telegram</a>
                <a href={`https://wa.me/?text=${encodeURIComponent(`${shareText} ${link}`)}`} target="_blank" rel="noopener noreferrer"
                  className="rounded-full bg-white/10 px-4 py-2 font-semibold hover:bg-white/20">Share on WhatsApp</a>
              </div>
            </>
          )}
        </section>

        <div className="mt-6 grid grid-cols-2 gap-4">
          <div className="rounded-2xl bg-white p-5 ring-1 ring-brand-100">
            <p className="text-3xl font-bold text-ink">{referrals.length}</p>
            <p className="text-sm text-slate-600">friends joined</p>
          </div>
          <div className="rounded-2xl bg-white p-5 ring-1 ring-brand-100">
            <p className="text-3xl font-bold text-brand-700">{earned}</p>
            <p className="text-sm text-slate-600">rewards earned (max 20)</p>
          </div>
        </div>

        <h2 className="mt-10 text-xl font-bold text-ink">My rewards</h2>
        {vouchers.length === 0 ? (
          <p className="mt-3 rounded-2xl border border-dashed border-brand-200 bg-white p-6 text-center text-sm text-slate-600">No rewards yet.</p>
        ) : (
          <ul className="mt-3 space-y-3">
            {vouchers.map((v) => {
              const st = voucherState(v);
              return (
                <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white p-4 ring-1 ring-brand-100">
                  <div>
                    <p className="font-bold text-ink">{money(v.amount_minor)} off</p>
                    <p className="text-xs text-slate-600">
                      {v.reason === "referral_welcome" ? "Welcome reward" : "Thanks for inviting a friend"} · orders from {money(v.min_order_minor)} · valid until {formatDateTime(v.expires_at)}
                    </p>
                  </div>
                  <span className={`rounded-full px-3 py-1 text-xs font-semibold ${st.className}`}>{st.label}</span>
                </li>
              );
            })}
          </ul>
        )}
        {vouchers.length > 0 && <p className="mt-2 text-xs text-slate-500">Choose a reward at checkout — it's applied to your whole order.</p>}

        <h2 className="mt-10 text-xl font-bold text-ink">Friends who joined</h2>
        {referrals.length === 0 ? (
          <p className="mt-3 rounded-2xl border border-dashed border-brand-200 bg-white p-6 text-center text-sm text-slate-600">Nobody yet — share your link!</p>
        ) : (
          <ul className="mt-3 divide-y divide-brand-50 overflow-hidden rounded-2xl bg-white ring-1 ring-brand-100">
            {referrals.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <span>
                  <span className="font-semibold text-ink">{r.referred_name}</span>
                  <span className="block text-xs text-slate-500">joined {formatDateTime(r.created_at)}</span>
                </span>
                <span className={`rounded-full px-3 py-1 text-xs font-semibold ${STATUS[r.status].className}`}>{STATUS[r.status].label}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-6 text-xs text-slate-500">
          Rewards are for real friends. Creating fake accounts to earn rewards is not allowed, and such rewards can be cancelled.
        </p>
      </main>
    </div>
  );
}
