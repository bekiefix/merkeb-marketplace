import { data } from "react-router";
import { useLocale, useT } from "../i18n/useT";
import { formatDate } from "../lib/format";
import type { Route } from "./+types/store";
import { SiteHeader } from "../components/SiteHeader";
import { SiteFooter } from "../components/SiteFooter";
import { VerifiedBadge } from "../components/VerifiedBadge";
import { ListingGrid } from "../components/ListingGrid";
import { VideoTile } from "../components/Videos";
import { SocialLinks } from "../components/SocialLinks";
import { FollowButton } from "../components/VideoSocial";
import { getSocialLinks } from "../modules/stores/social.server";
import { getVideos } from "../modules/videos/videos.server";
import { SortSelect } from "../components/SortSelect";
import { getHeaderUser } from "../modules/auth/session.server";
import { getStoreBySlug } from "../modules/catalog/stores.server";
import { storeInitials } from "../modules/catalog/store-utils";
import { profileImageUrl } from "../modules/profiles/photos.server";
import { ReportPhoto } from "../components/ReportPhoto";
import { averageRating, findListings, getReviews, readSort } from "../modules/catalog/listings.server";
import { ReviewList, Stars } from "../components/ReviewList";
import { breadcrumbLd, seoMeta, siteUrlFrom, storeLd } from "../modules/seo/seo";
import { firstCardImage } from "../modules/seo/card-image";

export function meta({ loaderData, matches }: Route.MetaArgs) {
  if (!loaderData) return [{ title: "Store not found — Marzeneb" }, { name: "robots", content: "noindex" }];
  const { store, average, cards } = loaderData;
  const siteUrl = siteUrlFrom(matches);
  const path = `/store/${store.slug}`;
  const where = store.city ? ` in ${store.city}, Ethiopia` : " in Ethiopia";
  return seoMeta({
    siteUrl,
    path,
    title: `${store.name}${store.city ? ` – ${store.city}` : ""} | Shop on Marzeneb`,
    description: [store.tagline, store.description].filter(Boolean).join(". ") || `Shop ${store.name}${where} on Marzeneb: ${cards.length} products and services, secure checkout and delivery.`,
    image: firstCardImage(cards),
    type: "profile",
    jsonLd: [
      storeLd({ siteUrl, path, name: store.name, description: store.description ?? store.tagline, city: store.city, ratingAverage: average || null, reviewCount: store.review_count }),
      breadcrumbLd(siteUrl, [{ name: "Marzeneb", path: "/" }, { name: store.name, path }]),
    ],
  });
}

export async function loader({ request, params }: Route.LoaderArgs) {
  const { supabase, headers, headerUser, user } = await getHeaderUser(request);
  const store = await getStoreBySlug(supabase, params.slug);
  if (!store) throw new Response("Store not found", { status: 404, headers });

  const url = new URL(request.url);
  const sort = readSort(url);
  const tab = url.searchParams.get("tab") === "videos" ? "videos" : "overview";
  const [cards, owner, reviews, videos, videoCount, socials, followers, following] = await Promise.all([
    findListings(supabase, { storeId: store.id, sort, limit: 60 }),
    user
      ? supabase.from("stores").select("id").eq("id", store.id).eq("owner_id", user.id).maybeSingle()
      : Promise.resolve({ data: null }),
    getReviews(supabase, { storeId: store.id }, 10),
    tab === "videos" ? getVideos(supabase, { storeSlug: store.slug, newest: true, limit: 30, userId: user?.id }) : Promise.resolve([]),
    supabase.from("store_videos").select("id", { count: "exact", head: true }).eq("store_id", store.id).eq("status", "active")
      .then((r) => r.count ?? 0, () => 0),
    getSocialLinks(supabase, [store.id]),
    supabase.from("stores").select("followers").eq("id", store.id).maybeSingle().then((r) => Number((r.data as { followers?: number } | null)?.followers ?? 0), () => 0),
    user
      ? supabase.from("store_follows").select("store_id").eq("store_id", store.id).eq("user_id", user.id).maybeSingle().then((r) => !!r.data, () => false)
      : Promise.resolve(false),
  ]);

  return data(
    {
      headerUser, store, isOwner: Boolean(owner.data), cards, sort, reviews, average: averageRating(store.rating_sum, store.review_count),
      logoUrl: profileImageUrl(store.logo_path), coverUrl: profileImageUrl(store.cover_path), signedIn: Boolean(headerUser),
      tab, videos, videoCount, social: socials[store.id] ?? [], followers, following,
    },
    { headers },
  );
}

