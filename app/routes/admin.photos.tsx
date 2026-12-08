import { data } from "react-router";
import type { Route } from "./+types/admin.photos";
import { SiteHeader } from "../components/SiteHeader";
import { AdminShell, ReasonAction } from "../components/AdminShell";
import { getHeaderUser } from "../modules/auth/session.server";
import { adminErrorText, requireStaff } from "../modules/admin/admin.server";
import { profileImageUrl, removeProfileFiles } from "../modules/profiles/photos.server";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Reported photos — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

type Row = { photo: string; target_id: string; photo_path: string; owner_name: string; owner_id: string; store_slug: string | null; reports: number; reasons: string[]; details: string[]; first_reported: string };
const LABEL: Record<string, string> = { avatar: "Profile photo", cover: "Profile cover", store_logo: "Store logo", store_cover: "Store cover" };

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin", "moderator"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const { data: rows } = await supabase.rpc("staff_photo_reports");
  return data(
    { headerUser, roles, rows: ((rows as Row[] | null) ?? []).map((r) => ({ ...r, reports: Number(r.reports), url: profileImageUrl(r.photo_path) as string })) },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireStaff(request, ["admin", "moderator"]);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const [kind, target] = String(form.get("id") ?? "").split(":");
  if (!["remove", "dismiss"].includes(intent) || !kind || !target) return data({ ok: false, message: "Unknown action." }, { status: 400, headers });
  const { data: path, error } = await supabase.rpc("staff_decide_photo", { kind, target, decision: intent, reason: String(form.get("reason") ?? "") });
  if (error) return data({ ok: false, message: error.message.includes("PHOTO_NOT_FOUND") ? "That picture was already changed or removed." : adminErrorText(error.message) }, { status: 400, headers });
  if (typeof path === "string") await removeProfileFiles(supabase, [path]);
  return data({ ok: true, message: intent === "remove" ? "Picture removed. The owner was told why." : "Reports dismissed; the picture stays." }, { headers });
}

export default function AdminPhotos({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, roles, rows } = loaderData;
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <AdminShell roles={roles} active="/admin/photos" title="Reported photos">
        <h1 className="mt-4 text-2xl font-bold text-ink">🖼️ Reported photos ({rows.length})</h1>
        <p className="max-w-3xl text-sm text-slate-600">Profile photos, covers and store pictures go live straight away. Pictures people reported are listed here, most reported first.</p>
        {actionData?.message && <p role={actionData.ok ? "status" : "alert"} className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{actionData.message}</p>}
        <ul className="mt-4 grid max-w-5xl gap-4 sm:grid-cols-2">
          {rows.length === 0 && <li className="rounded-2xl border border-dashed border-brand-200 bg-white p-6 text-center text-sm text-slate-500 sm:col-span-2">Nothing reported. 🎉</li>}
          {rows.map((r) => (
            <li key={r.photo_path} className="rounded-2xl border border-brand-100 bg-white p-4 text-sm">
              <a href={r.url} target="_blank" rel="noopener noreferrer">
                <img src={r.url} alt={`${LABEL[r.photo]} of ${r.owner_name}`} className={`${r.photo.endsWith("cover") ? "aspect-[3/1] w-full" : "h-40 w-40"} rounded-xl bg-cream object-cover`} />
              </a>
              <p className="mt-2 font-semibold text-ink">{LABEL[r.photo]} · {r.store_slug ? <a href={`/store/${r.store_slug}`} className="underline">{r.owner_name}</a> : <a href={`/u/${r.owner_id}`} className="underline">{r.owner_name}</a>}</p>
              <p className="text-red-800">🚩 {r.reports} report{r.reports === 1 ? "" : "s"}: {r.reasons.join(", ")}</p>
              {r.details.length > 0 && <p className="text-xs text-slate-600">“{r.details.join("” · “")}”</p>}
              <p className="text-xs text-slate-500">First reported {formatDateTime(r.first_reported)}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <ReasonAction intent="remove" id={`${r.photo}:${r.target_id}`} label="Remove picture" danger placeholder="Why (the owner sees this)" />
                <ReasonAction intent="dismiss" id={`${r.photo}:${r.target_id}`} label="Keep it" placeholder="Why it's fine" />
              </div>
            </li>
          ))}
        </ul>
      </AdminShell>
    </div>
  );
}
