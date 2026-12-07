import { data, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/seller.listings.edit";
import { pingListing } from "../modules/seo/seo.server";
import { SiteHeader } from "../components/SiteHeader";
import { ListingForm } from "../components/ListingForm";
import { requireUser } from "../modules/auth/session.server";
import {
  getCategoryOptions,
  listingErrorMessage,
  requireMyStore,
  SELLER_LISTING_COLUMNS,
  type SellerListingRow,
} from "../modules/catalog/seller-listings.server";
import { readListingForm, readStatusIntent, type ListingFormErrors } from "../modules/catalog/listing-form";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Edit listing — Marzeneb" }, { name: "robots", content: "noindex" }];
}

const UUID = /^[0-9a-f-]{36}$/i;

async function loadOwnListing(supabase: Parameters<typeof requireMyStore>[0], storeId: string, id: string, headers: Headers) {
  if (!UUID.test(id)) throw new Response("Not found", { status: 404, headers });
  const { data: row } = await supabase
    .from("listings")
    .select(SELLER_LISTING_COLUMNS)
    .eq("id", id)
    .eq("store_id", storeId)
    .maybeSingle();
  const listing = row as unknown as SellerListingRow | null;
  if (!listing || listing.status === "removed") throw new Response("Not found", { status: 404, headers });
  return listing;
}

export async function loader({ request, params }: Route.LoaderArgs) {
  const { user, supabase, headers } = await requireUser(request);
  const store = await requireMyStore(supabase, user.id, headers);
  const listing = await loadOwnListing(supabase, store.id, params.id, headers);
  const [{ data: profile }, categories, { count: photos }] = await Promise.all([
    supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle(),
    getCategoryOptions(supabase, listing.department),
    supabase.from("listing_images").select("id", { count: "exact", head: true }).eq("listing_id", listing.id),
  ]);
  return data(
    // The form shows the seller's waiting changes (if any), not the approved live version
    { displayName: profile?.display_name ?? user.email ?? "Seller", listing: { ...listing, ...(listing.pending_changes ?? {}) } as SellerListingRow, categories, storeSlug: store.slug, photos: photos ?? 0 },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request, params }: Route.ActionArgs) {
  const { user, supabase, headers } = await requireUser(request);
  const store = await requireMyStore(supabase, user.id, headers);
  const listing = await loadOwnListing(supabase, store.id, params.id, headers);

  const form = await request.formData();
  const status = readStatusIntent(form) ?? listing.status;
  const { values, errors } = readListingForm(form, listing.department);
  if (Object.keys(errors).length) return data({ errors }, { status: 400, headers });

  const { error } = await supabase
    .from("listings")
    .update({ ...values, status })
    .eq("id", listing.id)
    .eq("store_id", store.id);
  if (error) return data({ errors: { form: listingErrorMessage(error.message) } as ListingFormErrors }, { status: 400, headers });

  if (status === "active" || listing.status === "active") await pingListing(request, supabase, listing.id); // tell search engines

  // Digital products: changes and publishing go through Marzeneb's review
  if (listing.department === "digital") {
    const { data: after } = await supabase.from("listings").select("review_status, submitted_at, pending_changes").eq("id", listing.id).maybeSingle();
    if (after && (after.submitted_at || after.pending_changes)) throw redirect("/seller/listings?saved=review", { headers });
  }
  throw redirect(`/seller/listings?saved=${status}`, { headers });
}

export default function EditListing({ loaderData, actionData }: Route.ComponentProps) {
  const { displayName, listing, categories } = loaderData;
  const navigation = useNavigation();

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={{ displayName }} />
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-12">
        <a href="/seller/listings" className="text-sm font-semibold text-brand-700">
          ← Your listings
        </a>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-3xl font-bold text-ink">Edit listing</h1>
          <div className="flex gap-2">
            {listing.department === "digital" && (
              <a
                href={`/seller/listings/${listing.id}/files`}
                className="rounded-full border border-brand-700 px-5 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50"
              >
                📁 Files
              </a>
            )}
            <a
              href={`/seller/listings/${listing.id}/photos`}
              className="rounded-full border border-brand-700 px-5 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50"
            >
              📷 Photos
            </a>
          </div>
        {listing.department === "digital" && (
          <div className="mt-4 rounded-xl bg-gold-50 p-4 text-sm text-gold-900">
            {listing.review_status === "rejected" && listing.review_note && <p className="mb-2 font-semibold text-red-800">Marzeneb asked for changes: “{listing.review_note}”</p>}
            {listing.pending_changes && <p className="mb-2">⏳ Your last changes are waiting for review. Buyers still see the approved version. Saving again replaces the waiting changes.</p>}
            <p>🔎 Digital products are checked by Marzeneb before they go live. Any change (title, description, category, price, photos or files) is also checked; the approved version stays on sale meanwhile. Pausing doesn't need a check.</p>
          </div>
        )}
        </div>
        <div className="mt-8 rounded-2xl border border-brand-100 bg-white p-6 sm:p-8">
          <ListingForm
            department={listing.department}
            categories={categories}
            defaults={listing}
            errors={actionData?.errors}
            busy={navigation.state === "submitting"}
            editing
            seo={{ storeSlug: loaderData.storeSlug, listingSlug: listing.slug, photos: listing.department === "digital" ? undefined : loaderData.photos }}
          />
        </div>
      </main>
    </div>
  );
}
