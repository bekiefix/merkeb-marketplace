import { data, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/seller.listings.edit";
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
  const [{ data: profile }, categories] = await Promise.all([
    supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle(),
    getCategoryOptions(supabase, listing.department),
  ]);
  return data(
    { displayName: profile?.display_name ?? user.email ?? "Seller", listing, categories, storeSlug: store.slug },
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
        </div>
        <div className="mt-8 rounded-2xl border border-brand-100 bg-white p-6 sm:p-8">
          <ListingForm
            department={listing.department}
            categories={categories}
            defaults={listing}
            errors={actionData?.errors}
            busy={navigation.state === "submitting"}
            editing
          />
        </div>
      </main>
    </div>
  );
}
