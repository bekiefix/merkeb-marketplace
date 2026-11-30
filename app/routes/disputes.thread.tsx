import { data, Form, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/disputes.thread";
import { SiteHeader } from "../components/SiteHeader";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { getStaffRoles } from "../modules/auth/roles.server";
import { disputeErrorText, getDispute } from "../modules/disputes/disputes.server";
import { DISPUTE_STATUS, RESOLUTION, isActive, reasonLabel } from "../modules/disputes/dispute-labels";
import { minorToInput, parseMoneyToMinor } from "../modules/catalog/listing-form";
import { formatMoney } from "../lib/money";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Dispute — Merkeb" }, { name: "robots", content: "noindex" }];
}

const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request, params }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect(`/login?redirectTo=/disputes/${params.id}`, { headers });
  if (!UUID.test(params.id)) throw new Response("Not found", { status: 404, headers });
  const result = await getDispute(supabase, params.id);
  if (!result) throw new Response("Not found", { status: 404, headers });

  const roles = await getStaffRoles(supabase, user.id);
  const d = result.dispute;
  const viewer: "buyer" | "seller" | "staff" =
    d.buyer_id === user.id ? "buyer" : d.stores?.owner_id === user.id ? "seller" : "staff";
  return data(
    {
      headerUser,
      ...result,
      viewer,
      isAdmin: roles.includes("admin"),
      canPostAsStaff: roles.includes("admin") || roles.includes("support"),
      now: Date.now(),
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request, params }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  if (!UUID.test(params.id)) throw new Response("Not found", { status: 404, headers });
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const text = String(form.get("message") ?? "").trim().slice(0, 2000);
  const amount = parseMoneyToMinor(String(form.get("amount") ?? "")) ?? 0;

  let error: { message: string } | null = null;
  if (intent === "message") ({ error } = await supabase.rpc("dispute_add_message", { target_dispute: params.id, message_text: text }));
  else if (intent === "refund") ({ error } = await supabase.rpc("seller_answer_dispute", { target_dispute: params.id, refund_amount: amount, message_text: text }));
  else if (intent === "decline") ({ error } = await supabase.rpc("seller_answer_dispute", { target_dispute: params.id, refund_amount: 0, message_text: text }));
  else if (intent === "close") ({ error } = await supabase.rpc("buyer_close_dispute", { target_dispute: params.id }));
  else if (intent === "escalate") ({ error } = await supabase.rpc("buyer_escalate_dispute", { target_dispute: params.id, message_text: text || null }));
  else if (intent === "decide") ({ error } = await supabase.rpc("admin_resolve_dispute", { target_dispute: params.id, refund_amount: amount, reason: text }));
  else return data({ message: "Unknown action." }, { status: 400, headers });

  if (error) return data({ message: disputeErrorText(error.message) }, { status: 400, headers });
  throw redirect(`/disputes/${params.id}`, { headers }); // fresh page, empty boxes
}

const box = "mt-1 w-full rounded-xl border border-brand-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-100";
const WHO: Record<string, string> = { buyer: "Buyer", seller: "Seller", staff: "🛟 Merkeb", system: "Merkeb" };

