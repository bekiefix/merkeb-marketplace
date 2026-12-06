import { useState } from "react";
import { data, Form } from "react-router";
import type { Route } from "./+types/admin.referrals";
import { SiteHeader } from "../components/SiteHeader";
import { AdminShell, ReasonAction } from "../components/AdminShell";
import { getHeaderUser } from "../modules/auth/session.server";
import { adminErrorText, requireStaff } from "../modules/admin/admin.server";
import { methodName, parseBirr } from "../modules/payments/settings";
import { formatDateTime } from "../lib/format";
import { formatMoney } from "../lib/money";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Invite programme — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

type Program = { enabled: boolean; points_per_invite: number; welcome_points: number; point_value_minor: number; friend_min_order_minor: number; min_withdraw_points: number };
type Milestone = { id: string; invites: number; reward_kind: "points" | "gift"; reward_points: number; gift: string | null; active: boolean };
type Competition = { id: string; title: string; starts_at: string; ends_at: string; prizes: string[]; status: string };
type BoardRow = { place: number; display_name: string; invites: number };
type Overview = {
  withdrawals: { id: string; user_id: string; display_name: string | null; points: number; amount_minor: number; method: string; provider_name: string | null; account_name: string; account_number: string; created_at: string; balance_after: number; invites: number }[];
  recent_withdrawals: { id: string; display_name: string | null; amount_minor: number; status: string; admin_reference: string | null; admin_note: string | null; decided_at: string }[];
  gifts: { id: string; display_name: string | null; phone: string | null; invites: number; gift: string; created_at: string }[];
  totals: { points_outstanding: number; paid_minor: number; invites_counted: number; invites_waiting: number };
};
type Referral = { referral_id: string; created_at: string; status: string; inviter_name: string | null; inviter_email: string; inviter_total_invites: number; friend_name: string | null; friend_email: string };
const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const [{ data: program }, { data: overview }, { data: milestones }, { data: comps }, { data: referrals }] = await Promise.all([
    supabase.from("referral_program").select("enabled, points_per_invite, welcome_points, point_value_minor, friend_min_order_minor, min_withdraw_points").single(),
    supabase.rpc("admin_referral_overview"),
    supabase.from("referral_milestones").select("id, invites, reward_kind, reward_points, gift, active").order("invites"),
    supabase.from("referral_competitions").select("id, title, starts_at, ends_at, prizes, status").order("starts_at", { ascending: false }).limit(10),
    supabase.rpc("admin_list_referrals", { max_rows: 100 }),
  ]);
  const competitions = (comps as Competition[] | null) ?? [];
  const boards = Object.fromEntries(
    await Promise.all(competitions.slice(0, 3).map(async (c) => {
      const { data: b } = await supabase.rpc("referral_leaderboard", { target_competition: c.id, max_rows: 10 });
      return [c.id, ((b as BoardRow[] | null) ?? []).map((r) => ({ ...r, place: Number(r.place), invites: Number(r.invites) }))] as const;
    })),
  );
  return data(
    {
      headerUser, roles, program: program as Program, overview: overview as Overview,
      milestones: (milestones as Milestone[] | null) ?? [], competitions, boards,
      referrals: (referrals as Referral[] | null) ?? [],
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

const int = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").trim();
  return /^-?\d{1,9}$/.test(s) ? Number(s) : null;
};

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireStaff(request, ["admin"]);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const id = String(form.get("id") ?? "");
  const reason = String(form.get("reason") ?? "").trim().slice(0, 1000);
  const fail = (message: string) => data({ ok: false, message }, { status: 400, headers });
  const done = (message: string) => data({ ok: true, message }, { headers });
  const err = (m: string) =>
    m.includes("INVALID_SETTING") ? "One of the values isn't allowed." : m.includes("MILESTONE_EXISTS") ? "There is already a milestone for that number."
    : m.includes("ALREADY_DECIDED") ? "Already handled — refresh the page." : m.includes("NOT_ENOUGH_POINTS") ? "The member doesn't have that many points."
    : adminErrorText(m);

  switch (intent) {
    case "program": {
      const perInvite = int(form.get("perInvite")), welcome = int(form.get("welcome")), minWithdraw = int(form.get("minWithdraw"));
      const pointValue = parseBirr(String(form.get("pointValue") ?? ""), 100000);
      const friendMin = parseBirr(String(form.get("friendMin") ?? ""), 100000000);
      if (perInvite === null || welcome === null || minWithdraw === null || !pointValue || friendMin === null) return fail("Check the numbers.");
      const { error } = await supabase.rpc("admin_update_referral_program", {
        is_enabled: form.get("enabled") === "on", per_invite: perInvite, welcome, point_value: pointValue, friend_min: friendMin, min_withdraw: minWithdraw, reason,
      });
      return error ? fail(err(error.message)) : done("Programme saved.");
    }
    case "paid":
    case "rejected": {
      if (!UUID.test(id)) return fail("Unknown withdrawal.");
      const { error } = await supabase.rpc("admin_decide_withdrawal", { target_withdrawal: id, decision: intent, note: reason });
      return error ? fail(err(error.message)) : done(intent === "paid" ? "Marked as paid. The member was notified." : "Rejected — points returned to the member.");
    }
    case "gift": {
      if (!UUID.test(id)) return fail("Unknown award.");
      const { error } = await supabase.rpc("admin_mark_gift_given", { target_award: id, note: reason });
      return error ? fail(err(error.message)) : done("Gift marked as given.");
    }
    case "milestone": {
      const invites = int(form.get("invites")), points = int(form.get("rewardPoints")) ?? 0;
      const kind = String(form.get("rewardKind") ?? "");
      if (!invites || invites < 1 || !["points", "gift"].includes(kind)) return fail("Check the milestone.");
      const { error } = await supabase.rpc("admin_save_milestone", {
        target: UUID.test(id) ? id : null, invites, reward_kind: kind, reward_points: kind === "points" ? points : 0,
        gift: kind === "gift" ? String(form.get("gift") ?? "").trim().slice(0, 200) : null, is_active: form.get("active") === "on",
      });
      return error ? fail(err(error.message)) : done("Milestone saved.");
    }
    case "competition": {
      const title = String(form.get("title") ?? "").trim();
      const starts = String(form.get("startsAt") ?? ""), ends = String(form.get("endsAt") ?? "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(starts) || !/^\d{4}-\d{2}-\d{2}$/.test(ends)) return fail("Choose the start and end dates.");
      const prizes = [form.get("prize1"), form.get("prize2"), form.get("prize3")].map((p) => String(p ?? "").trim().slice(0, 100)).filter(Boolean);
      const { error } = await supabase.rpc("admin_save_competition", {
        target: UUID.test(id) ? id : null, title,
        starts_at: `${starts}T00:00:00+03:00`, ends_at: `${ends}T23:59:59+03:00`, prizes,
        new_status: UUID.test(id) ? String(form.get("status") ?? "active") : null,
      });
      return error ? fail(err(error.message)) : done("Competition saved.");
    }
    case "adjust": {
      const userId = String(form.get("userId") ?? "").trim();
      const points = int(form.get("points"));
      if (!UUID.test(userId) || !points) return fail("Enter the member's user ID (from the Users page) and a number of points.");
      const { error } = await supabase.rpc("admin_adjust_points", { target_user: userId, points, reason });
      return error ? fail(err(error.message)) : done("Points corrected. The member was notified.");
    }
  }
  return fail("Unknown action.");
}

const STATUS_BADGE: Record<string, string> = {
  signed_up: "bg-slate-100 text-slate-600", qualified: "bg-gold-100 text-gold-900", rewarded: "bg-brand-100 text-brand-800", not_rewarded: "bg-slate-100 text-slate-600",
};

export default function AdminReferrals({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, roles, program, overview, milestones, competitions, boards, referrals } = loaderData;
  const money = (m: number) => formatMoney({ amountMinor: Number(m), currency: "ETB" });
  const [kind, setKind] = useState<"points" | "gift">("points");
  const box = "rounded-2xl border border-brand-100 bg-white p-5";
  const input = "mt-1 w-full rounded-xl border border-brand-200 bg-white px-3 py-2 text-sm";
  const label = "block text-xs font-medium text-ink";
  const heavy = new Set(referrals.filter((r) => r.inviter_total_invites >= 20).map((r) => r.inviter_email));

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <AdminShell roles={roles} active="/admin/referrals" title="Invite programme">
        {actionData?.message && (
          <p role={actionData.ok ? "status" : "alert"} className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{actionData.message}</p>
        )}

        <div className="mt-4 grid gap-4 sm:grid-cols-4">
          <div className={box}><p className="text-2xl font-bold text-ink">{overview.totals.invites_counted}</p><p className="text-sm text-slate-600">invites counted</p></div>
          <div className={box}><p className="text-2xl font-bold text-ink">{overview.totals.invites_waiting}</p><p className="text-sm text-slate-600">waiting for the inviter's first purchase</p></div>
          <div className={box}><p className="text-2xl font-bold text-ink">{Number(overview.totals.points_outstanding).toLocaleString("en")}</p><p className="text-sm text-slate-600">points members hold = {money(Number(overview.totals.points_outstanding) * program.point_value_minor)}</p></div>
          <div className={box}><p className="text-2xl font-bold text-ink">{money(overview.totals.paid_minor)}</p><p className="text-sm text-slate-600">paid out in total</p></div>
        </div>

        {/* Withdrawals */}
        <section className="mt-8">
          <h2 className="text-lg font-bold text-ink">💸 Withdrawals to pay ({overview.withdrawals.length})</h2>
          <p className="text-sm text-slate-600">Send the money from Marzeneb's account, then click <strong>Paid</strong> and type the transfer reference. Check for fake accounts first (many invites, same names).</p>
          <div className="mt-2 space-y-2">
            {overview.withdrawals.length === 0 && <p className="rounded-2xl border border-dashed border-brand-200 bg-white p-4 text-center text-sm text-slate-500">Nothing to pay.</p>}
            {overview.withdrawals.map((w) => (
              <div key={w.id} className={`${box} flex flex-wrap items-center gap-3 text-sm`}>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-ink">{money(w.amount_minor)} → {methodName(w.method, w.provider_name)} <span className="font-mono" dir="ltr">{w.account_number}</span> ({w.account_name})</p>
                  <p className="text-xs text-slate-500">{w.display_name ?? "Member"} · {w.points} points · {w.invites} invites counted · requested {formatDateTime(w.created_at)} · <span className="font-mono">{w.user_id}</span></p>
                </div>
                <ReasonAction intent="paid" id={w.id} label="✅ Paid" placeholder="Transfer reference (e.g. telebirr transaction number)" />
                <ReasonAction intent="rejected" id={w.id} label="Reject" danger placeholder="Why (sent to the member; points come back)" />
              </div>
            ))}
          </div>
          {overview.recent_withdrawals.length > 0 && (
            <details className="mt-2 text-sm"><summary className="cursor-pointer text-slate-600">Recently handled</summary>
              <ul className="mt-2 space-y-1">
                {overview.recent_withdrawals.map((w) => (
                  <li key={w.id} className="text-slate-600">{formatDateTime(w.decided_at)} · {w.display_name ?? "Member"} · {money(w.amount_minor)} · {w.status === "paid" ? `paid (${w.admin_reference})` : `rejected: ${w.admin_note}`}</li>
                ))}
              </ul>
            </details>
          )}
        </section>

        {/* Gifts */}
        {overview.gifts.length > 0 && (
          <section className="mt-8">
            <h2 className="text-lg font-bold text-ink">🎁 Milestone gifts to hand over ({overview.gifts.length})</h2>
            <div className="mt-2 space-y-2">
              {overview.gifts.map((g) => (
                <div key={g.id} className={`${box} flex flex-wrap items-center gap-3 text-sm`}>
                  <span className="flex-1"><strong>{g.gift}</strong> for {g.display_name ?? "Member"} ({g.invites.toLocaleString("en")} invites) · {g.phone ? <span dir="ltr">{g.phone}</span> : "no phone"} · {formatDateTime(g.created_at)}</span>
                  <ReasonAction intent="gift" id={g.id} label="Mark as given" placeholder="How it was given (e.g. picked up at the office)" />
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Programme settings */}
        <section className="mt-8 max-w-3xl">
          <h2 className="text-lg font-bold text-ink">⚙️ Programme settings</h2>
          <Form method="post" className={`${box} mt-2 grid gap-4 sm:grid-cols-3`}>
            <label className="flex items-center gap-2 text-sm font-semibold text-ink sm:col-span-3">
              <input type="checkbox" name="enabled" defaultChecked={program.enabled} className="h-5 w-5" /> Programme is on (new invites earn points)
            </label>
            <div><label htmlFor="perInvite" className={label}>Points per counted invite</label><input id="perInvite" name="perInvite" inputMode="numeric" defaultValue={program.points_per_invite} className={input} /></div>
            <div><label htmlFor="pointValue" className={label}>1 point is worth (birr)</label><input id="pointValue" name="pointValue" inputMode="decimal" defaultValue={program.point_value_minor / 100} className={input} /></div>
            <div><label htmlFor="welcome" className={label}>Welcome points for the friend</label><input id="welcome" name="welcome" inputMode="numeric" defaultValue={program.welcome_points} className={input} /></div>
            <div><label htmlFor="friendMin" className={label}>Friend's minimum completed order (birr)</label><input id="friendMin" name="friendMin" inputMode="decimal" defaultValue={program.friend_min_order_minor / 100} className={input} /></div>
            <div><label htmlFor="minWithdraw" className={label}>Minimum withdrawal (points)</label><input id="minWithdraw" name="minWithdraw" inputMode="numeric" defaultValue={program.min_withdraw_points} className={input} /></div>
            <div className="sm:col-span-3"><label htmlFor="reason" className={label}>Reason for the change</label><input id="reason" name="reason" required minLength={5} className={input} /></div>
            <p className="text-xs text-slate-500 sm:col-span-3">
              Now: one invite = {program.points_per_invite} points = {money(program.points_per_invite * program.point_value_minor)}. Changes apply to invites counted from now on.
            </p>
            <div><button name="intent" value="program" className="rounded-full bg-brand-700 px-5 py-2 text-sm font-semibold text-white hover:bg-brand-600">Save settings</button></div>
          </Form>
        </section>

        {/* Milestones */}
        <section className="mt-8 max-w-3xl">
          <h2 className="text-lg font-bold text-ink">🏆 Milestones</h2>
          <ul className="mt-2 space-y-2">
            {milestones.map((m) => (
              <li key={m.id}>
                <Form method="post" className={`${box} grid items-end gap-3 text-sm sm:grid-cols-6`}>
                  <input type="hidden" name="id" value={m.id} />
                  <div><label className={label}>Invites</label><input name="invites" defaultValue={m.invites} inputMode="numeric" className={input} /></div>
                  <div><label className={label}>Reward</label>
                    <select name="rewardKind" defaultValue={m.reward_kind} className={input}><option value="points">Points (money)</option><option value="gift">Gift</option></select></div>
                  <div><label className={label}>Points</label><input name="rewardPoints" defaultValue={m.reward_points} inputMode="numeric" className={input} /></div>
                  <div className="sm:col-span-2"><label className={label}>Gift (if gift)</label><input name="gift" defaultValue={m.gift ?? ""} maxLength={200} className={input} /></div>
                  <div className="flex items-center gap-2">
                    <label className="flex items-center gap-1 text-xs"><input type="checkbox" name="active" defaultChecked={m.active} /> On</label>
                    <button name="intent" value="milestone" className="rounded-full bg-brand-700 px-3 py-1.5 text-xs font-semibold text-white">Save</button>
                  </div>
                </Form>
              </li>
            ))}
            <li>
              <Form method="post" className="grid items-end gap-3 rounded-2xl border border-gold-300 bg-gold-50 p-5 text-sm sm:grid-cols-6">
                <div><label className={label}>Invites</label><input name="invites" inputMode="numeric" className={input} /></div>
                <div><label className={label}>Reward</label>
                  <select name="rewardKind" value={kind} onChange={(e) => setKind(e.currentTarget.value as "points" | "gift")} className={input}><option value="points">Points (money)</option><option value="gift">Gift</option></select></div>
                <div><label className={label}>Points</label><input name="rewardPoints" inputMode="numeric" disabled={kind !== "points"} className={input} /></div>
                <div className="sm:col-span-2"><label className={label}>Gift</label><input name="gift" maxLength={200} disabled={kind !== "gift"} className={input} /></div>
                <div><input type="hidden" name="active" value="on" /><button name="intent" value="milestone" className="rounded-full bg-brand-700 px-3 py-1.5 text-xs font-semibold text-white">+ Add</button></div>
              </Form>
            </li>
          </ul>
        </section>

        {/* Competitions */}
        <section className="mt-8 max-w-3xl">
          <h2 className="text-lg font-bold text-ink">🏁 Competitions</h2>
          <Form method="post" className="mt-2 grid gap-3 rounded-2xl border border-gold-300 bg-gold-50 p-5 text-sm sm:grid-cols-3">
            <div className="sm:col-span-3"><label className={label}>Title</label><input name="title" required minLength={3} maxLength={100} placeholder="e.g. January top inviters" className={input} /></div>
            <div><label className={label}>Starts</label><input type="date" name="startsAt" required className={input} /></div>
            <div><label className={label}>Ends</label><input type="date" name="endsAt" required className={input} /></div>
            <div />
            <div><label className={label}>1st prize</label><input name="prize1" maxLength={100} placeholder="e.g. 5,000 birr" className={input} /></div>
            <div><label className={label}>2nd prize</label><input name="prize2" maxLength={100} className={input} /></div>
            <div><label className={label}>3rd prize</label><input name="prize3" maxLength={100} className={input} /></div>
            <div><button name="intent" value="competition" className="rounded-full bg-brand-700 px-5 py-2 text-sm font-semibold text-white">Create competition</button></div>
          </Form>
          <ul className="mt-3 space-y-3">
            {competitions.map((c) => (
              <li key={c.id} className={box}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-ink">{c.title} <span className="text-xs font-normal text-slate-500">{formatDateTime(c.starts_at)} – {formatDateTime(c.ends_at)} · {c.status}</span></p>
                  <Form method="post" className="flex items-center gap-2">
                    <input type="hidden" name="id" value={c.id} />
                    <input type="hidden" name="title" value={c.title} />
                    <input type="hidden" name="startsAt" value={c.starts_at.slice(0, 10)} />
                    <input type="hidden" name="endsAt" value={c.ends_at.slice(0, 10)} />
                    {c.prizes.slice(0, 3).map((p, i) => <input key={i} type="hidden" name={`prize${i + 1}`} value={p} />)}
                    <select name="status" defaultValue={c.status} className="rounded-xl border border-brand-200 px-2 py-1 text-xs">
                      <option value="active">Active</option><option value="finished">Finished</option><option value="cancelled">Cancelled</option>
                    </select>
                    <button name="intent" value="competition" className="rounded-full border border-brand-300 px-3 py-1 text-xs font-semibold text-brand-700">Update</button>
                  </Form>
                </div>
                <p className="mt-1 text-xs text-slate-600">Prizes: {c.prizes.map((p, i) => `${i + 1}. ${p}`).join(" · ") || "—"}</p>
                {boards[c.id] && (
                  <ol className="mt-2 text-sm">
                    {boards[c.id].length === 0 && <li className="text-slate-500">No counted invites in this period yet.</li>}
                    {boards[c.id].map((b) => <li key={b.place}>{b.place}. {b.display_name} — {b.invites}</li>)}
                  </ol>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-slate-500">Prizes are paid by you; to give points as a prize use “Correct points” below with the reason “Competition prize”.</p>
        </section>

        {/* Points correction */}
        <section className="mt-8 max-w-3xl">
          <h2 className="text-lg font-bold text-ink">✏️ Correct points</h2>
          <Form method="post" className={`${box} mt-2 grid gap-3 text-sm sm:grid-cols-3`}>
            <div className="sm:col-span-2"><label className={label}>Member's user ID (copy from Users)</label><input name="userId" className={`${input} font-mono`} /></div>
            <div><label className={label}>Points (+ or −)</label><input name="points" inputMode="numeric" placeholder="e.g. -200" className={input} /></div>
            <div className="sm:col-span-3"><label className={label}>Reason (sent to the member)</label><input name="reason" required minLength={5} className={input} /></div>
            <div><button name="intent" value="adjust" className="rounded-full bg-brand-700 px-5 py-2 text-sm font-semibold text-white">Save correction</button></div>
          </Form>
        </section>

        {/* Recent invites */}
        <section className="mt-8">
          <h2 className="text-lg font-bold text-ink">Recent invites</h2>
          <p className="text-sm text-slate-600">⚠️ marks inviters with 20+ invites — check that the friends look real.</p>
          <div className="mt-2 overflow-x-auto rounded-2xl border border-brand-100 bg-white">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-cream text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-2">Inviter</th><th className="px-4 py-2">Friend</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Joined</th></tr></thead>
              <tbody className="divide-y divide-brand-50">
                {referrals.map((r) => (
                  <tr key={r.referral_id}>
                    <td className="px-4 py-2">{heavy.has(r.inviter_email) && "⚠️ "}{r.inviter_name ?? "—"}<span className="block text-xs text-slate-500">{r.inviter_email} · {r.inviter_total_invites} invites</span></td>
                    <td className="px-4 py-2">{r.friend_name ?? "—"}<span className="block text-xs text-slate-500">{r.friend_email}</span></td>
                    <td className="px-4 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_BADGE[r.status] ?? ""}`}>{r.status.replace("_", " ")}</span></td>
                    <td className="px-4 py-2 text-xs text-slate-500">{formatDateTime(r.created_at)}</td>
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

export function ErrorBoundary() {
  return <div className="p-10 text-center"><h1 className="text-2xl font-bold">Page not found</h1><a href="/" className="mt-4 inline-block text-brand-700">← Home</a></div>;
}
