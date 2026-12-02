import { data } from "react-router";
import type { Route } from "./+types/admin.reviews";
import { SiteHeader } from "../components/SiteHeader";
import { AdminShell, ReasonAction } from "../components/AdminShell";
import { getHeaderUser } from "../modules/auth/session.server";
import { adminErrorText, requireStaff } from "../modules/admin/admin.server";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Reviews — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

type ReviewRow = {
  id: string; rating: number; comment: string | null; reviewer_name: string; status: "published" | "hidden"; created_at: string;
  hidden_reason: string | null; store_name: string; store_slug: string; listing_title: string | null; open_reports: number; report_reasons: string[];
};
const UUID = /^[0-9a-f-]{36}$/i;
const FILTERS = [
  { key: "reported", label: "Reported" },
  { key: "low", label: "1–2 stars" },
  { key: "hidden", label: "Hidden" },
  { key: "all", label: "All" },
] as const;
const REASON: Record<string, string> = {
  fake: "Fake", offensive: "Offensive", personal_info: "Personal info", not_about_product: "Off-topic", other: "Other",
};

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin", "moderator"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const raw = new URL(request.url).searchParams.get("show") ?? "reported";
  const show = FILTERS.some((f) => f.key === raw) ? raw : "reported";
  const { data: reviews } = await supabase.rpc("admin_list_reviews", { only_filter: show, max_rows: 100 });
  return data(
    { headerUser, roles, show, reviews: (reviews as ReviewRow[] | null) ?? [] },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireStaff(request, ["admin", "moderator"]);
  const form = await request.formData();
  const intent = form.get("intent");
  const id = String(form.get("id") ?? "");
  if (!UUID.test(id) || (intent !== "hide" && intent !== "keep")) return data({ ok: false, message: "Unknown action." }, { status: 400, headers });
  const { error } = await supabase.rpc("admin_set_review_hidden", {
    target_review: id,
    hide: intent === "hide",
    reason: String(form.get("reason") ?? "").slice(0, 1000),
  });
  if (error) return data({ ok: false, message: adminErrorText(error.message) }, { status: 400, headers });
  return data({ ok: true, message: intent === "hide" ? "Review hidden — ratings updated and the author was told why." : "Review kept / published. Reports closed." }, { headers });
}

function Stars({ n }: { n: number }) {
  return <span aria-label={`${n} of 5 stars`} className="text-gold-500">{"★".repeat(n)}<span className="text-slate-300">{"★".repeat(5 - n)}</span></span>;
}

export default function AdminReviews({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, roles, show, reviews } = loaderData;
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <AdminShell roles={roles} active="/admin/reviews" title="Reviews">
        <nav aria-label="Review filter" className="mt-4 flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <a key={f.key} href={`/admin/reviews?show=${f.key}`} aria-current={show === f.key ? "page" : undefined}
              className={`rounded-full px-4 py-1.5 text-sm font-semibold ${show === f.key ? "bg-ink text-white" : "bg-white text-slate-700 ring-1 ring-brand-100"}`}>
              {f.label}
            </a>
          ))}
        </nav>
        {actionData?.message && (
          <p role={actionData.ok ? "status" : "alert"} className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{actionData.message}</p>
        )}
        <p className="mt-3 text-xs text-slate-500">Hide only reviews that break the rules (insults, personal information, fake, off-topic). A low rating alone is not a reason.</p>

        {reviews.length === 0 ? (
          <p className="mt-4 rounded-2xl border border-dashed border-brand-200 bg-white p-8 text-center text-sm text-slate-600">{show === "reported" ? "🎉 No reported reviews." : "Nothing here."}</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {reviews.map((r) => (
              <li key={r.id} className={`rounded-2xl bg-white p-5 ring-1 ${r.status === "hidden" ? "ring-slate-200" : "ring-brand-100"}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-sm">
                      <Stars n={r.rating} />
                      <strong className="text-ink">{r.reviewer_name}</strong>
                      <span className="text-slate-500">on {r.listing_title ?? "a removed listing"} · <a href={`/store/${r.store_slug}`} className="text-brand-700 hover:underline">{r.store_name}</a></span>
                      {r.status === "hidden" && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">Hidden</span>}
                    </p>
                    {r.comment && <p className="mt-2 whitespace-pre-line break-words text-sm text-slate-800">{r.comment}</p>}
                    <p className="mt-2 text-xs text-slate-500">
                      {formatDateTime(r.created_at)}
                      {r.open_reports > 0 && (
                        <strong className="ml-2 text-red-700">⚑ {r.open_reports} report{r.open_reports === 1 ? "" : "s"}: {r.report_reasons.map((x) => REASON[x] ?? x).join(", ")}</strong>
                      )}
                    </p>
                    {r.hidden_reason && <p className="mt-1 text-xs text-slate-600">Hidden because: {r.hidden_reason}</p>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {r.status === "published" ? (
                      <>
                        {r.open_reports > 0 && <ReasonAction intent="keep" id={r.id} label="Keep" placeholder="Why it follows the rules (internal)" />}
                        <ReasonAction intent="hide" id={r.id} label="Hide" danger placeholder="Which rule it broke (sent to the author)" />
                      </>
                    ) : (
                      <ReasonAction intent="keep" id={r.id} label="Publish again" placeholder="Why it can be shown again" />
                    )}
                  </div>
                </div>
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
