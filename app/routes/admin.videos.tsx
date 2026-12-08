import { data } from "react-router";
import type { Route } from "./+types/admin.videos";
import { SiteHeader } from "../components/SiteHeader";
import { AdminShell, ReasonAction } from "../components/AdminShell";
import { getHeaderUser } from "../modules/auth/session.server";
import { adminErrorText, requireStaff } from "../modules/admin/admin.server";
import { thumbnailFor, type Platform } from "../modules/videos/videos";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Reported videos — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

type Report = { video_id: string; title: string; platform: Platform; video_ref: string; store_name: string; store_slug: string; reports: number; reasons: string[]; details: string[]; first_reported: string };

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin", "moderator"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const { data: rows } = await supabase.rpc("staff_video_reports");
  return data(
    { headerUser, roles, reports: ((rows as Report[] | null) ?? []).map((r) => ({ ...r, thumb: thumbnailFor(r.platform, r.video_ref, null) })) },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { headers } = await requireStaff(request, ["admin", "moderator"]);
  const { supabase } = await getHeaderUser(request);
  const form = await request.formData();
  const { error } = await supabase.rpc("staff_decide_video", {
    target: String(form.get("id") ?? ""), decision: String(form.get("intent") ?? ""), reason: String(form.get("reason") ?? ""),
  });
  if (error) return data({ error: adminErrorText(error.message), ok: null }, { status: 400, headers });
  return data({ error: null, ok: "Done." }, { headers });
}

export default function AdminVideos({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, roles, reports } = loaderData;
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <AdminShell roles={roles} active="/admin/videos" title="Reported videos">
        <p className="mt-2 max-w-3xl text-slate-600">Store videos that buyers reported. Watch the video, then remove it (the seller is told why) or keep it.</p>
        {actionData?.error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{actionData.error}</p>}
        {actionData?.ok && <p role="status" className="mt-4 rounded-xl bg-green-50 p-3 text-sm text-green-800">✅ {actionData.ok}</p>}
        {reports.length === 0 && <p className="mt-6 text-sm text-slate-500">No reported videos. 🎉</p>}
        <ul className="mt-6 space-y-4">
          {reports.map((r) => (
            <li key={r.video_id} className="grid gap-4 rounded-2xl bg-white p-4 ring-1 ring-brand-100 sm:grid-cols-[10rem_1fr]">
              <a href={`/watch/${r.video_id}`} target="_blank" rel="noreferrer" className="block aspect-[3/4] overflow-hidden rounded-xl bg-brand-950">
                {r.thumb ? <img src={r.thumb} alt="" className="h-full w-full object-cover" /> : <span className="flex h-full items-center justify-center text-3xl text-white">▶</span>}
              </a>
              <div className="space-y-1 text-sm">
                <p className="font-semibold text-ink">{r.title}</p>
                <p><a href={`/store/${r.store_slug}`} className="text-brand-700 underline">{r.store_name}</a> · {r.platform}</p>
                <p className="text-red-800">🚩 {r.reports} report(s): {r.reasons.join(", ")} · since {formatDateTime(r.first_reported)}</p>
                {r.details.map((d, i) => <p key={i} className="text-slate-600">“{d}”</p>)}
                <div className="flex flex-wrap gap-2 pt-2">
                  <ReasonAction intent="remove" id={r.video_id} label="Remove video" danger placeholder="Reason shown to the seller" />
                  <ReasonAction intent="dismiss" id={r.video_id} label="Keep (dismiss reports)" placeholder="Why it's fine" />
                </div>
              </div>
            </li>
          ))}
        </ul>
      </AdminShell>
    </div>
  );
}
