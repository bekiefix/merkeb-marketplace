import { data, Form, redirect } from "react-router";
import type { Route } from "./+types/admin.reports";
import { SiteHeader } from "../components/SiteHeader";
import { AdminShell, ReasonAction } from "../components/AdminShell";
import { getHeaderUser } from "../modules/auth/session.server";
import { adminErrorText, requireStaff } from "../modules/admin/admin.server";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Message reports — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

type ReportRow = {
  id: string; reason: string; details: string | null; status: string; created_at: string;
  resolution: string | null; resolution_note: string | null; resolved_at: string | null;
  conversation_id: string; store_name: string; buyer_name: string; reporter_role: "buyer" | "seller";
  reported_user_id: string; reported_name: string; reported_suspended: boolean; conversation_blocked: boolean; earlier_reports: number;
};
type Msg = { id: string; sender_role: "buyer" | "seller"; body: string; has_photo: boolean; is_reported_message: boolean; created_at: string };

const UUID = /^[0-9a-f-]{36}$/i;
const FILTERS = ["open", "reviewed", "dismissed"] as const;
const REASON: Record<string, string> = { spam: "Spam", scam: "Scam / fraud", abuse: "Abuse or threats", prohibited_item: "Prohibited item", other: "Other" };

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin", "moderator"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const url = new URL(request.url);
  const raw = url.searchParams.get("status") ?? "open";
  const status = (FILTERS as readonly string[]).includes(raw) ? raw : "open";
  const { data: reports } = await supabase.rpc("admin_list_message_reports", { only_status: status, max_rows: 100 });

  // Reading a reported conversation is a deliberate action (and is logged)
  const read = url.searchParams.get("read");
  let conversation: { reportId: string; messages: Msg[] } | null = null;
  if (read && UUID.test(read)) {
    const { data: msgs } = await supabase.rpc("admin_read_reported_conversation", { target_report: read });
    conversation = { reportId: read, messages: ((msgs as Msg[] | null) ?? []).reverse() };
  }
  const doneKey = url.searchParams.get("done");
  const done =
    doneKey === "dismiss" ? "Report dismissed." : doneKey === "warn" ? "Warning sent." : doneKey === "block" ? "Warning sent and conversation closed." : null;
  return data(
    { headerUser, roles, status, reports: (reports as ReportRow[] | null) ?? [], conversation, done },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireStaff(request, ["admin", "moderator"]);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const id = String(form.get("id") ?? "");
  if (!UUID.test(id) || !["dismiss", "warn", "block"].includes(intent)) return data({ ok: false, message: "Unknown action." }, { status: 400, headers });
  const { error } = await supabase.rpc("admin_resolve_message_report", {
    target_report: id,
    decision: intent,
    reason: String(form.get("reason") ?? "").slice(0, 1000),
  });
  if (error) {
    const msg = error.message.includes("ALREADY_RESOLVED") ? "This report was already handled." : adminErrorText(error.message);
    return data({ ok: false, message: msg }, { status: 400, headers });
  }
  // Go back to the list (closes the conversation view so it isn't read — and logged — again)
  throw redirect(`/admin/reports?status=open&done=${intent}`, { headers });
}