export default function StorePage({ loaderData }: Route.ComponentProps) {
  const { headerUser, store, isOwner, cards, sort, reviews, average, logoUrl, coverUrl, signedIn, tab, videos, videoCount, social, followers, following } = loaderData;
  const verified = store.verification_status === "verified";
  const t = useT();
  const locale = useLocale();
  const since = formatDate(store.created_at, locale, { month: "long", year: "numeric" });

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="flex-1">
        <section className="relative bg-brand-700">
          {coverUrl ? (
            <div className="mx-auto h-40 max-w-6xl bg-cover bg-center sm:h-64" style={{ backgroundImage: `url("${coverUrl}")` }} role="img" aria-label={`${store.name} cover`} />
          ) : (
            <div className="mx-auto h-28 max-w-6xl bg-[radial-gradient(circle_at_85%_30%,#d4a01740,transparent_55%)] sm:h-36" />
          )}
          {coverUrl && !isOwner && <ReportPhoto kind="store_cover" target={store.id} signedIn={signedIn} className="absolute bottom-2 end-4 rounded-full bg-white/90 px-2 py-1" />}
        </section>

        <section className="mx-auto max-w-6xl px-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex items-end gap-4">
              {logoUrl ? (
                <img src={logoUrl} alt={`${store.name} logo`} className="-mt-12 h-24 w-24 rounded-2xl border-4 border-white bg-white object-cover shadow-sm" />
              ) : (
                <span className="-mt-10 flex h-20 w-20 items-center justify-center rounded-2xl border-4 border-white bg-gold-400 text-2xl font-bold text-ink">
                  {storeInitials(store.name)}
                </span>
              )}
              <div className="pb-1">
                <h1 className="flex items-center gap-1 text-2xl font-bold text-ink sm:text-3xl">
                  {store.name}
                  {verified && <VerifiedBadge />}
                </h1>
                <p className="text-sm text-slate-600">
                  {store.city ? `${store.city} · ` : ""}{t("store.since", { date: since })}
                </p>
                {!isOwner && <a href={`/u/${store.owner_id}`} className="text-sm font-semibold text-brand-700 hover:underline">👤 {t("profile.owner")}</a>}
                {store.review_count > 0 && (
                  <a href="#store-reviews" className="mt-1 inline-flex items-center gap-1 text-sm text-slate-600">
                    <Stars rating={average} size="text-sm" /> <strong className="text-ink">{average.toFixed(1)}</strong> ({store.review_count})
                  </a>
                )}
              </div>
            </div>
            {isOwner && (
              <div className="flex flex-wrap gap-2">
                <a href="/account/profile" className="rounded-full border border-brand-700 px-5 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50">
                  🖼️ {t("profile.store_photos")}
                </a>
                <a href="/seller/listings/new" className="rounded-full bg-gold-400 px-5 py-2 text-sm font-semibold text-ink hover:bg-gold-300">
                  {t("store.add_listing")}
                </a>
                <a href="/seller/store" className="rounded-full border border-brand-700 px-5 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50">
                  {t("store.edit")}
                </a>
              </div>
            )}
          </div>

          <div className="mt-4">
            <FollowButton storeId={store.id} followers={followers} following={following} signedIn={signedIn} isOwner={isOwner}
              loginHref={`/login?redirectTo=/store/${store.slug}`} />
          </div>
          {logoUrl && !isOwner && <ReportPhoto kind="store_logo" target={store.id} signedIn={signedIn} className="mt-2" />}
          {store.tagline && <p className="mt-6 text-lg font-medium text-ink">{store.tagline}</p>}
          {store.description && <p className="mt-2 max-w-3xl whitespace-pre-line text-slate-600">{store.description}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-x-3">
            <SocialLinks links={social} storeName={store.name} storeSlug={store.slug} />
            {isOwner && <a href="/seller/social" className="text-xs font-semibold text-brand-700 hover:underline">✏️ {t("social.edit")}</a>}
          </div>
        </section>

        {/* Tabs: Overview (listings + reviews) | Videos */}
        <nav aria-label={store.name} className="mx-auto mt-8 flex max-w-6xl gap-1 border-b border-slate-200 px-4">
          {([["overview", t("video.tab_overview"), `/store/${store.slug}`], ["videos", `🎬 ${t("video.tab_videos")} (${videoCount})`, `/store/${store.slug}?tab=videos`]] as const).map(([id, label, href]) => (
            <a key={id} href={href} aria-current={tab === id ? "page" : undefined}
              className={`-mb-px border-b-2 px-4 py-2.5 text-sm font-semibold ${tab === id ? "border-brand-700 text-brand-800" : "border-transparent text-slate-600 hover:text-ink"}`}>
              {label}
            </a>
          ))}
          {isOwner && <a href="/seller/videos" className="ms-auto self-center rounded-full bg-gold-100 px-3 py-1 text-xs font-semibold text-gold-900">+ {t("video.tab_videos")}</a>}
        </nav>

        {tab === "videos" ? (
          <section className="mx-auto max-w-6xl px-4 py-8">
            {videos.length === 0 ? (
              <p className="rounded-xl bg-cream p-6 text-center text-slate-600">{t("video.none")}</p>
            ) : (
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-5">
                {videos.map((v) => <li key={v.id}><VideoTile video={v} href={`/watch/${v.id}?store=${store.slug}`} /></li>)}
              </ul>
            )}
            <p className="mt-4 text-xs text-slate-500">{t("video.privacy")}</p>
          </section>
        ) : (
        <>
        <section className="mx-auto max-w-6xl px-4 py-10">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className="text-2xl font-bold text-ink">
              {t("store.listings")} <span className="text-base font-normal text-slate-500">({cards.length})</span>
            </h2>
            {cards.length > 1 && <SortSelect value={sort} />}
          </div>
          <div className="mt-6">
            <ListingGrid
              cards={cards}
              emptyText={isOwner ? t("store.owner_empty") : t("store.empty")}
            />
          </div>
        </section>

        <section id="store-reviews" className="mx-auto max-w-6xl scroll-mt-24 px-4 pb-12">
          <h2 className="text-2xl font-bold text-ink">
            {t("store.reviews")}{" "}
            {store.review_count > 0 && (
              <span className="text-base font-normal text-slate-500">· {t("listing.out_of_5", { rating: average.toFixed(1), count: store.review_count })}</span>
            )}
          </h2>
          <div className="mt-6 max-w-3xl">
            <ReviewList reviews={reviews} storeName={store.name} />
          </div>
        </section>
        </>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}

export function ErrorBoundary() {
  const t = useT();
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <p className="text-5xl" aria-hidden="true">🧭</p>
      <h1 className="mt-4 text-2xl font-bold text-ink">{t("store.not_found")}</h1>
      <p className="mt-2 text-slate-600">{t("store.not_found_text")}</p>
      <a href="/" className="mt-6 font-semibold text-brand-700"><span className="inline-block rtl:rotate-180">←</span> {t("browse.back")}</a>
    </div>
  );
}
