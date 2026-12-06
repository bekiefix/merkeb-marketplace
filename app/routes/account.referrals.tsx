import { useState } from "react";
import { data, Form, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/account.referrals";
import { SiteHeader } from "../components/SiteHeader";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { listMyVouchers } from "../modules/referrals/referrals.server";
import { readAccountForm } from "../modules/payments/settings.server";
import { methodName, PAYMENT_METHODS } from "../modules/payments/settings";
import { formatMoney } from "../lib/money";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Invite friends — Marzeneb" }, { name: "robots", content: "noindex" }];
}

type Referral = { id: string; referred_name: string; status: "signed_up" | "qualified" | "rewarded" | "not_rewarded"; created_at: string; rewarded_at: string | null };
type Program = { enabled: boolean; points_per_invite: number; welcome_points: number; point_value_minor: number; friend_min_order_minor: number; min_withdraw_points: number };
type Summary = { balance: number; can_earn: boolean; joined: number; waiting: number; rewarded: number };
type Milestone = { id: string; invites: number; reward_kind: "points" | "gift"; reward_points: number; gift: string | null; active: boolean };
type Withdrawal = { id: string; points: number; amount_minor: number; method: string; provider_name: string | null; account_number: string; status: string; admin_reference: string | null; admin_note: string | null; created_at: string };
type PointRow = { points: number; kind: string; note: string | null; created_at: string };
type Competition = { id: string; title: string; starts_at: string; ends_at: string; prizes: string[] };
type BoardRow = { place: number; display_name: string; invites: number; is_me: boolean };

