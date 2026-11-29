import { data } from "react-router";
import type { Route } from "./+types/store";
import { SiteHeader } from "../components/SiteHeader";
import { SiteFooter } from "../components/SiteFooter";
import { VerifiedBadge } from "../components/VerifiedBadge";
import { ProductCard } from "../components/ProductCard";
import { ServiceCard } from "../components/ServiceCard";
import { getHeaderUser } from "../modules/auth/session.server";
import { getStoreBySlug } from "../modules/catalog/stores.server";
import { storeInitials } from "../modules/catalog/store-utils";
import { getActiveStoreListings, toProductSummary, toServiceSummary } from "../modules/catalog/listings.server";

export function meta({ loaderData }: Route.MetaArgs) {
  if (!loaderData) return [{ title: "Store not found — Merkeb" }];
  const { store } = loaderData;
  return [
    { title: `${store.name} — Merkeb` },
    { name: "description", content: store.tagline ?? `Shop ${store.name} on Merkeb.` },
  ];
}

export async function loader({ request, params }: Route.LoaderArgs) {
  const { supabase, headers, headerUser, user } = await getHeaderUser(request);
  const store = await getStoreBySlug(supabase, params.slug);
  if (!store) throw new Response("Store not found", { status: 404, headers });

  const listings = await getActiveStoreListings(supabase, store.id);
  const info = {
    name: store.name,
    slug: store.slug,
    verified: store.verification_status === "verified",
    city: store.city,
    initials: storeInitials(store.name),
  };

  const { data: owner } = user
    ? await supabase.from("stores").select("id").eq("id", store.id).eq("owner_id", user.id).maybeSingle()
    : { data: null };

  return data(
    {
      headerUser,
      store,
      isOwner: Boolean(owner),
      products: listings.filter((l) => l.department !== "service").map((l) => toProductSummary(l, info)),
      services: listings.filter((l) => l.department === "service").map((l) => toServiceSummary(l, info)),
    },
    { headers },
  );
}

export default function StorePage({ loaderData }: Route.ComponentProps) {
  const { headerUser, store, isOwner, products, services } = loaderData;
  const verified = store.verification_status === "verified";
  const since = new Date(store.created_at).toLocaleDateString("en", { month: "long", year: "numeric" });
  const empty = products.length === 0 && services.length === 0;

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="flex-1">
        {/* Banner */}
        <section className="bg-brand-700">
          <div className="mx-auto h-28 max-w-6xl bg-[radial-gradient(circle_at_85%_30%,#d4a01740,transparent_55%)] sm:h-36" />
        </section>

        <section className="mx-auto max-w-6xl px-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex items-end gap-4">
              <span className="-mt-10 flex h-20 w-20 items-center justify-center rounded-2xl border-4 border-white bg-gold-400 text-2xl font-bold text-ink">
                {storeInitials(store.name)}
              </span>
              <div className="pb-1">
                <h1 className="flex items-center gap-1 text-2xl font-bold text-ink sm:text-3xl">
                  {store.name}
                  {verified && <VerifiedBadge />}
                </h1>
                <p className="text-sm text-slate-600">
                  {store.city ? `${store.city} · ` : ""}On Merkeb since {since}
                </p>
              </div>
            </div>
            {isOwner && (
              <a
                href="/seller/store"
                className="rounded-full border border-brand-700 px-5 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50"
              >
                Edit store
              </a>
            )}
          </div>

          {store.tagline && <p className="mt-6 text-lg font-medium text-ink">{store.tagline}</p>}
          {store.description && (
            <p className="mt-2 max-w-3xl whitespace-pre-line text-slate-600">{store.description}</p>
          )}
        </section>

        <section className="mx-auto max-w-6xl px-4 py-12">
          {empty && (
            <div className="rounded-2xl border border-dashed border-brand-200 bg-white p-10 text-center">
              <p className="font-semibold text-ink">No listings yet</p>
              <p className="mt-1 text-sm text-slate-600">
                {isOwner ? "Add your first listing from the seller dashboard." : "Check back soon."}
              </p>
            </div>
          )}

          {products.length > 0 && (
            <>
              <h2 className="text-2xl font-bold text-ink">Products</h2>
              <div className="mt-6 grid grid-cols-2 gap-4 sm:gap-6 lg:grid-cols-4">
                {products.map((p) => (
                  <ProductCard key={p.slug} product={p} />
                ))}
              </div>
            </>
          )}

          {services.length > 0 && (
            <>
              <h2 className="mt-12 text-2xl font-bold text-ink">Services</h2>
              <div className="mt-6 grid gap-6 md:grid-cols-3">
                {services.map((s) => (
                  <ServiceCard key={s.slug} service={s} />
                ))}
              </div>
            </>
          )}
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}

export function ErrorBoundary() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <p className="text-5xl" aria-hidden="true">🧭</p>
      <h1 className="mt-4 text-2xl font-bold text-ink">Store not found</h1>
      <p className="mt-2 text-slate-600">This store doesn't exist or isn't available right now.</p>
      <a href="/" className="mt-6 font-semibold text-brand-700">
        ← Back to Merkeb
      </a>
    </div>
  );
}
