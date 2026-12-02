import { data, Form } from "react-router";
import type { Route } from "./+types/admin.verifications";
import { SiteHeader } from "../components/SiteHeader";
import { AdminShell, ReasonAction } from "../components/AdminShell";
import { getHeaderUser } from "../modules/auth/session.server";
import { adminErrorText, requireStaff } from "../modules/admin/admin.server";
import {
  REQUEST_COLUMNS,
  removeDocuments,
  signDocuments,
  verificationErrorText,
  type VerificationRequest,
} from "../modules/verification/verification.server";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Verification — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

const UUID = /^[0-9a-f-]{36}$/i;
type Row = VerificationRequest & { stores: { name: string; slug: string; city: string | null; status: string } | null };

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin", "moderator"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const [{ data: pending }, { data: decided }] = await Promise.all([
    supabase
      .from("verification_requests")
      .select(`${REQUEST_COLUMNS}, stores(name, slug, city, status)`)
      .eq("status", "pending")
      .order("created_at", { ascending: true })
      .limit(50),
    supabase
      .from("verification_requests")
      .select(`${REQUEST_COLUMNS}, stores(name, slug, city, status)`)
      .neq("status", "pending")
      .order("decided_at", { ascending: false })
      .limit(30),
  ]);
  // Short-lived (5 min) links to the private documents of pending requests
  const pendingRows = (pending as unknown as Row[] | null) ?? [];
  const withDocs = await Promise.all(pendingRows.map(async (r) => ({ ...r, docs: await signDocuments(supabase, r.document_paths) })));
  return data(
    { headerUser, roles, pending: withDocs, decided: (decided as unknown as Row[] | null) ?? [] },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireStaff(request, ["admin", "moderator"]);
  const form = await request.formData();
  const intent = form.get("intent");
  const id = String(form.get("id") ?? "");
  if (UUID.test(id) && intent === "cleanup") {
    // Retry deleting documents of an already-decided request
    const { data: row } = await supabase.from("verification_requests").select("document_paths, status").eq("id", id).maybeSingle();
    if (!row || row.status === "pending") return data({ ok: false, message: "Not found." }, { status: 404, headers });
    const removed = await removeDocuments(supabase, (row.document_paths as string[]) ?? []);
    if (removed) await supabase.rpc("mark_verification_documents_deleted", { target_request: id });
    return data({ ok: removed, message: removed ? "Documents deleted." : "Still couldn't delete the documents." }, { headers });
  }
  if (!UUID.test(id) || (intent !== "approve" && intent !== "reject")) return data({ ok: false, message: "Unknown action." }, { status: 400, headers });

  const { data: paths, error } = await supabase.rpc("admin_decide_verification", {
    target_request: id,
    approve: intent === "approve",
    reason: String(form.get("reason") ?? "").slice(0, 1000),
  });
  if (error) return data({ ok: false, message: verificationErrorText(error.message) ?? adminErrorText(error.message) }, { status: 400, headers });

  // Privacy: delete the documents now that the decision is made
  const removed = await removeDocuments(supabase, (paths as string[] | null) ?? []);
  if (removed) await supabase.rpc("mark_verification_documents_deleted", { target_request: id });
  const decision = intent === "approve" ? "Approved — the store now shows ✓ Verified." : "Rejected — the seller was told why.";
  return data(
    { ok: true, message: removed ? `${decision} Documents deleted.` : `${decision} ⚠️ The documents could not be deleted — try again later.` },
    { headers },
  );
}

const TYPE = { individual: "Individual seller", registered_business: "Registered business" } as const;

export default function AdminVerifications({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, roles, pending, decided } = loaderData;
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <AdminShell roles={roles} active="/admin/verifications" title="Seller verification">
        {actionData?.message && (
          <p role={actionData.ok ? "status" : "alert"} className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{actionData.message}</p>
        )}

        <h2 className="mt-6 text-lg font-bold text-ink">Waiting for review ({pending.length})</h2>
        {pending.length === 0 ? (
          <p className="mt-3 rounded-2xl border border-dashed border-brand-200 bg-white p-8 text-center text-sm text-slate-600">🎉 No requests waiting.</p>
        ) : (
          <ul className="mt-3 space-y-4">
            {pending.map((r) => (
              <li key={r.id} className="rounded-2xl bg-white p-5 ring-1 ring-brand-100">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-lg font-bold text-ink">
                      {r.stores?.status === "active" ? <a href={`/store/${r.stores.slug}`} target="_blank" rel="noreferrer" className="hover:text-brand-700">{r.stores?.name}</a> : r.stores?.name}
                    </p>
                    <p className="text-xs text-slate-500">{r.stores?.city ?? "—"} · sent {formatDateTime(r.created_at)}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <ReasonAction intent="approve" id={r.id} label="Approve" placeholder="e.g. Trade licence and name match the store" />
                    <ReasonAction intent="reject" id={r.id} label="Reject" danger placeholder="Tell the seller what to fix (they will see this)" />
                  </div>
                </div>
                <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
                  <div><dt className="text-xs text-slate-500">Name on documents</dt><dd className="font-semibold text-ink">{r.business_name}</dd></div>
                  <div><dt className="text-xs text-slate-500">Type</dt><dd className="text-ink">{TYPE[r.business_type]}</dd></div>
                  <div><dt className="text-xs text-slate-500">TIN</dt><dd className="font-mono text-ink">{r.tin_number ?? "—"}</dd></div>
                </dl>
                {r.note && <p className="mt-3 rounded-xl bg-cream p-3 text-sm text-slate-700">“{r.note}”</p>}
                <div className="mt-3 flex flex-wrap gap-2">
                  {r.docs.map((d) =>
                    d.url ? (
                      <a key={d.label} href={d.url} target="_blank" rel="noopener noreferrer" className="rounded-full border border-brand-300 px-4 py-1.5 text-xs font-semibold text-brand-800 hover:bg-brand-50">📄 {d.label}</a>
                    ) : (
                      <span key={d.label} className="rounded-full bg-slate-100 px-4 py-1.5 text-xs text-slate-500">📄 {d.label} (missing)</span>
                    ),
                  )}
                </div>
                <p className="mt-2 text-[11px] text-slate-500">Document links work for 5 minutes — refresh the page for new ones. Documents are deleted after your decision.</p>
              </li>
            ))}
          </ul>
        )}

        <h2 className="mt-10 text-lg font-bold text-ink">Recent decisions</h2>
        {decided.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">None yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-brand-50 overflow-hidden rounded-2xl bg-white ring-1 ring-brand-100">
            {decided.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 text-sm">
                <span>
                  <span className="font-semibold text-ink">{r.stores?.name}</span>
                  <span className="block text-xs text-slate-500">
                    {r.decided_at ? formatDateTime(r.decided_at) : ""} · {r.documents_deleted_at ? "documents deleted" : "⚠️ documents not deleted yet"}
                  </span>
                  {r.decision_reason && <span className="mt-1 block text-slate-600">“{r.decision_reason}”</span>}
                  {!r.documents_deleted_at && (
                    <Form method="post" className="mt-1">
                      <input type="hidden" name="id" value={r.id} />
                      <button name="intent" value="cleanup" className="text-xs font-semibold text-red-700 hover:underline">Delete documents now</button>
                    </Form>
                  )}
                </span>
                <span className={`rounded-full px-3 py-1 text-xs font-semibold ${r.status === "approved" ? "bg-brand-100 text-brand-800" : "bg-red-100 text-red-800"}`}>
                  {r.status === "approved" ? "Approved" : "Rejected"}
                </span>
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