export default function DisputeThread({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, dispute: d, messages, refundableMinor, viewer, isAdmin, canPostAsStaff, now } = loaderData;
  const busy = useNavigation().state === "submitting";
  const money = (m: number) => formatMoney({ amountMinor: m, currency: "ETB" });
  const st = DISPUTE_STATUS[d.status];
  const active = isActive(d.status);
  const pastDeadline = new Date(d.seller_deadline).getTime() <= now;
  const canEscalate = viewer === "buyer" && (d.status === "seller_declined" || (d.status === "open" && pastDeadline));
  const canPost = active && (viewer !== "staff" || canPostAsStaff);
  const back = viewer === "buyer" ? `/orders/${d.order_id}` : viewer === "seller" ? `/seller/orders/${d.seller_order_id}` : "/admin/disputes";

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        <a href={back} className="text-sm font-semibold text-brand-700">← Back</a>
        <header className="mt-3 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-ink">⚖️ Dispute · {reasonLabel(d.reason)}</h1>
            <p className="mt-1 text-sm text-slate-500">Order {d.order_number} · {d.store_name} · opened {formatDateTime(d.created_at)}</p>
          </div>
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${st.className}`}>{st.label}</span>
        </header>

        <dl className="mt-4 grid gap-3 rounded-2xl bg-white p-4 text-sm ring-1 ring-brand-100 sm:grid-cols-3">
          <div><dt className="text-xs text-slate-500">Refund asked</dt><dd className="font-semibold text-ink">{money(d.requested_refund_minor)}</dd></div>
          <div><dt className="text-xs text-slate-500">Still refundable</dt><dd className="font-semibold text-ink">{money(refundableMinor)}</dd></div>
          <div>
            <dt className="text-xs text-slate-500">{active ? (d.status === "open" ? "Seller must answer by" : "Status") : "Result"}</dt>
            <dd className="font-semibold text-ink">
              {active ? (d.status === "open" ? formatDateTime(d.seller_deadline) : st.label) : `${RESOLUTION[d.resolution ?? ""] ?? "—"}${d.refund_minor > 0 ? ` · ${money(d.refund_minor)}` : ""}`}
            </dd>
          </div>
        </dl>
        {!active && d.resolution_note && <p className="mt-3 rounded-xl bg-cream p-3 text-sm text-slate-700">Decision note: “{d.resolution_note}”</p>}
        {actionData?.message && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{actionData.message}</p>}

        <ol className="mt-6 space-y-3" aria-label="Dispute messages">
          {messages.map((m) => {
            const mine = m.author_role === viewer;
            return (
              <li key={m.id} className={`flex ${m.author_role === "system" ? "justify-center" : mine ? "justify-end" : "justify-start"}`}>
                {m.author_role === "system" ? (
                  <p className="rounded-full bg-slate-100 px-4 py-1 text-xs text-slate-600">{m.body} · {formatDateTime(m.created_at)}</p>
                ) : (
                  <div className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${mine ? "rounded-br-sm bg-brand-700 text-white" : m.author_role === "staff" ? "rounded-bl-sm bg-gold-50 text-ink ring-1 ring-gold-200" : "rounded-bl-sm bg-white text-ink ring-1 ring-brand-200"}`}>
                    <p className={`text-xs font-bold ${mine ? "text-gold-300" : "text-brand-700"}`}>{mine ? "You" : WHO[m.author_role]}</p>
                    <p className="mt-1 whitespace-pre-line break-words">{m.body}</p>
                    <p className={`mt-1 text-[11px] ${mine ? "text-brand-200" : "text-slate-500"}`}>{formatDateTime(m.created_at)}</p>
                  </div>
                )}
              </li>
            );
          })}
        </ol>

        {/* Seller answer */}
        {viewer === "seller" && d.status === "open" && (
          <Form method="post" className="mt-6 space-y-3 rounded-2xl bg-white p-5 ring-1 ring-gold-300">
            <h2 className="font-bold text-ink">Your answer</h2>
            <label htmlFor="amount" className="block text-sm font-semibold text-ink">Refund amount (ETB)</label>
            <input id="amount" name="amount" inputMode="decimal" defaultValue={minorToInput(Math.min(d.requested_refund_minor, refundableMinor))} className={box} />
            <p className="text-xs text-slate-500">Up to {money(refundableMinor)}. A full refund cancels this order part (unshipped items go back into stock).</p>
            <label htmlFor="msg-seller" className="block text-sm font-semibold text-ink">Message to the buyer</label>
            <textarea id="msg-seller" name="message" required minLength={5} rows={3} maxLength={2000} className={box} />
            <div className="flex flex-wrap gap-2">
              <button name="intent" value="refund" disabled={busy} className="rounded-full bg-brand-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-60">💸 Refund this amount</button>
              <button name="intent" value="decline" disabled={busy} className="rounded-full border border-red-300 px-5 py-2.5 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60">Decline</button>
            </div>
          </Form>
        )}

        {/* Admin decision */}
        {viewer === "staff" && isAdmin && active && (
          <Form method="post" className="mt-6 space-y-3 rounded-2xl bg-white p-5 ring-1 ring-gold-300">
            <h2 className="font-bold text-ink">Merkeb decision (admin)</h2>
            <label htmlFor="amount-admin" className="block text-sm font-semibold text-ink">Refund amount (ETB) — 0 for no refund</label>
            <input id="amount-admin" name="amount" inputMode="decimal" defaultValue="0" className={box} />
            <p className="text-xs text-slate-500">Maximum {money(refundableMinor)}.</p>
            <label htmlFor="msg-admin" className="block text-sm font-semibold text-ink">Reason (both sides will see it)</label>
            <textarea id="msg-admin" name="message" required minLength={5} rows={3} maxLength={1000} className={box} />
            <button name="intent" value="decide" disabled={busy} className="rounded-full bg-ink px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60">⚖️ Decide</button>
          </Form>
        )}

        {/* Messages */}
        {canPost && (
          <Form method="post" className="mt-6 rounded-2xl bg-white p-4 ring-1 ring-brand-100">
            <label htmlFor="msg" className="text-sm font-semibold text-ink">Add a message{viewer === "staff" ? " (as Merkeb)" : ""}</label>
            <textarea id="msg" name="message" rows={3} maxLength={2000} className={box} placeholder="Add details, tracking numbers, what you'd accept…" />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button name="intent" value="message" disabled={busy} className="rounded-full bg-brand-700 px-5 py-2 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-60">Send</button>
              {canEscalate && (
                <button name="intent" value="escalate" disabled={busy} className="rounded-full bg-gold-400 px-5 py-2 text-sm font-semibold text-ink hover:bg-gold-300">⚖️ Ask Merkeb to decide</button>
              )}
            </div>
            {viewer === "buyer" && d.status === "open" && !pastDeadline && (
              <p className="mt-2 text-xs text-slate-500">If the seller doesn't answer by {formatDateTime(d.seller_deadline)}, you can ask Merkeb to decide.</p>
            )}
          </Form>
        )}
        {viewer === "buyer" && active && (
          <Form method="post" className="mt-3 text-right">
            <button name="intent" value="close" className="text-sm font-semibold text-slate-600 hover:text-ink">
              {d.status === "seller_declined" ? "Accept the seller's answer and close" : "My problem is solved — close dispute"}
            </button>
          </Form>
        )}
      </main>
    </div>
  );
}

export function ErrorBoundary() {
  return <div className="p-10 text-center"><h1 className="text-2xl font-bold">Dispute not found</h1><a href="/" className="mt-4 inline-block text-brand-700">← Home</a></div>;
}