export async function loader({ request }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/account/referrals", { headers });

  const nowIso = new Date().toISOString();
  const [{ data: profile }, { data: referrals }, vouchers, { data: program }, { data: summary }, { data: milestones }, { data: withdrawals }, { data: points }, { data: comps }] = await Promise.all([
    supabase.from("profiles").select("referral_code").eq("id", user.id).single(),
    supabase.from("referrals").select("id, referred_name, status, created_at, rewarded_at").eq("referrer_id", user.id).order("created_at", { ascending: false }).limit(200),
    listMyVouchers(supabase),
    supabase.from("referral_program").select("enabled, points_per_invite, welcome_points, point_value_minor, friend_min_order_minor, min_withdraw_points").single(),
    supabase.rpc("my_referral_summary"),
    supabase.from("referral_milestones").select("id, invites, reward_kind, reward_points, gift, active").eq("active", true).order("invites"),
    supabase.from("referral_withdrawals").select("id, points, amount_minor, method, provider_name, account_number, status, admin_reference, admin_note, created_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(20),
    supabase.from("referral_points").select("points, kind, note, created_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(30),
    supabase.from("referral_competitions").select("id, title, starts_at, ends_at, prizes").eq("status", "active").lte("starts_at", nowIso).gt("ends_at", nowIso).order("ends_at").limit(1),
  ]);
  const competition = ((comps as Competition[] | null) ?? [])[0] ?? null;
  const { data: board } = await supabase.rpc("referral_leaderboard", { target_competition: competition?.id ?? null, max_rows: 10 });

  const origin = new URL(request.url).origin;
  return data(
    {
      headerUser,
      link: profile?.referral_code ? `${origin}/r/${profile.referral_code}` : null,
      referrals: (referrals as Referral[] | null) ?? [],
      vouchers,
      program: program as Program | null,
      summary: (summary as Summary | null) ?? { balance: 0, can_earn: false, joined: 0, waiting: 0, rewarded: 0 },
      milestones: (milestones as Milestone[] | null) ?? [],
      withdrawals: ((withdrawals as Withdrawal[] | null) ?? []).map((w) => ({ ...w, amount_minor: Number(w.amount_minor) })),
      points: (points as PointRow[] | null) ?? [],
      competition,
      board: ((board as BoardRow[] | null) ?? []).map((b) => ({ ...b, place: Number(b.place), invites: Number(b.invites) })),
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  const form = await request.formData();
  if (form.get("intent") !== "withdraw") return data({ ok: false, message: "Unknown action." }, { status: 400, headers });
  const pointsText = String(form.get("points") ?? "").trim();
  const points = /^\d{1,9}$/.test(pointsText) ? Number(pointsText) : 0;
  const { errors, values } = readAccountForm(form);
  if (!points) return data({ ok: false, message: "Enter how many points to withdraw." }, { status: 400, headers });
  if (Object.keys(errors).length) return data({ ok: false, message: Object.values(errors)[0] ?? "Check the account details." }, { status: 400, headers });
  const { error } = await supabase.rpc("request_points_withdrawal", {
    points, method: values.method, account_name: values.accountName, account_number: values.accountNumber,
    provider_name: values.method === "other" ? values.providerName : null,
  });
  if (error) {
    const m = error.message;
    const message = m.includes("BELOW_MINIMUM") ? "That's below the minimum withdrawal."
      : m.includes("NOT_ENOUGH_POINTS") ? "You don't have that many points."
      : m.includes("WITHDRAWAL_PENDING") ? "You already have a withdrawal waiting. Wait until Marzeneb pays it."
      : m.includes("ACCOUNT_SUSPENDED") ? "Your account is suspended." : "Check the account details and try again.";
    return data({ ok: false, message }, { status: 400, headers });
  }
  return data({ ok: true, message: "✅ Withdrawal requested. Marzeneb will send the money and notify you." }, { headers });
}

const STATUS = {
  signed_up: { label: "Joined — waiting for a completed order", className: "bg-gold-100 text-gold-900" },
  qualified: { label: "Counted — points after your first completed purchase", className: "bg-gold-100 text-gold-900" },
  rewarded: { label: "✅ Points earned", className: "bg-brand-100 text-brand-800" },
  not_rewarded: { label: "Joined (old programme)", className: "bg-slate-100 text-slate-600" },
} as const;

const KIND_LABEL: Record<string, string> = {
  invite: "Friend invited", welcome: "Welcome bonus", milestone: "Milestone bonus", withdrawal: "Withdrawal",
  withdrawal_returned: "Withdrawal returned", adjustment: "Correction by Marzeneb", competition: "Competition prize",
};

export default function Referrals({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, link, referrals, vouchers, program, summary, milestones, withdrawals, points, competition, board } = loaderData;
  const busy = useNavigation().state === "submitting";
  const [copied, setCopied] = useState(false);
  const [method, setMethod] = useState("telebirr");
  const money = (minor: number) => formatMoney({ amountMinor: minor, currency: "ETB" });
  const pointValue = program?.point_value_minor ?? 100;
  const nextMilestone = milestones.find((m) => m.invites > summary.rewarded);
  const shareText = "Join me on Marzeneb — buy and sell in Ethiopia:";
  const input = "mt-1 w-full rounded-xl border border-brand-200 bg-white px-3 py-2";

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

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        <a href="/account" className="text-sm font-semibold text-brand-700">← My account</a>
        {actionData?.message && (
          <p role={actionData.ok ? "status" : "alert"} className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{actionData.message}</p>
        )}

        <section className="mt-4 rounded-2xl bg-brand-700 p-6 text-white sm:p-8">
          <p className="text-4xl" aria-hidden="true">🎁</p>
          <h1 className="mt-2 text-3xl font-bold">Invite friends, earn birr</h1>
          {program && !program.enabled ? (
            <p className="mt-2 text-brand-100">The invite programme is paused right now. Points you already have stay yours.</p>
          ) : program && (
            <p className="mt-2 text-brand-100">
              For every friend whose first order of <strong className="text-white">{money(program.friend_min_order_minor)}</strong> or more is completed,
              you get <strong className="text-gold-300">{program.points_per_invite} points</strong> = {money(program.points_per_invite * pointValue)}.
              Withdraw to telebirr or your bank from {program.min_withdraw_points} points.
            </p>
          )}

          {!summary.can_earn ? (
            <p className="mt-6 rounded-xl bg-white/10 p-4 text-sm">
              🔒 <strong>Complete your first purchase on Marzeneb to unlock your invite link.</strong> Buy anything from any seller;
              once the order is completed you can start inviting and earning.
            </p>
          ) : link && (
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
                <a href={`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(shareText)}`} target="_blank" rel="noopener noreferrer" className="rounded-full bg-white/10 px-4 py-2 font-semibold hover:bg-white/20">Share on Telegram</a>
                <a href={`https://wa.me/?text=${encodeURIComponent(`${shareText} ${link}`)}`} target="_blank" rel="noopener noreferrer" className="rounded-full bg-white/10 px-4 py-2 font-semibold hover:bg-white/20">Share on WhatsApp</a>
              </div>
            </>
          )}
        </section>

        <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div className="rounded-2xl bg-white p-5 ring-1 ring-brand-100"><p className="text-3xl font-bold text-brand-700">{summary.balance}</p><p className="text-sm text-slate-600">points = {money(summary.balance * pointValue)}</p></div>
          <div className="rounded-2xl bg-white p-5 ring-1 ring-brand-100"><p className="text-3xl font-bold text-ink">{summary.rewarded}</p><p className="text-sm text-slate-600">friends counted</p></div>
          <div className="rounded-2xl bg-white p-5 ring-1 ring-brand-100"><p className="text-3xl font-bold text-ink">{summary.waiting}</p><p className="text-sm text-slate-600">waiting for your first purchase</p></div>
          <div className="rounded-2xl bg-white p-5 ring-1 ring-brand-100"><p className="text-3xl font-bold text-ink">{summary.joined}</p><p className="text-sm text-slate-600">friends joined</p></div>
        </div>

        {milestones.length > 0 && (
          <section className="mt-8">
            <h2 className="text-xl font-bold text-ink">🏆 Milestones</h2>
            {nextMilestone && (
              <div className="mt-2">
                <p className="text-sm text-slate-600">{nextMilestone.invites - summary.rewarded} more friends to the next reward</p>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-brand-50" role="progressbar" aria-label="Progress to the next milestone" aria-valuenow={summary.rewarded} aria-valuemin={0} aria-valuemax={nextMilestone.invites}>
                  <div className="h-full bg-gold-400" style={{ width: `${Math.min(100, (summary.rewarded / nextMilestone.invites) * 100)}%` }} />
                </div>
              </div>
            )}
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {milestones.map((m) => (
                <li key={m.id} className={`rounded-2xl p-4 ring-1 ${summary.rewarded >= m.invites ? "bg-brand-50 ring-brand-200" : "bg-white ring-brand-100"}`}>
                  <p className="font-bold text-ink">{summary.rewarded >= m.invites ? "✅" : "🎯"} {m.invites.toLocaleString("en")} friends</p>
                  <p className="text-sm text-slate-600">{m.reward_kind === "points" ? `${m.reward_points.toLocaleString("en")} bonus points (${money(m.reward_points * pointValue)})` : `🎁 ${m.gift}`}</p>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="mt-8">
          <h2 className="text-xl font-bold text-ink">🏁 {competition ? competition.title : "Top inviters (all time)"}</h2>
          {competition && (
            <p className="mt-1 text-sm text-slate-600">
              Until {formatDateTime(competition.ends_at)} · Prizes: {competition.prizes.map((p, i) => `${i + 1}. ${p}`).join(" · ") || "announced by Marzeneb"}
            </p>
          )}
          {board.length === 0 ? (
            <p className="mt-3 rounded-2xl border border-dashed border-brand-200 bg-white p-6 text-center text-sm text-slate-600">No one yet — be the first!</p>
          ) : (
            <ol className="mt-3 divide-y divide-brand-50 overflow-hidden rounded-2xl bg-white ring-1 ring-brand-100">
              {board.map((b) => (
                <li key={b.place} className={`flex items-center gap-3 px-4 py-2.5 ${b.is_me ? "bg-gold-50 font-semibold" : ""}`}>
                  <span className="w-8 text-center">{b.place === 1 ? "🥇" : b.place === 2 ? "🥈" : b.place === 3 ? "🥉" : b.place}</span>
                  <span className="flex-1">{b.display_name}{b.is_me ? " (you)" : ""}</span>
                  <span className="text-slate-600">{b.invites} friends</span>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="mt-8 rounded-2xl border border-gold-300 bg-gold-50 p-5">
          <h2 className="text-xl font-bold text-ink">💸 Withdraw to telebirr or bank</h2>
          <p className="mt-1 text-sm text-slate-700">Minimum {program?.min_withdraw_points ?? 0} points. Marzeneb checks the request and sends the money, usually within 3 working days.</p>
          {summary.balance >= (program?.min_withdraw_points ?? Infinity) ? (
            <Form method="post" className="mt-4 grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="points" className="block text-xs font-medium text-ink">Points</label>
                <input id="points" name="points" inputMode="numeric" defaultValue={summary.balance} className={input} />
              </div>
              <div>
                <label htmlFor="method" className="block text-xs font-medium text-ink">Send to</label>
                <select id="method" name="method" value={method} onChange={(e) => setMethod(e.currentTarget.value)} className={input}>
                  {PAYMENT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
              </div>
              {method === "other" && (
                <div>
                  <label htmlFor="providerName" className="block text-xs font-medium text-ink">Bank or wallet name</label>
                  <input id="providerName" name="providerName" maxLength={60} className={input} />
                </div>
              )}
              <div>
                <label htmlFor="accountNumber" className="block text-xs font-medium text-ink">Phone or account number</label>
                <input id="accountNumber" name="accountNumber" dir="ltr" inputMode="numeric" maxLength={40} className={input} />
              </div>
              <div>
                <label htmlFor="accountName" className="block text-xs font-medium text-ink">Name on the account</label>
                <input id="accountName" name="accountName" maxLength={80} className={input} />
              </div>
              <div className="sm:col-span-2">
                <button name="intent" value="withdraw" disabled={busy} className="rounded-full bg-brand-700 px-6 py-2.5 font-semibold text-white hover:bg-brand-600 disabled:opacity-60">Request withdrawal</button>
              </div>
            </Form>
          ) : (
            <p className="mt-3 text-sm text-slate-600">You need {Math.max(0, (program?.min_withdraw_points ?? 0) - summary.balance)} more points to withdraw.</p>
          )}
          {withdrawals.length > 0 && (
            <ul className="mt-4 divide-y divide-gold-200 text-sm">
              {withdrawals.map((w) => (
                <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>{money(w.amount_minor)} ({w.points} points) → {methodName(w.method, w.provider_name)} <span dir="ltr">{w.account_number}</span> · {formatDateTime(w.created_at)}</span>
                  <span className={`rounded-full px-3 py-1 text-xs font-semibold ${w.status === "paid" ? "bg-brand-100 text-brand-800" : w.status === "rejected" ? "bg-red-100 text-red-800" : "bg-white text-gold-900"}`}>
                    {w.status === "paid" ? `Paid · ref. ${w.admin_reference}` : w.status === "rejected" ? `Not paid: ${w.admin_note}` : "Waiting"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {points.length > 0 && (
          <section className="mt-8">
            <h2 className="text-xl font-bold text-ink">Points history</h2>
            <ul className="mt-3 divide-y divide-brand-50 overflow-hidden rounded-2xl bg-white text-sm ring-1 ring-brand-100">
              {points.map((p, i) => (
                <li key={i} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <span>{KIND_LABEL[p.kind] ?? p.kind}{p.note ? <span className="text-slate-500"> · {p.note}</span> : null}<span className="block text-xs text-slate-500">{formatDateTime(p.created_at)}</span></span>
                  <span className={`font-bold ${p.points > 0 ? "text-brand-700" : "text-slate-600"}`}>{p.points > 0 ? "+" : ""}{p.points}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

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

        {vouchers.some((v) => v.status === "available") && (
          <p className="mt-8 text-xs text-slate-500">You still have reward vouchers from the old programme — choose them at checkout while they're valid.</p>
        )}
        <p className="mt-6 text-xs text-slate-500">
          Rules: one level only (you earn from friends you invite, not from their friends). Fake accounts, buying from yourself, and cancelled
          or refunded orders don't count; Marzeneb may remove points earned that way.
        </p>
      </main>
    </div>
  );
}
