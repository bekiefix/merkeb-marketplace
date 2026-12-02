import { data, Form, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/admin.support.ticket";
import { SiteHeader } from "../components/SiteHeader";
import { TicketStatusBadge, TicketThread } from "../components/TicketThread";
import { requireAnyRole } from "../modules/auth/roles.server";
import { getHeaderUser } from "../modules/auth/session.server";
import { categoryLabel, TICKET_STATUS } from "../modules/support/help-content";
import { getTicket, supportErrorText } from "../modules/support/support.server";
import { formatDateTime } from "../lib/format";

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `${loaderData?.ticket.ticket_number ?? "Ticket"} — Support queue — Marzeneb staff` }, { name: "robots", content: "noindex" }];
}

const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request, params }: Route.LoaderArgs) {
  const { user } = await requireAnyRole(request, ["support", "admin"]);
  const { headerUser, supabase, headers } = await getHeaderUser(request);
  if (!UUID.test(params.id)) throw new Response("Not found", { status: 404, headers });
  const ticket = await getTicket(supabase, params.id);
  if (!ticket) throw new Response("Not found", { status: 404, headers });
  return data(
    { headerUser, ticket, myId: user.id },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request, params }: Route.ActionArgs) {
  const { supabase, headers } = await requireAnyRole(request, ["support", "admin"]);
  if (!UUID.test(params.id)) throw new Response("Not found", { status: 404, headers });
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const body = String(form.get("body") ?? "").slice(0, 4000);
  const back = () => redirect(`/admin/support/${params.id}`, { headers });

  let error: { message: string } | null = null;
  if (intent === "reply" || intent === "reply-close") {
    ({ error } = await supabase.rpc("reply_support_ticket", { target_ticket: params.id, reply_text: body }));
    if (!error && intent === "reply-close") {
      ({ error } = await supabase.rpc("set_support_ticket_status", { target_ticket: params.id, new_status: "closed" }));
    }
  } else if (intent === "note") {
    ({ error } = await supabase.rpc("add_support_note", { target_ticket: params.id, note_text: body }));
  } else if (intent === "close" || intent === "reopen") {
    ({ error } = await supabase.rpc("set_support_ticket_status", { target_ticket: params.id, new_status: intent === "close" ? "closed" : "open" }));
  } else if (intent === "assign" || intent === "release") {
    ({ error } = await supabase.rpc("assign_support_ticket", { target_ticket: params.id, take: intent === "assign" }));
  } else {
    return data({ message: "Unknown action." }, { status: 400, headers });
  }
  if (error) return data({ message: supportErrorText(error.message) }, { status: 400, headers });
  throw back();
}

export default function StaffTicket({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, ticket, myId } = loaderData;
  const busy = useNavigation().state === "submitting";
  const st = TICKET_STATUS[ticket.status];
  const assignedToMe = ticket.assigned_to === myId;

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto grid w-full max-w-5xl flex-1 gap-6 px-4 py-10 lg:grid-cols-[1fr_280px]">
        <div className="min-w-0">
          <a href="/admin/support" className="text-sm font-semibold text-brand-700">← Support queue</a>
          <header className="mt-3 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold text-ink">{ticket.subject}</h1>
              <p className="mt-1 text-sm text-slate-500">{ticket.ticket_number} · {categoryLabel(ticket.category)}</p>
            </div>
            <TicketStatusBadge status={ticket.status} label={st.label} className={st.className} />
          </header>

          {actionData?.message && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{actionData.message}</p>}

          <div className="mt-6">
            <TicketThread messages={ticket.messages} viewer="staff" myId={myId} customerName={ticket.requester_name} />
          </div>

          <Form method="post" key={ticket.messages.length} className="mt-6 rounded-2xl bg-white p-4 ring-1 ring-brand-100">
            <label htmlFor="body" className="text-sm font-semibold text-ink">Your message</label>
            <textarea id="body" name="body" required rows={5} maxLength={4000} placeholder="Reply to the customer, or write an internal note for the team…" className="mt-1 w-full rounded-xl border border-brand-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-100" />
            <p className="mt-1 text-xs text-slate-500">🔒 Never ask customers for passwords, OTP codes or card numbers.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button name="intent" value="reply" disabled={busy} className="rounded-full bg-brand-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-60">Send reply</button>
              <button name="intent" value="reply-close" disabled={busy} className="rounded-full border border-brand-200 bg-white px-5 py-2.5 text-sm font-semibold text-brand-800 hover:bg-brand-50 disabled:opacity-60">Reply and close</button>
              <button name="intent" value="note" disabled={busy} className="rounded-full bg-gold-100 px-5 py-2.5 text-sm font-semibold text-gold-900 hover:bg-gold-200 disabled:opacity-60">🔒 Add internal note</button>
            </div>
          </Form>
        </div>

        <aside className="space-y-4 lg:pt-12">
          <section className="rounded-2xl bg-white p-4 text-sm ring-1 ring-brand-100">
            <h2 className="font-bold text-ink">Customer</h2>
            <p className="mt-2 text-ink">{ticket.requester_name}</p>
            {ticket.requester_email && <p className="break-all text-slate-600">{ticket.requester_email}</p>}
            {ticket.order_number && <p className="mt-2 text-slate-600">Order: <strong className="text-ink">{ticket.order_number}</strong></p>}
            <p className="mt-2 text-xs text-slate-500">Opened {formatDateTime(ticket.created_at)}</p>
          </section>
          <section className="space-y-2 rounded-2xl bg-white p-4 text-sm ring-1 ring-brand-100">
            <h2 className="font-bold text-ink">Actions</h2>
            <p className="text-slate-600">{ticket.assigned_to ? (assignedToMe ? "👤 Assigned to you" : "👤 Assigned to another agent") : "Not assigned"}</p>
            <Form method="post" className="space-y-2">
              {!assignedToMe && <button name="intent" value="assign" className="w-full rounded-full border border-brand-200 py-2 font-semibold text-brand-800 hover:bg-brand-50">Assign to me</button>}
              {ticket.assigned_to && <button name="intent" value="release" className="w-full rounded-full border border-brand-200 py-2 font-semibold text-slate-700 hover:bg-brand-50">Unassign</button>}
              {ticket.status === "closed" ? (
                <button name="intent" value="reopen" className="w-full rounded-full border border-brand-200 py-2 font-semibold text-brand-800 hover:bg-brand-50">Reopen</button>
              ) : (
                <button name="intent" value="close" className="w-full rounded-full bg-slate-700 py-2 font-semibold text-white hover:bg-slate-800">Close ticket</button>
              )}
            </Form>
          </section>
        </aside>
      </main>
    </div>
  );
}

export function ErrorBoundary() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <h1 className="text-2xl font-bold text-ink">Ticket not found</h1>
      <a href="/admin/support" className="mt-6 font-semibold text-brand-700">← Support queue</a>
    </div>
  );
}
