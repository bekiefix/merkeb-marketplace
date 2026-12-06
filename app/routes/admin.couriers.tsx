import { data } from "react-router";
import type { Route } from "./+types/admin.couriers";
import { SiteHeader } from "../components/SiteHeader";
import { AdminShell, ReasonAction } from "../components/AdminShell";
import { getHeaderUser } from "../modules/auth/session.server";
import { adminErrorText, requireStaff } from "../modules/admin/admin.server";
import { COURIER_COLUMNS, ID_CARD_BUCKET, PHOTO_BUCKET, removeCourierImage, signedImage, type CourierRow } from "../modules/delivery/delivery.server";
import { averageRating, VEHICLE_EMOJI, type Vehicle } from "../modules/delivery/delivery";
import { methodName } from "../modules/payments/settings";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Couriers — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

const FILTERS = ["pending", "approved", "suspended", "rejected"] as const;
const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin", "moderator"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const asked = new URL(request.url).searchParams.get("status") ?? "pending";
  const status = (FILTERS as readonly string[]).includes(asked) ? asked : "pending";
  const { data: rows } = await supabase.from("couriers").select(COURIER_COLUMNS).eq("status", status).order("created_at").limit(50);
  const couriers = await Promise.all(
    ((rows as CourierRow[] | null) ?? []).map(async (c) => ({
      ...c,
      // ID cards are only opened while deciding (pending); photos always
      idCardUrl: c.status === "pending" ? await signedImage(supabase, ID_CARD_BUCKET, c.id_card_path) : null,
      photoUrl: await signedImage(supabase, PHOTO_BUCKET, c.photo_path),
    })),
  );
  return data({ headerUser, roles, status, couriers }, { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } });
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireStaff(request, ["admin", "moderator"]);
  const form = await request.formData();
  const id = String(form.get("id") ?? "");
  const decision = String(form.get("intent") ?? "");
  if (!UUID.test(id) || !["approve", "reject", "suspend", "restore"].includes(decision)) return data({ ok: false, message: "Unknown action." }, { status: 400, headers });
  const { data: before } = await supabase.from("couriers").select("id_card_path").eq("user_id", id).maybeSingle();
  const { error } = await supabase.rpc("staff_review_courier", { target_user: id, decision, reason: String(form.get("reason") ?? "").slice(0, 1000) });
  if (!error && (decision === "approve" || decision === "reject")) {
    // Privacy: the ID card photo is not kept after the decision
    await removeCourierImage(supabase, ID_CARD_BUCKET, (before as { id_card_path: string | null } | null)?.id_card_path);
    await supabase.rpc("staff_forget_courier_id", { target_user: id });
  }
  if (error) {
    const message = error.message.includes("INVALID_DECISION") ? "That isn't possible for this courier's current status. Refresh the page." : adminErrorText(error.message);
    return data({ ok: false, message }, { status: 400, headers });
  }
  return data({ ok: true, message: "Saved. The courier was notified." }, { headers });
}

export default function AdminCouriers({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, roles, status, couriers } = loaderData;
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <AdminShell roles={roles} active="/admin/couriers" title="Couriers">
        <p className="mt-2 max-w-3xl text-sm text-slate-600">
          Check that the face photo matches the ID card photo and the name and number match the form.
          After you approve or reject, the ID card photo is deleted and only the last 4 digits of the ID number are kept.
        </p>
        <nav className="mt-4 flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <a key={f} href={`/admin/couriers?status=${f}`} aria-current={status === f ? "page" : undefined}
              className={`rounded-full px-4 py-1.5 text-sm font-semibold capitalize ${status === f ? "bg-ink text-white" : "bg-white text-slate-700 ring-1 ring-brand-100"}`}>{f}</a>
          ))}
          <a href="/admin/deliveries" className="ms-auto rounded-full px-4 py-1.5 text-sm font-semibold text-brand-700 ring-1 ring-brand-100">🗺️ Deliveries & fees →</a>
        </nav>
        {actionData?.message && (
          <p role={actionData.ok ? "status" : "alert"} className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{actionData.message}</p>
        )}

        {couriers.length === 0 && <p className="mt-6 rounded-2xl border border-dashed border-brand-200 bg-white p-8 text-center text-sm text-slate-500">No {status} couriers.</p>}
        <div className="mt-4 space-y-4">
          {couriers.map((c) => (
            <article key={c.user_id} className="grid gap-4 rounded-2xl border border-brand-100 bg-white p-5 sm:grid-cols-[120px_1fr]">
              <div className="space-y-2">
                {c.photoUrl ? <img src={c.photoUrl} alt={`Photo of ${c.full_name}`} className="h-28 w-28 rounded-2xl object-cover" /> : <div className="h-28 w-28 rounded-2xl bg-slate-100" />}
              </div>
              <div className="min-w-0 text-sm">
                <p className="text-lg font-bold text-ink">{VEHICLE_EMOJI[c.vehicle as Vehicle] ?? "🛵"} {c.full_name}</p>
                <p className="text-slate-600">{c.city} · <span dir="ltr">{c.phone}</span> · ID <span className="font-mono" dir="ltr">{c.id_number ?? `…${c.id_last4 ?? ""}`}</span></p>
                <p className="text-slate-600">Tips: {methodName(c.payout_method, c.payout_provider_name)} <span dir="ltr">{c.payout_account_number}</span> ({c.payout_account_name})</p>
                <p className="text-slate-600">
                  Applied {formatDateTime(c.created_at)} · {c.deliveries_done} deliveries ·{" "}
                  {averageRating(c.rating_sum, c.rating_count) ? `★ ${averageRating(c.rating_sum, c.rating_count)} (${c.rating_count})` : "no ratings"}
                </p>
                {c.review_note && <p className="mt-1 text-slate-500">Last decision: “{c.review_note}”</p>}
                {c.idCardUrl && (
                  <a href={c.idCardUrl} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block rounded-full border border-brand-300 px-3 py-1 text-xs font-semibold text-brand-800 hover:bg-brand-50">🪪 Open ID card (5-minute link)</a>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  {(c.status === "pending" || c.status === "rejected") && <ReasonAction intent="approve" id={c.user_id} label="Approve" placeholder="e.g. ID and photo match" />}
                  {c.status === "pending" && <ReasonAction intent="reject" id={c.user_id} label="Reject" danger placeholder="What must they fix? (sent to them)" />}
                  {c.status === "approved" && <ReasonAction intent="suspend" id={c.user_id} label="Suspend" danger placeholder="Why (sent to them)" />}
                  {c.status === "suspended" && <ReasonAction intent="restore" id={c.user_id} label="Restore" placeholder="Why (sent to them)" />}
                </div>
              </div>
            </article>
          ))}
        </div>
      </AdminShell>
    </div>
  );
}

export function ErrorBoundary() {
  return <div className="p-10 text-center"><h1 className="text-2xl font-bold">Page not found</h1><a href="/" className="mt-4 inline-block text-brand-700">← Home</a></div>;
}
