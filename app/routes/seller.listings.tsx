import { data, Form, useSearchParams } from "react-router";
import type { Route } from "./+types/seller.listings";
import { pingListing } from "../modules/seo/seo.server";
import { SiteHeader } from "../components/SiteHeader";
import { requireUser } from "../modules/auth/session.server";
import {
  requireMyStore,
  SELLER_LISTING_COLUMNS,
  type SellerListingRow,
} from "../modules/catalog/seller-listings.server";
import { reviewBadge } from "../modules/catalog/review-badge";
import { DEPARTMENT_INFO, readStatusIntent } from "../modules/catalog/listing-form";
import { formatMoney } from "../lib/money";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Your listings — Marzeneb" }, { name: "robots", content: "noindex" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { user, supabase, headers } = await requireUser(request);
  const store = await requireMyStore(supabase, user.id, headers);
  const [{ data: profile }, { data: rows }] = await Promise.all([
    supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle(),
    supabase
      .from("listings")
      .select(SELLER_LISTING_COLUMNS)
      .eq("store_id", store.id)
      .order("updated_at", { ascending: false }),
  ]);
  return data(
    {
      displayName: profile?.display_name ?? user.email ?? "Seller",
      store: { name: store.name, slug: store.slug },
      listings: (rows as unknown as SellerListingRow[] | null) ?? [],
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

// Quick actions: publish / pause / move to draft
export async function action({ request }: Route.ActionArgs) {
  const { user, supabase, headers } = await requireUser(request);
  const store = await requireMyStore(supabase, user.id, headers);
  const form = await request.formData();
  const status = readStatusIntent(form);
  const id = String(form.get("id") ?? "");
  if (!status || !id) return data({ message: "Unknown action." }, { status: 400, headers });

  const { data: updated, error } = await supabase
    .from("listings")
    .update({ status })
    .eq("id", id)
    .eq("store_id", store.id)
    .select("id, review_status");
  if (error || !updated?.length) return data({ message: "Couldn't update that listing." }, { status: 400, headers });
  const inReview = status === "active" && updated[0].review_status !== "approved";
  if (!inReview) await pingListing(request, supabase, id); // tell search engines it's live or gone
  return data(
    { message: inReview ? "Sent to Marzeneb for review. It goes live once approved (usually within a day)." : status === "active" ? "Listing is live." : status === "paused" ? "Listing paused." : "Moved to drafts." },
    { headers },
  );
}

const STATUS_STYLE = {
  active: "bg-brand-50 text-brand-800",
  draft: "bg-slate-100 text-slate-700",
  paused: "bg-gold-100 text-gold-900",
  removed: "bg-red-50 text-red-800",
} as const;

const STATUS_LABEL = { active: "Live", draft: "Draft", paused: "Paused", removed: "Removed by Marzeneb" } as const;

export default function SellerListings({ loaderData, actionData }: Route.ComponentProps) {
  const { displayName, store, listings } = loaderData;
  const [params] = useSearchParams();
  const saved = params.get("saved");

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={{ displayName }} />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-12">
        <a href="/seller" className="text-sm font-semibold text-brand-700">
          ← Seller dashboard
        </a>
        <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-ink">Your listings</h1>
            <p className="mt-1 text-slate-600">{store.name}</p>
          </div>
          <a
            href="/seller/listings/new"
            className="rounded-full bg-gold-400 px-6 py-2.5 font-semibold text-ink hover:bg-gold-300"
          >
            + Add listing
          </a>
        </div>

        {(actionData?.message || saved) && (
          <p role="status" className="mt-6 rounded-xl bg-brand-50 p-4 text-sm text-brand-800">
            {actionData?.message ?? (saved === "active" ? "🎉 Your listing is live!" : saved === "review" ? "⏳ Sent to Marzeneb for review. Digital products go live once approved; until then buyers see the approved version (if any)." : "Saved.")}
          </p>
        )}

        {listings.length === 0 ? (
          <div className="mt-8 rounded-2xl border border-dashed border-brand-200 bg-white p-10 text-center">
            <p className="font-semibold text-ink">No listings yet</p>
            <p className="mt-1 text-sm text-slate-600">Add your first product or service. It's free.</p>
          </div>
        ) : (
          <ul className="mt-8 divide-y divide-brand-100 overflow-hidden rounded-2xl border border-brand-100 bg-white">
            {listings.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center gap-4 p-4">
                <span aria-hidden="true" className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-50 text-2xl">
                  {DEPARTMENT_INFO[l.department].icon}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-ink">{l.title}</p>
                  <p className="text-sm text-slate-600">
                    {formatMoney({ amountMinor: l.price_minor, currency: l.currency })}
                    {l.categories?.name ? ` · ${l.categories.name}` : ""}
                    {l.department === "physical" ? ` · ${l.stock_quantity} in stock` : ""}
                  </p>
                </div>
                {(() => {
                  const r = reviewBadge(l);
                  return r ? (
                    <span className={`rounded-full px-3 py-1 text-xs font-bold ${r.className}`} title={r.note ?? undefined}>{r.label}</span>
                  ) : null;
                })()}
                <span className={`rounded-full px-3 py-1 text-xs font-bold ${STATUS_STYLE[l.status]}`}>
                  {STATUS_LABEL[l.status]}
                </span>
                {l.status !== "removed" && (
                  <div className="flex items-center gap-2">
                    <a
                      href={`/seller/listings/${l.id}`}
                      className="rounded-full border border-brand-200 px-4 py-1.5 text-sm font-semibold text-brand-700 hover:bg-brand-50"
                    >
                      Edit
                    </a>
                    <a
                      href={`/seller/listings/${l.id}/photos`}
                      aria-label={`Photos for ${l.title}`}
                      className="rounded-full border border-brand-200 px-3 py-1.5 text-sm hover:bg-brand-50"
                    >
                      📷
                    </a>
                    {l.department === "digital" && (
                      <a
                        href={`/seller/listings/${l.id}/files`}
                        aria-label={`Download files for ${l.title}`}
                        className="rounded-full border border-brand-200 px-3 py-1.5 text-sm hover:bg-brand-50"
                      >
                        📁
                      </a>
                    )}
                    <Form method="post">
                      <input type="hidden" name="id" value={l.id} />
                      {l.status === "active" ? (
                        <button name="intent" value="pause" className="rounded-full px-4 py-1.5 text-sm font-semibold text-slate-600 hover:bg-cream">
                          Pause
                        </button>
                      ) : (
                        <button name="intent" value="publish" className="rounded-full bg-brand-700 px-4 py-1.5 text-sm font-semibold text-white hover:bg-brand-600">
                          Publish
                        </button>
                      )}
                    </Form>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        <a href={`/store/${store.slug}`} className="mt-6 inline-block text-sm font-semibold text-brand-700">
          View your public store →
        </a>
      </main>
    </div>
  );
}
