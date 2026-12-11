import { data } from "react-router";
import type { Route } from "./+types/admin.posts";
import { AdminShell, ReasonAction } from "../components/AdminShell";
import { getHeaderUser } from "../modules/auth/session.server";
import { adminErrorText, requireStaff } from "../modules/admin/admin.server";
import { postImageUrl } from "../modules/social/posts.server";
import { UUID_RE } from "../modules/social/posts";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Feed posts — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

type Row = {
  id: string; body: string; image_paths: string[]; status: string; hidden_reason: string | null; created_at: string;
  author_id: string; author_name: string; open_reports: number | string; reasons: string[]; details: string[];
};
const FILTERS = [["reported", "Reported"], ["hidden", "Hidden"], ["recent", "All recent"]] as const;
const REASON: Record<string, string> = { spam: "Spam", scam: "Scam / fake", abuse: "Offensive", prohibited_item: "Not allowed", other: "Other" };

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin", "moderator"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const raw = new URL(request.url).searchParams.get("show") ?? "reported";
  const show = FILTERS.some(([k]) => k === raw) ? raw : "reported";
  const { data: rows } = await supabase.rpc("staff_post_reports", { only_filter: show });
  return data(
    {
      headerUser, roles, show,
      rows: ((rows as Row[] | null) ?? []).map((r) => ({ ...r, open_reports: Number(r.open_reports), photos: (r.image_paths ?? []).map(postImageUrl) })),
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireStaff(request, ["admin", "moderator"]);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const id = String(form.get("id") ?? "");
  if (!UUID_RE.test(id) || !["hide", "restore", "dismiss"].includes(intent)) return data({ ok: false, message: "Unknown action." }, { status: 400, headers });
  const { error } = await supabase.rpc("staff_decide_post", { target: id, decision: intent, reason: String(form.get("reason") ?? "").slice(0, 1000) });
  if (error) return data({ ok: false, message: error.message.includes("POST_NOT_FOUND") ? "That post was already deleted." : adminErrorText(error.message) }, { status: 400, headers });
  const message = intent === "hide" ? "Post hidden. The author was told why." : intent === "restore" ? "Post is back in the feed. The author was told." : "Reports dismissed; the post stays.";
  return data({ ok: true, message }, { headers });
}

export default function AdminPosts({ loaderData, actionData }: Route.ComponentProps) {
  const { roles, show, rows } = loaderData;
  return (
    <div className="flex flex-col">
      <AdminShell roles={roles} active="/admin/posts" title="Feed posts">
        <p className="mt-2 max-w-3xl text-sm text-slate-600">Posts go live straight away. People report the ones that break the rules; they are listed here, most reported first. Hiding needs a reason, which the author sees.</p>
        <nav aria-label="Which posts" className="mt-4 flex flex-wrap gap-2">
          {FILTERS.map(([k, label]) => (
            <a key={k} href={`/admin/posts?show=${k}`} aria-current={show === k ? "page" : undefined}
              className={`rounded-full px-4 py-1.5 text-sm font-semibold ${show === k ? "bg-ink text-white" : "bg-white text-slate-700 ring-1 ring-brand-100"}`}>{label}</a>
          ))}
        </nav>
        {actionData?.message && <p role={actionData.ok ? "status" : "alert"} className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{actionData.message}</p>}
        <ul className="mt-4 max-w-4xl space-y-4">
          {rows.length === 0 && <li className="rounded-2xl border border-dashed border-brand-200 bg-white p-8 text-center text-sm text-slate-500">{show === "reported" ? "🎉 No reported posts." : "Nothing here."}</li>}
          {rows.map((r) => (
            <li key={r.id} className="rounded-2xl bg-white p-5 ring-1 ring-brand-100">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-slate-500">
                    <a href={`/u/${r.author_id}`} className="font-semibold text-ink underline">{r.author_name}</a> · {formatDateTime(r.created_at)} · <a href={`/feed/${r.id}`} className="text-brand-700 underline">Open post</a>
                    {r.status === "hidden" && <span className="ms-2 rounded-full bg-slate-200 px-2 py-0.5 font-semibold text-slate-700">Hidden</span>}
                  </p>
                  {r.body && <p className="mt-2 whitespace-pre-line break-words text-sm text-ink">{r.body}</p>}
                  {r.photos.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {r.photos.map((u) => <a key={u} href={u} target="_blank" rel="noopener noreferrer"><img src={u} alt="Post photo" className="h-24 w-24 rounded-lg bg-cream object-cover" /></a>)}
                    </div>
                  )}
                  {r.open_reports > 0 && (
                    <p className="mt-2 text-sm text-red-800">🚩 {r.open_reports} report{r.open_reports === 1 ? "" : "s"}: {r.reasons.map((x) => REASON[x] ?? x).join(", ")}</p>
                  )}
                  {r.details.length > 0 && <p className="text-xs text-slate-600">“{r.details.join("” · “")}”</p>}
                  {r.hidden_reason && <p className="mt-1 text-xs text-slate-600">Hidden because: {r.hidden_reason}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {r.status === "active" && <ReasonAction intent="hide" id={r.id} label="Hide post" danger placeholder="Why (the author sees this)" />}
                  {r.status === "active" && r.open_reports > 0 && <ReasonAction intent="dismiss" id={r.id} label="Keep it" placeholder="Why it's fine (internal)" />}
                  {r.status === "hidden" && <ReasonAction intent="restore" id={r.id} label="Restore" placeholder="Why it can come back (the author sees this)" />}
                </div>
              </div>
              {roles.includes("admin") && r.open_reports > 2 && (
                <p className="mt-2 text-xs text-slate-500">Serious or repeated? Suspend the account in <a href="/admin/users" className="font-semibold text-brand-700">Users</a>.</p>
              )}
            </li>
          ))}
        </ul>
      </AdminShell>
    </div>
  );
}

export function ErrorBoundary() {
  return <div className="p-10 text-center"><h1 className="text-2xl font-bold">Page not found</h1><a href="/" className="mt-4 inline-block text-brand-700">← Home</a></div>;
}
