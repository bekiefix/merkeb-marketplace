import { data, Form, useNavigation } from "react-router";
import type { Route } from "./+types/seller.reviews";
import { SiteHeader } from "../components/SiteHeader";
import { Stars } from "../components/ReviewList";
import { requireUser } from "../modules/auth/session.server";
import { requireMyStore } from "../modules/catalog/seller-listings.server";
import { averageRating } from "../modules/catalog/listings.server";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Reviews — Seller — Marzeneb" }, { name: "robots", content: "noindex" }];
}

type Row = {
  id: string;
  reviewer_name: string;
  rating: number;
  comment: string | null;
  seller_reply: string | null;
  status: "published" | "hidden";
  created_at: string;
  listings: { title: string } | null;
};

export async function loader({ request }: Route.LoaderArgs) {
  const { user, supabase, headers } = await requireUser(request);
  const store = await requireMyStore(supabase, user.id, headers);
  // Row-level security: sellers see all reviews of THEIR store (including hidden ones)
  const [{ data: rows }, { data: profile }] = await Promise.all([
    supabase
      .from("reviews")
      .select("id, reviewer_name, rating, comment, seller_reply, status, created_at, listings(title)")
      .eq("store_id", store.id)
      .order("created_at", { ascending: false })
      .limit(100),
    supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle(),
  ]);
  return data(
    {
      displayName: profile?.display_name ?? user.email ?? "Seller",
      storeName: store.name,
      average: averageRating(store.rating_sum, store.review_count),
      count: store.review_count,
      reviews: (rows as unknown as Row[] | null) ?? [],
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  const form = await request.formData();
  const reviewId = String(form.get("reviewId") ?? "");
  if (form.get("intent") === "report") {
    if (!/^[0-9a-f-]{36}$/i.test(reviewId)) return data({ ok: false, message: "Unknown review." }, { status: 400, headers });
    const { error } = await supabase.rpc("report_review", {
      target_review: reviewId,
      report_reason: String(form.get("reason") ?? ""),
      report_details: String(form.get("details") ?? "").slice(0, 1000) || null,
    });
    const msg = !error
      ? "Thanks — Marzeneb staff will look at this review."
      : error.message.includes("ALREADY_REPORTED")
        ? "You already reported this review."
        : error.message.includes("TOO_MANY_REPORTS")
          ? "You've sent many reports today. Please try again tomorrow."
          : "Couldn't send the report.";
    return data({ ok: !error, message: msg }, { headers });
  }
  const reply = String(form.get("reply") ?? "").slice(0, 1000);
  if (!/^[0-9a-f-]{36}$/i.test(reviewId)) return data({ ok: false, message: "Unknown review." }, { status: 400, headers });
  const { error } = await supabase.rpc("reply_to_review", { target_review: reviewId, reply_text: reply });
  return data(
    { ok: !error, message: error ? "Couldn't save your reply." : reply.trim() ? "Reply published." : "Reply removed." },
    { headers },
  );
}

export default function SellerReviews({ loaderData, actionData }: Route.ComponentProps) {
  const { displayName, storeName, average, count, reviews } = loaderData;
  const busy = useNavigation().state !== "idle";

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={{ displayName }} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        <a href="/seller" className="text-sm font-semibold text-brand-700">← Seller dashboard</a>
        <h1 className="mt-3 text-3xl font-bold text-ink">Reviews</h1>
        <p className="mt-1 flex items-center gap-2 text-slate-600">
          {storeName} · {count > 0 ? <><Stars rating={average} /> <strong className="text-ink">{average.toFixed(1)}</strong> from {count}</> : "no reviews yet"}
        </p>

        {actionData?.message && (
          <p role="status" className={`mt-6 rounded-xl p-4 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>
            {actionData.message}
          </p>
        )}

        <div className="mt-6 rounded-xl bg-cream p-4 text-sm text-slate-700">
          💡 Reply politely and helpfully. Buyers read replies to decide whether to trust your store. You can't change or delete reviews.
        </div>

        {reviews.length === 0 ? (
          <p className="mt-6 rounded-2xl border border-dashed border-brand-200 bg-white p-10 text-center text-slate-600">
            Reviews appear after buyers confirm they received their orders.
          </p>
        ) : (
          <ul className="mt-6 space-y-4">
            {reviews.map((r) => (
              <li key={r.id} className={`rounded-2xl border bg-white p-5 ${r.status === "hidden" ? "border-slate-200 opacity-70" : "border-brand-100"}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Stars rating={r.rating} />
                  <span className="text-xs text-slate-500">{new Date(r.created_at).toLocaleDateString("en")}</span>
                </div>
                <p className="mt-1 text-sm text-slate-600">
                  <strong className="text-ink">{r.reviewer_name}</strong> on <em>{r.listings?.title ?? "a removed listing"}</em>
                  {r.status === "hidden" && <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs">Hidden by Marzeneb</span>}
                </p>
                {r.comment && <p className="mt-2 whitespace-pre-line text-sm text-slate-700">{r.comment}</p>}
                <Form method="post" className="mt-3">
                  <input type="hidden" name="reviewId" value={r.id} />
                  <label htmlFor={`reply-${r.id}`} className="text-xs font-semibold text-slate-600">
                    {r.seller_reply ? "Your public reply" : "Write a public reply"}
                  </label>
                  <textarea
                    id={`reply-${r.id}`}
                    name="reply"
                    rows={2}
                    maxLength={1000}
                    defaultValue={r.seller_reply ?? ""}
                    className="mt-1 w-full rounded-xl border border-brand-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-100"
                  />
                  <button disabled={busy} className="mt-2 rounded-full bg-brand-700 px-4 py-1.5 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-60">
                    {r.seller_reply ? "Update reply" : "Publish reply"}
                  </button>
                </Form>
                {r.status === "published" && (
                  <details className="mt-3">
                    <summary className="cursor-pointer text-xs font-semibold text-slate-500 hover:text-red-700">🚩 Report this review to Marzeneb</summary>
                    <Form method="post" className="mt-2 space-y-2 rounded-xl bg-cream p-3">
                      <input type="hidden" name="intent" value="report" />
                      <input type="hidden" name="reviewId" value={r.id} />
                      <label htmlFor={`reason-${r.id}`} className="sr-only">Reason</label>
                      <select id={`reason-${r.id}`} name="reason" required defaultValue="" className="w-full rounded-xl border border-brand-200 bg-white px-3 py-2 text-sm">
                        <option value="" disabled>Why should Marzeneb check it?</option>
                        <option value="fake">It's fake / not a real buyer experience</option>
                        <option value="offensive">Insults or hate</option>
                        <option value="personal_info">Shares personal information</option>
                        <option value="not_about_product">Not about the product or order</option>
                        <option value="other">Something else</option>
                      </select>
                      <textarea name="details" rows={2} maxLength={1000} placeholder="Details (optional)" className="w-full rounded-xl border border-brand-200 px-3 py-2 text-sm" />
                      <button disabled={busy} className="rounded-full border border-red-300 px-4 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50">Send report</button>
                      <p className="text-[11px] text-slate-500">Bad ratings alone are not a reason to hide a review — Marzeneb only hides reviews that break the rules.</p>
                    </Form>
                  </details>
                )}
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
