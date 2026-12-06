import { data, Form, useNavigation, useSearchParams } from "react-router";
import type { Route } from "./+types/seller.listings.photos";
import { SiteHeader } from "../components/SiteHeader";
import { PhotoUploader } from "../components/PhotoUploader";
import { requireUser } from "../modules/auth/session.server";
import { requireMyStore } from "../modules/catalog/seller-listings.server";
import {
  deleteListingPhoto,
  getListingImages,
  makeCoverPhoto,
  MAX_PHOTOS,
  uploadListingPhotos,
} from "../modules/catalog/images.server";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Listing photos — Marzeneb" }, { name: "robots", content: "noindex" }];
}

const UUID = /^[0-9a-f-]{36}$/i;

async function loadOwnListing(request: Request, id: string) {
  const session = await requireUser(request);
  const store = await requireMyStore(session.supabase, session.user.id, session.headers);
  if (!UUID.test(id)) throw new Response("Not found", { status: 404, headers: session.headers });
  const { data: listing } = await session.supabase
    .from("listings")
    .select("id, slug, title, status, department")
    .eq("id", id)
    .eq("store_id", store.id)
    .maybeSingle();
  if (!listing || listing.status === "removed") throw new Response("Not found", { status: 404, headers: session.headers });
  return { ...session, store, listing };
}

export async function loader({ request, params }: Route.LoaderArgs) {
  const { user, supabase, headers, store, listing } = await loadOwnListing(request, params.id);
  const [{ data: profile }, images] = await Promise.all([
    supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle(),
    getListingImages(supabase, listing.id),
  ]);
  return data(
    {
      displayName: profile?.display_name ?? user.email ?? "Seller",
      listing: { id: listing.id as string, title: listing.title as string, status: listing.status as string, department: listing.department as string },
      publicHref: `/store/${store.slug}/${listing.slug}`,
      images,
      maxPhotos: MAX_PHOTOS,
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request, params }: Route.ActionArgs) {
  const { supabase, headers, store, listing } = await loadOwnListing(request, params.id);
  const form = await request.formData();
  const intent = form.get("intent");

  if (intent === "upload") {
    const result = await uploadListingPhotos(supabase, { storeId: store.id, listingId: listing.id as string, form });
    const message = result.error
      ? result.added > 0
        ? `${result.added} photo(s) added. ${result.error}`
        : result.error
      : `${result.added} photo${result.added === 1 ? "" : "s"} added.`;
    return data({ ok: !result.error, message }, { status: result.error && result.added === 0 ? 400 : 200, headers });
  }

  const imageId = String(form.get("imageId") ?? "");
  if (intent === "delete" && UUID.test(imageId)) {
    const ok = await deleteListingPhoto(supabase, listing.id as string, imageId);
    return data({ ok, message: ok ? "Photo deleted." : "Couldn't delete that photo." }, { headers });
  }
  if (intent === "cover" && UUID.test(imageId)) {
    const ok = await makeCoverPhoto(supabase, listing.id as string, imageId);
    return data({ ok, message: ok ? "Cover photo updated." : "Couldn't update the cover." }, { headers });
  }
  return data({ ok: false, message: "Unknown action." }, { status: 400, headers });
}

export default function ListingPhotos({ loaderData, actionData }: Route.ComponentProps) {
  const { displayName, listing, publicHref, images, maxPhotos } = loaderData;
  const navigation = useNavigation();
  const [params] = useSearchParams();
  const busyId = navigation.state !== "idle" ? navigation.formData?.get("imageId") : null;

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={{ displayName }} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-12">
        <a href="/seller/listings" className="text-sm font-semibold text-brand-700">
          ← Your listings
        </a>
        <h1 className="mt-4 text-3xl font-bold text-ink">Photos</h1>
        {listing.department === "digital" && (
          <p className="mt-2 rounded-xl bg-gold-50 p-3 text-sm text-gold-900">🔎 Marzeneb checks every new photo of a digital product before buyers can see it. Your approved photos stay visible meanwhile.</p>
        )}
        <p className="mt-1 text-slate-600">{listing.title}</p>

        {params.get("new") === "1" && !actionData && (
          <p className="mt-6 rounded-xl bg-brand-50 p-4 text-sm text-brand-800">
            ✅ Listing saved. Now add photos. Listings with clear photos sell much better.
          </p>
        )}
        {actionData?.message && (
          <p
            role="status"
            className={`mt-6 rounded-xl p-4 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}
          >
            {actionData.message}
          </p>
        )}

        <section className="mt-8">
          <PhotoUploader remaining={maxPhotos - images.length} />
        </section>

        {images.length > 0 && (
          <section className="mt-8">
            <h2 className="font-semibold text-ink">
              Your photos ({images.length}/{maxPhotos})
            </h2>
            <ul className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3">
              {images.map((img, i) => (
                <li
                  key={img.id}
                  className={`overflow-hidden rounded-2xl border bg-white ${i === 0 ? "border-gold-400" : "border-brand-100"} ${
                    busyId === img.id ? "opacity-50" : ""
                  }`}
                >
                  <div className="relative aspect-square">
                    <img src={img.thumbUrl} alt={`Photo ${i + 1}`} loading="lazy" className="h-full w-full object-cover" />
                    {i === 0 && (
                      <span className="absolute left-2 top-2 rounded-full bg-gold-400 px-2 py-0.5 text-xs font-bold text-ink">
                        Cover
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2 p-2">
                    {i !== 0 ? (
                      <Form method="post">
                        <input type="hidden" name="imageId" value={img.id} />
                        <button name="intent" value="cover" className="rounded-full px-3 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50">
                          Make cover
                        </button>
                      </Form>
                    ) : (
                      <span className="px-3 py-1 text-xs text-slate-500">Shown on cards</span>
                    )}
                    <Form
                      method="post"
                      onSubmit={(e) => {
                        if (!confirm("Delete this photo?")) e.preventDefault();
                      }}
                    >
                      <input type="hidden" name="imageId" value={img.id} />
                      <button name="intent" value="delete" className="rounded-full px-3 py-1 text-xs font-semibold text-red-700 hover:bg-red-50">
                        Delete
                      </button>
                    </Form>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="mt-8 rounded-2xl bg-cream p-5 text-sm text-slate-700">
          <p className="font-semibold text-ink">📸 Photo tips</p>
          <ul className="mt-2 list-inside list-disc space-y-1">
            <li>Use daylight and a plain background.</li>
            <li>Show the real item, from the front, back and sides.</li>
            <li>No phone numbers, prices or contact details in photos.</li>
          </ul>
        </section>

        <div className="mt-8 flex flex-wrap gap-3">
          <a href="/seller/listings" className="rounded-full bg-brand-700 px-6 py-2.5 font-semibold text-white hover:bg-brand-600">
            Done
          </a>
          <a href={`/seller/listings/${listing.id}`} className="rounded-full border border-brand-700 px-6 py-2.5 font-semibold text-brand-700 hover:bg-brand-50">
            Edit details
          </a>
          <a href={publicHref} className="rounded-full px-6 py-2.5 font-semibold text-brand-700 hover:bg-brand-50">
            {listing.status === "active" ? "View listing" : "Preview listing"}
          </a>
        </div>
      </main>
    </div>
  );
}
