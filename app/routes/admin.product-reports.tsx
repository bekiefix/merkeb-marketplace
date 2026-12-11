import { data } from "react-router";
import type { Route } from "./+types/admin.product-reports";
import { AdminShell, ReasonAction } from "../components/AdminShell";
import { getHeaderUser } from "../modules/auth/session.server";
import { adminErrorText, requireStaff } from "../modules/admin/admin.server";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Reported products — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

type Row = {
  listing_id: string; title: string; listing_slug: string; store_name: string; store_slug: string;
  reports: number; reasons: string[]; details: string[]; first_reported: string;
};
const REASON: Record<string, string> = {
  prohibited_item: "Prohibited item", scam: "Scam / fraud", counterfeit: "Counterfeit", wrong_category: "Wrong category", offensive: "Offensive", other: "Other",
};
const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin", "moderator"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const { data: rows } = await supabase.rpc("staff_listing_reports");
  return data(
    { headerUser, roles, rows: ((rows as Row[] | null) ?? []).map((r) => ({ ...r, reports: Number(r.reports) })) },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireStaff(request, ["admin", "moderator"]);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const target = String(form.get("id") ?? "");
  if (!["remove", "dismiss"].includes(intent) || !UUID.test(target)) return data({ ok: false, message: "Unknown action." }, { status: 400, headers });
  const { error } = await supabase.rpc("staff_decide_listing_report", { target, decision: intent, reason: String(form.get("reason") ?? "").slice(0, 1000) });
  if (error) return data({ ok: false, message: adminErrorText(error.message) }, { status: 400, headers });
  return data({ ok: true, message: intent === "remove" ? "Product removed. The seller was told why." : "Reports dismissed; the product stays." }, { headers });
}

export default function AdminProductReports({ loaderData, actionData }: Route.ComponentProps) {
  const { roles, rows } = loaderData;
  return (
    <div className="flex flex-col">
      <AdminShell roles={roles} active="/admin/product-reports" title="Reported products">
        <h1 className="mt-4 text-2xl font-bold text-ink">📦 Reported products ({rows.length})</h1>
        <p className="max-w-3xl text-sm text-slate-600">Products people reported from the website or the app, most reported first. Removing hides the product and tells the seller why; you can restore it later in Listings.</p>
        {actionData?.message && <p role={actionData.ok ? "status" : "alert"} className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{actionData.message}</p>}
        <ul className="mt-4 grid max-w-5xl gap-4 sm:grid-cols-2">
          {rows.length === 0 && <li className="rounded-2xl border border-dashed border-brand-200 bg-white p-6 text-center text-sm text-slate-500 sm:col-span-2">Nothing reported. 🎉</li>}
          {rows.map((r) => (
            <li key={r.listing_id} className="rounded-2xl border border-brand-100 bg-white p-4 text-sm">
              <p className="font-semibold text-ink">
                <a href={`/store/${r.store_slug}/${r.listing_slug}`} target="_blank" rel="noopener noreferrer" className="underline">{r.title}</a>
              </p>
              <p className="text-slate-600">by <a href={`/store/${r.store_slug}`} className="underline">{r.store_name}</a></p>
              <p className="mt-1 text-red-800">🚩 {r.reports} report{r.reports === 1 ? "" : "s"}: {r.reasons.map((x) => REASON[x] ?? x).join(", ")}</p>
              {r.details.length > 0 && <p className="text-xs text-slate-600">“{r.details.join("” · “")}”</p>}
              <p className="text-xs text-slate-500">First reported {formatDateTime(r.first_reported)}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <ReasonAction intent="remove" id={r.listing_id} label="Remove product" danger placeholder="Why (the seller sees this)" />
                <ReasonAction intent="dismiss" id={r.listing_id} label="Keep it" placeholder="Why it's fine (internal)" />
              </div>
            </li>
          ))}
        </ul>
      </AdminShell>
    </div>
  );
}
