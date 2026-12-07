import { data, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/seller.listings.new";
import { pingListing } from "../modules/seo/seo.server";
import { SiteHeader } from "../components/SiteHeader";
import { ListingForm } from "../components/ListingForm";
import { requireUser } from "../modules/auth/session.server";
import { getCategoryOptions, listingErrorMessage, requireMyStore } from "../modules/catalog/seller-listings.server";
import {
  DEPARTMENT_INFO,
  DEPARTMENTS,
  makeListingSlug,
  readListingForm,
  readStatusIntent,
  type Department,
  type ListingFormErrors,
} from "../modules/catalog/listing-form";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Add a listing — Marzeneb" }, { name: "robots", content: "noindex" }];
}

function readDepartment(url: URL): Department | null {
  const d = url.searchParams.get("department");
  return DEPARTMENTS.includes(d as Department) ? (d as Department) : null;
}

export async function loader({ request }: Route.LoaderArgs) {
  const { user, supabase, headers } = await requireUser(request);
  const store = await requireMyStore(supabase, user.id, headers);
  const department = readDepartment(new URL(request.url));
  const [{ data: profile }, categories] = await Promise.all([
    supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle(),
    department ? getCategoryOptions(supabase, department) : Promise.resolve([]),
  ]);
  return data(
    { displayName: profile?.display_name ?? user.email ?? "Seller", department, categories, storeSlug: store.slug },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { user, supabase, headers } = await requireUser(request);
  const store = await requireMyStore(supabase, user.id, headers);
  const department = readDepartment(new URL(request.url));
  if (!department) return data({ errors: { form: "Choose a listing type first." } as ListingFormErrors }, { status: 400, headers });

  const form = await request.formData();
  const status = readStatusIntent(form) ?? "draft";
  const { values, errors } = readListingForm(form, department);
  if (Object.keys(errors).length) return data({ errors }, { status: 400, headers });

  // Try a couple of times in the rare case the random web address is taken.
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: created, error } = await supabase
      .from("listings")
      .insert({
        ...values,
        store_id: store.id,
        department,
        status: status === "paused" ? "draft" : status,
        slug: makeListingSlug(values.title),
      })
      .select("id")
      .single();
    // Next step: digital → upload the file; others → add photos
    if (!error && created) {
      if (status === "active") await pingListing(request, supabase, created.id); // tell search engines
      const next = department === "digital" ? "files" : "photos";
      throw redirect(`/seller/listings/${created.id}/${next}?new=1`, { headers });
    }
    if (!error.message.includes("listings_store_id_slug_key")) {
      return data({ errors: { form: listingErrorMessage(error.message) } as ListingFormErrors }, { status: 400, headers });
    }
  }
  return data({ errors: { form: "Please try again." } as ListingFormErrors }, { status: 400, headers });
}

export default function NewListing({ loaderData, actionData }: Route.ComponentProps) {
  const { displayName, department, categories } = loaderData;
  const navigation = useNavigation();

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={{ displayName }} />
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-12">
        <a href="/seller/listings" className="text-sm font-semibold text-brand-700">
          ← Your listings
        </a>
        <h1 className="mt-4 text-3xl font-bold text-ink">Add a listing</h1>

        {!department ? (
          <>
            <p className="mt-1 text-slate-600">What are you selling?</p>
            <div className="mt-8 grid gap-4">
              {DEPARTMENTS.map((d) => (
                <a
                  key={d}
                  href={`/seller/listings/new?department=${d}`}
                  className="flex items-center gap-4 rounded-2xl border border-brand-100 bg-white p-5 transition hover:-translate-y-0.5 hover:border-gold-300 hover:shadow-md"
                >
                  <span aria-hidden="true" className="flex h-14 w-14 items-center justify-center rounded-xl bg-brand-50 text-3xl">
                    {DEPARTMENT_INFO[d].icon}
                  </span>
                  <span>
                    <span className="block font-semibold text-ink">{DEPARTMENT_INFO[d].label}</span>
                    <span className="block text-sm text-slate-600">{DEPARTMENT_INFO[d].help}</span>
                  </span>
                </a>
              ))}
            </div>
          </>
        ) : (
          <div className="mt-8 rounded-2xl border border-brand-100 bg-white p-6 sm:p-8">
            <ListingForm
              department={department}
              categories={categories}
              errors={actionData?.errors}
              busy={navigation.state === "submitting"}
              seo={{ storeSlug: loaderData.storeSlug }}
            />
          </div>
        )}
      </main>
    </div>
  );
}