export default function AdminReports({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, roles, status, reports, conversation, done } = loaderData;
  const isAdmin = roles.includes("admin");
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <AdminShell roles={roles} active="/admin/reports" title="Message reports">
        <nav aria-label="Report status" className="mt-4 flex gap-2">
          {FILTERS.map((f) => (
            <a key={f} href={`/admin/reports?status=${f}`} aria-current={status === f ? "page" : undefined}
              className={`rounded-full px-4 py-1.5 text-sm font-semibold ${status === f ? "bg-ink text-white" : "bg-white text-slate-700 ring-1 ring-brand-100"}`}>
              {f[0].toUpperCase() + f.slice(1)}
            </a>
          ))}
        </nav>
        {done && !actionData && (
          <p role="status" className="mt-4 rounded-xl bg-brand-50 p-3 text-sm text-brand-800">✅ {done} The reporter was told it was handled.</p>
        )}
        {actionData?.message && (
          <p role={actionData.ok ? "status" : "alert"} className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{actionData.message}</p>
        )}
        <p className="mt-3 text-xs text-slate-500">🔒 Conversations are private. Open one only to review a report — every opening is written to the audit log.</p>

        {reports.length === 0 ? (
          <p className="mt-4 rounded-2xl border border-dashed border-brand-200 bg-white p-8 text-center text-sm text-slate-600">{status === "open" ? "🎉 No open reports." : "Nothing here."}</p>
        ) : (
          <ul className="mt-4 space-y-4">
            {reports.map((r) => (
              <li key={r.id} className="rounded-2xl bg-white p-5 ring-1 ring-brand-100">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-bold text-ink">
                      <span className="mr-2 rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-800">{REASON[r.reason] ?? r.reason}</span>
                      Reported: {r.reported_name}
                      {r.reported_suspended && <span className="ml-2 text-xs font-semibold text-red-700">(already suspended)</span>}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      By the {r.reporter_role} · chat between {r.buyer_name} and {r.store_name} · {formatDateTime(r.created_at)}
                      {r.earlier_reports > 0 && <strong className="ml-1 text-red-700">· {r.earlier_reports} other report{r.earlier_reports === 1 ? "" : "s"} about them</strong>}
                    </p>
                    {r.details && <p className="mt-2 text-sm text-slate-700">“{r.details}”</p>}
                    {r.resolution && <p className="mt-2 text-sm text-slate-600">Decision: <strong>{r.resolution}</strong> — {r.resolution_note}</p>}
                  </div>
                  {r.status === "open" && (
                    <div className="flex flex-wrap gap-2">
                      <ReasonAction intent="dismiss" id={r.id} label="Dismiss" placeholder="Why no rule was broken (internal)" />
                      <ReasonAction intent="warn" id={r.id} label="Warn" placeholder="Warning sent to the reported person" />
                      <ReasonAction intent="block" id={r.id} label="Warn + close chat" danger placeholder="Warning sent to the reported person" />
                    </div>
                  )}
                </div>

                {conversation?.reportId === r.id ? (
                  <div className="mt-4 max-h-96 space-y-2 overflow-y-auto rounded-xl bg-cream p-3">
                    {conversation.messages.length === 0 && <p className="text-sm text-slate-500">No messages.</p>}
                    {conversation.messages.map((m) => (
                      <div key={m.id} className={`rounded-xl px-3 py-2 text-sm ${m.is_reported_message ? "bg-red-50 ring-2 ring-red-300" : "bg-white"}`}>
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                          {m.sender_role === "buyer" ? r.buyer_name : `Seller (${r.store_name})`} · {formatDateTime(m.created_at)}
                          {m.is_reported_message && <span className="ml-2 text-red-700">⚑ reported message</span>}
                        </p>
                        {m.body && <p className="whitespace-pre-line break-words text-ink">{m.body}</p>}
                        {m.has_photo && <p className="text-xs text-slate-500">📷 (photo attached)</p>}
                      </div>
                    ))}
                  </div>
                ) : (
                  <Form method="get" className="mt-3">
                    <input type="hidden" name="status" value={status} />
                    <button name="read" value={r.id} className="text-sm font-semibold text-brand-700 hover:underline">🔍 Read the conversation (logged)</button>
                  </Form>
                )}
                {isAdmin && r.status === "open" && (
                  <p className="mt-2 text-xs text-slate-500">Serious or repeated? Suspend the account in <a href="/admin/users" className="font-semibold text-brand-700">Users</a>.</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </AdminShell>
    </div>
  );
}

export function ErrorBoundary() {
  return <div className="p-10 text-center"><h1 className="text-2xl font-bold">Page not found</h1><a href="/" className="mt-4 inline-block text-brand-700">← Home</a></div>;
}
