import { data, Form, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/help.ticket";
import { SiteHeader } from "../components/SiteHeader";
import { TicketStatusBadge, TicketThread } from "../components/TicketThread";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { categoryLabel, TICKET_STATUS } from "../modules/support/help-content";
import { getTicket, supportErrorText } from "../modules/support/support.server";

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `${loaderData?.ticket.ticket_number ?? "Ticket"} — Support — Merkeb` }, { name: "robots", content: "noindex" }];
}

const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request, params }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect(`/login?redirectTo=/help/tickets/${params.id}`, { headers });
  if (!UUID.test(params.id)) throw new Response("Not found", { status: 404, headers });

  const ticket = await getTicket(supabase, params.id);
  // Only the customer's own tickets here (staff use /admin/support)
  if (!ticket || ticket.user_id !== user.id) throw new Response("Not found", { status: 404, headers });

  const isNew = new URL(request.url).searchParams.get("new") === "1";
  return data(
    { headerUser, ticket, myId: user.id, isNew },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request, params }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  if (!UUID.test(params.id)) throw new Response("Not found", { status: 404, headers });
  const form = await request.formData();
  const intent = form.get("intent");

  if (intent === "reply") {
    const { error } = await supabase.rpc("reply_support_ticket", {
      target_ticket: params.id,
      reply_text: String(form.get("body") ?? "").slice(0, 4000),
    });
    if (error) return data({ ok: false, message: supportErrorText(error.message) }, { headers });
    throw redirect(`/help/tickets/${params.id}`, { headers }); // fresh page, empty box
  }
  if (intent === "close") {
    const { error } = await supabase.rpc("set_support_ticket_status", { target_ticket: params.id, new_status: "closed" });
    return data({ ok: !error, message: error ? supportErrorText(error.message) : "Ticket closed. Thank you!" }, { headers });
  }
  return data({ ok: false, message: "Unknown action." }, { status: 400, headers });
}

export default function TicketPage({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, ticket, myId, isNew } = loaderData;
  const busy = useNavigation().state === "submitting";
  const st = TICKET_STATUS[ticket.status];

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        <a href="/help/tickets" className="text-sm font-semibold text-brand-700">← My tickets</a>

        <header className="mt-3 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-ink">{ticket.subject}</h1>
            <p className="mt-1 text-sm text-slate-500">
              {ticket.ticket_number} · {categoryLabel(ticket.category)}
              {ticket.order_number && ticket.seller_order_id && (
                <> · Order {ticket.order_number}</>
              )}
            </p>
          </div>
          <TicketStatusBadge status={ticket.status} label={st.label} className={st.className} />
        </header>

        {isNew && !actionData && (
          <p role="status" className="mt-4 rounded-xl bg-brand-50 p-3 text-sm text-brand-800">
            ✅ Your ticket was sent. We'll reply here and you'll get a 🔔 notification.
          </p>
        )}
        {actionData?.message && (
          <p role="status" className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>
            {actionData.message}
          </p>
        )}

        <div className="mt-6">
          <TicketThread messages={ticket.messages} viewer="customer" myId={myId} customerName="You" />
        </div>

        <section className="mt-6 rounded-2xl bg-white p-4 ring-1 ring-brand-100">
          {ticket.status === "closed" && (
            <p className="mb-3 text-sm text-slate-600">This ticket is closed. Writing a reply will reopen it.</p>
          )}
          <Form method="post" key={ticket.messages.length}>
            <input type="hidden" name="intent" value="reply" />
            <label htmlFor="body" className="text-sm font-semibold text-ink">Add a reply</label>
            <textarea id="body" name="body" required rows={4} maxLength={4000} placeholder="Write more details or answer our question…" className="mt-1 w-full rounded-xl border border-brand-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-100" />
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <button disabled={busy} className="rounded-full bg-brand-700 px-6 py-2.5 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-60">
                {busy ? "Sending…" : ticket.status === "closed" ? "Reply and reopen" : "Send reply"}
              </button>
            </div>
          </Form>
          {ticket.status !== "closed" && (
            <Form method="post" className="mt-3 border-t border-brand-50 pt-3 text-right">
              <button name="intent" value="close" className="text-sm font-semibold text-slate-600 hover:text-ink">
                ✔️ My problem is solved — close ticket
              </button>
            </Form>
          )}
        </section>
      </main>
    </div>
  );
}

export function ErrorBoundary() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <h1 className="text-2xl font-bold text-ink">Ticket not found</h1>
      <a href="/help/tickets" className="mt-6 font-semibold text-brand-700">← My tickets</a>
    </div>
  );
}
