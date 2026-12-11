import { data, Form } from "react-router";
import { useCategoryName, useT } from "../i18n/useT";
import { recordSponsoredClick } from "../modules/catalog/sponsored.server";
import type { Route } from "./+types/listing";
import { profileImageUrl } from "../modules/profiles/photos.server";
import { SiteHeader } from "../components/SiteHeader";
import { SiteFooter } from "../components/SiteFooter";
import { VerifiedBadge } from "../components/VerifiedBadge";
import { ListingGrid } from "../components/ListingGrid";
import { ListingGallery } from "../components/ListingGallery";
import { BuyBox } from "../components/BuyBox";
import { VideoRow } from "../components/Videos";
import { SocialIcons } from "../components/SocialLinks";
import { getSocialLinks } from "../modules/stores/social.server";
import { getVideos } from "../modules/videos/videos.server";
import { getProgram } from "../modules/affiliates/affiliates.server";
import { rateLabel } from "../modules/affiliates/affiliates";
import { isSaved } from "../modules/shop/wishlist.server";
import { getListingImages } from "../modules/catalog/images.server";
import { BoxIcon, DownloadIcon, ToolIcon } from "../components/icons";
import { getHeaderUser } from "../modules/auth/session.server";
import { getStoreBySlug } from "../modules/catalog/stores.server";
import { storeInitials } from "../modules/catalog/store-utils";
import { averageRating, findListings, getReviews } from "../modules/catalog/listings.server";
import { ReviewList, Stars } from "../components/ReviewList";
import { DEPARTMENT_PAGES, type Department } from "../modules/catalog/browse";
import { discountPercent, formatMoney, type CurrencyCode } from "../lib/money";
import { breadcrumbLd, productLd, seoMeta, siteUrlFrom } from "../modules/seo/seo";

type DetailRow = {
  id: string;
  slug: string;
  title: string;
  department: Department;
  description: string | null;
  price_minor: number;
  compare_at_price_minor: number | null;
  currency: CurrencyCode;
  status: "draft" | "active" | "paused" | "removed";
  review_count: number;
  rating_sum: number;
  stock_quantity: number | null;
  condition: "new" | "used" | "refurbished" | null;
  delivery_days: number | null;
  delivery_note: string | null;
  specifications: { name: string; value: string }[] | null;
  city: string | null;
  categories: { name: string; slug: string } | null;
};

export function meta({ loaderData, matches }: Route.MetaArgs) {
  if (!loaderData) return [{ title: "Listing not found — Marzeneb" }, { name: "robots", content: "noindex" }];
  const { listing, store, images, average } = loaderData;
  const siteUrl = siteUrlFrom(matches);
  const path = `/store/${store.slug}/${listing.slug}`;
  const dept = DEPARTMENT_PAGES[listing.department]?.title ?? "Marzeneb";
  const price = formatMoney({ amountMinor: listing.price_minor, currency: listing.currency });
  // Google: "<title> – <price> | <store>"; description starts with what the seller wrote
  return seoMeta({
    siteUrl,
    path,
    title: `${listing.title} – ${price} | ${store.name} on Marzeneb`,
    description: listing.description ? `${listing.description}` : `${listing.title} for ${price} from ${store.name}${store.city ? ` in ${store.city}` : ""}. ${dept} on Marzeneb, Ethiopia.`,
    image: images[0]?.url ?? null,
    type: "product",
    noindex: listing.status !== "active",
    jsonLd: listing.status !== "active" ? [] : [
      productLd({
        siteUrl, path, name: listing.title, description: listing.description, images: images.slice(0, 6).map((i) => i.url),
        priceMinor: listing.price_minor, currency: listing.currency,
        inStock: listing.department !== "physical" || listing.stock_quantity === null || listing.stock_quantity > 0,
        condition: listing.condition, department: listing.department, category: listing.categories?.name ?? null,
        storeName: store.name, storePath: `/store/${store.slug}`, ratingAverage: average || null, reviewCount: listing.review_count, sku: listing.id,
      }),
      breadcrumbLd(siteUrl, [
        { name: "Marzeneb", path: "/" },
        { name: dept, path: `/d/${listing.department}` },
        ...(listing.categories ? [{ name: listing.categories.name, path: `/c/${listing.categories.slug}` }] : []),
        { name: listing.title, path },
      ]),
    ],
  });
}

export async function loader({ request, params }: Route.LoaderArgs) {
  const { supabase, headers, headerUser, user } = await getHeaderUser(request);
  const [store] = await Promise.all([
    getStoreBySlug(supabase, params.slug),
    recordSponsoredClick(supabase, new URL(request.url)), // came from a "Sponsored" card?
  ]);
  if (!store) throw new Response("Not found", { status: 404, headers });

  // Row-level security: buyers only get ACTIVE listings; the owner also sees drafts.
  const { data: row } = await supabase
    .from("listings")
    .select(
      "id, slug, title, department, description, price_minor, compare_at_price_minor, currency, status, stock_quantity, condition, delivery_days, delivery_note, specifications, city, review_count, rating_sum, categories(name, slug)",
    )
    .eq("store_id", store.id)
    .eq("slug", params.listing)
    .maybeSingle();
  const listing = row as unknown as DetailRow | null;
  if (!listing) throw new Response("Not found", { status: 404, headers });

  // Is the visitor the store owner? (Only the owner can see non-active listings at all.)
  let isOwner = false;
  if (user) {
    if (listing.status !== "active") {
      isOwner = true;
    } else {
      const { data: own } = await supabase.from("stores").select("id").eq("id", store.id).eq("owner_id", user.id).maybeSingle();
      isOwner = Boolean(own);
    }
  }

  const [more, images, saved, cartRow, reviews, videos, socials] = await Promise.all([
    findListings(supabase, { storeId: store.id, excludeId: listing.id, limit: 4 }),
    getListingImages(supabase, listing.id),
    user && !isOwner ? isSaved(supabase, user.id, listing.id) : Promise.resolve(false),
    user && !isOwner
      ? supabase.from("cart_items").select("quantity").eq("user_id", user.id).eq("listing_id", listing.id).maybeSingle()
      : Promise.resolve({ data: null }),
    getReviews(supabase, { listingId: listing.id }),
    getVideos(supabase, { listingId: listing.id, limit: 12, userId: user?.id }),
    getSocialLinks(supabase, [store.id]),
  ]);
  const url = new URL(request.url);
  // Approved affiliate marketers see what they would earn from this product
  const affiliateOffer = user && !isOwner && headerUser?.areas?.affiliate ? await getAffiliateOffer(supabase, user.id, listing.id) : null;

  return data(
    {
      headerUser,
      isOwner,
      affiliateOffer,
      signedIn: Boolean(user),
      saved,
      inCart: (cartRow.data?.quantity as number | undefined) ?? 0,
      loginHref: `/login?redirectTo=${encodeURIComponent(url.pathname)}`,
      listing,
      reviews,
      average: averageRating(listing.rating_sum, listing.review_count),
      images,
      more,
      videos,
      social: socials[store.id] ?? [],
      store: {
        id: store.id,
        name: store.name,
        slug: store.slug,
        city: store.city,
        verified: store.verification_status === "verified",
        initials: storeInitials(store.name),
        since: store.created_at,
        logoUrl: profileImageUrl(store.logo_path),
      },
    },
    { headers: listing.status === "active" ? headers : { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

async function getAffiliateOffer(supabase: Awaited<ReturnType<typeof getHeaderUser>>["supabase"], userId: string, listingId: string) {
  const [{ data: me }, { data: offer }, program] = await Promise.all([
    supabase.from("affiliates").select("status").eq("user_id", userId).maybeSingle(),
    supabase.from("affiliate_offers").select("kind, percent_bps, fixed_minor").eq("listing_id", listingId).eq("active", true).maybeSingle(),
    getProgram(supabase),
  ]);
  if (!program.live || (me as { status?: string } | null)?.status !== "approved" || !offer) return null;
  const o = offer as { kind: string; percent_bps: number | null; fixed_minor: number | null };
  return rateLabel(o.kind, Number(o.kind === "percent" ? o.percent_bps : o.fixed_minor));
}

const STATUS_NOTE = {
  draft: "listing.draft_note",
  paused: "listing.paused_note",
  removed: "listing.removed_note",
} as const;

export default function ListingPage({ loaderData }: Route.ComponentProps) {
  const { headerUser, isOwner, affiliateOffer, signedIn, saved, inCart, loginHref, listing, reviews, average, images, more, store, videos, social } = loaderData;
  const price = { amountMinor: listing.price_minor, currency: listing.currency };
  const original = listing.compare_at_price_minor
    ? { amountMinor: listing.compare_at_price_minor, currency: listing.currency }
    : null;
  const discount = original ? discountPercent(original, price) : 0;
  const Icon = listing.department === "service" ? ToolIcon : listing.department === "digital" ? DownloadIcon : BoxIcon;
  const inStock = listing.department !== "physical" || (listing.stock_quantity ?? 0) > 0;
  const t = useT();
  const catName = useCategoryName();

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
        {listing.status !== "active" && (
          <p className="mb-6 rounded-xl bg-gold-100 p-4 text-sm font-medium text-gold-900">
            {t(STATUS_NOTE[listing.status])}{" "}
            {listing.status !== "removed" && (
              <a href={`/seller/listings/${listing.id}`} className="underline">{t("listing.edit")}</a>
            )}
          </p>
        )}

        <nav aria-label={t("browse.breadcrumb")} className="text-sm text-slate-600">
          <a href="/" className="hover:text-brand-700">{t("browse.home")}</a>
          <span className="mx-2">/</span>
          <a href={`/d/${listing.department}`} className="hover:text-brand-700">{t(`dept.${listing.department}`)}</a>
          {listing.categories && (
            <>
              <span className="mx-2">/</span>
              <a href={`/c/${listing.categories.slug}`} className="hover:text-brand-700">{catName(listing.categories.name)}</a>
            </>
          )}
        </nav>

        <div className="mt-6 grid gap-8 lg:grid-cols-[1.2fr_1fr]">
          {/* Photos (or a placeholder when there are none) */}
          <div className="relative">
            {images.length > 0 ? (
              <ListingGallery images={images} title={listing.title} />
            ) : (
              <div className="flex aspect-square items-center justify-center rounded-2xl bg-brand-50 text-brand-300 sm:aspect-[4/3]">
                <Icon className="h-24 w-24" />
              </div>
            )}
            {discount > 0 && (
              <span className="absolute start-4 top-4 rounded-full bg-gold-400 px-3 py-1 text-sm font-bold text-ink">
                −{discount}%
              </span>
            )}
          </div>

          {/* Details */}
          <div>
            <h1 className="text-2xl font-bold text-ink sm:text-3xl">{listing.title}</h1>
            {listing.review_count > 0 ? (
              <a href="#reviews" className="mt-2 inline-flex items-center gap-2 text-sm text-slate-600 hover:text-brand-700">
                <Stars rating={average} /> <strong className="text-ink">{average.toFixed(1)}</strong> ·{" "}
                {listing.review_count === 1 ? t("listing.reviews_one") : t("listing.reviews", { count: listing.review_count })}
              </a>
            ) : (
              <p className="mt-2 text-sm text-slate-500">{t("listing.no_reviews")}</p>
            )}

            <div className="mt-4 flex items-baseline gap-3">
              {listing.department === "service" && <span className="text-sm text-slate-500">{t("card.starting_at")}</span>}
              <span className="text-3xl font-bold text-brand-700">{formatMoney(price)}</span>
              {original && <span className="text-lg text-slate-400 line-through">{formatMoney(original)}</span>}
            </div>

            <dl className="mt-6 space-y-2 text-sm">
              {listing.department === "physical" && (
                <>
                  <div className="flex gap-2">
                    <dt className="w-28 text-slate-500">{t("listing.availability")}</dt>
                    <dd className={inStock ? "font-medium text-brand-700" : "font-medium text-red-700"}>
                      {inStock ? t("listing.in_stock", { count: listing.stock_quantity ?? 0 }) : t("listing.out_of_stock")}
                    </dd>
                  </div>
                  {listing.condition && (
                    <div className="flex gap-2">
                      <dt className="w-28 text-slate-500">{t("listing.condition")}</dt>
                      <dd className="font-medium text-ink">{t(`cond.${listing.condition}`)}</dd>
                    </div>
                  )}
                </>
              )}
              {listing.department === "service" && (
                <div className="flex gap-2">
                  <dt className="w-28 text-slate-500">{t("listing.delivery_time")}</dt>
                  <dd className="font-medium text-ink">
                    {listing.delivery_days === 1 ? t("card.day_one") : t("card.days", { count: listing.delivery_days ?? 0 })}
                  </dd>
                </div>
              )}
              {listing.city && (
                <div className="flex gap-2">
                  <dt className="w-28 text-slate-500">{t("listing.location")}</dt>
                  <dd className="font-medium text-ink">{listing.city}</dd>
                </div>
              )}
              {listing.delivery_note && (
                <div className="flex gap-2">
                  <dt className="w-28 text-slate-500">{t("listing.delivery")}</dt>
                  <dd className="font-medium text-ink">{listing.delivery_note}</dd>
                </div>
              )}
            </dl>

            {/* Buy, save */}
            <div className="mt-8">
              {listing.status === "active" ? (
                <BuyBox
                  listingId={listing.id}
                  department={listing.department}
                  maxQuantity={listing.department === "physical" ? (listing.stock_quantity ?? 0) : 1}
                  signedIn={signedIn}
                  isOwner={isOwner}
                  saved={saved}
                  inCart={inCart}
                  loginHref={loginHref}
                />
              ) : null}
              {!isOwner && listing.status === "active" && (
                signedIn ? (
                  <Form method="post" action="/messages/start" className="mt-3">
                    <input type="hidden" name="storeId" value={store.id} />
                    <input type="hidden" name="listingId" value={listing.id} />
                    <button className="text-sm font-semibold text-brand-700 hover:underline">{t("listing.ask")}</button>
                    {listing.department === "digital" && <p className="mt-1 text-xs text-slate-500">{t("listing.digital_ask")}</p>}
                  </Form>
                ) : (
                  <a href={loginHref} className="mt-3 inline-block text-sm font-semibold text-brand-700 hover:underline">{t("listing.sign_in_ask")}</a>
                )
              )}
            </div>

            {/* Seller box */}
            <a
              href={`/store/${store.slug}`}
              className="mt-8 flex items-center gap-4 rounded-2xl border border-brand-100 bg-white p-4 hover:border-gold-300"
            >
              {store.logoUrl ? (
                <img src={store.logoUrl} alt="" className="h-12 w-12 rounded-xl object-cover ring-1 ring-brand-100" />
              ) : (
                <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-gold-400 font-bold text-ink">
                  {store.initials}
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1 font-semibold text-ink">
                  {store.name}
                  {store.verified && <VerifiedBadge />}
                </span>
                <span className="block text-sm text-slate-600">{store.city ?? t("common.ethiopia")} · {t("listing.visit_store")}</span>
              </span>
              <span aria-hidden="true" className="inline-block text-brand-700 rtl:rotate-180">→</span>
            </a>
            {social.length > 0 && <div className="mt-2 px-1"><SocialIcons links={social} /></div>}
            {affiliateOffer && (
              <a href={`/affiliate/videos?listing=${listing.id}`} className="mt-4 flex items-center gap-2 rounded-xl bg-green-50 px-4 py-3 text-sm font-semibold text-green-900 ring-1 ring-green-200 hover:bg-green-100">
                🎥 Affiliate: earn {affiliateOffer} — make a video for this →
              </a>
            )}
            {isOwner && listing.status === "active" && (
              <p className="mt-4 flex gap-4 text-sm font-semibold text-brand-700">
                <a href={`/seller/listings/${listing.id}`}>{t("listing.edit_this")}</a>
                <a href={`/seller/listings/${listing.id}/photos`}>{t("listing.manage_photos")}</a>
              </p>
            )}
          </div>
        </div>

        {videos.length > 0 && (
          <div className="mt-12">
            <VideoRow title={t("video.of_item")} videos={videos} hrefFor={(v) => `/watch/${v.id}?listing=${listing.id}`} />
          </div>
        )}

        {listing.description && (
          <section className="mt-12 max-w-3xl">
            <h2 className="text-xl font-bold text-ink">{t("listing.description")}</h2>
            <p className="mt-3 whitespace-pre-line leading-relaxed text-slate-700">{listing.description}</p>
          </section>
        )}

        {(listing.specifications?.length ?? 0) > 0 && (
          <section className="mt-12 max-w-3xl">
            <h2 className="text-xl font-bold text-ink">{t("listing.specifications")}</h2>
            <dl className="mt-3 divide-y divide-brand-100 rounded-2xl border border-brand-100 bg-white">
              {listing.specifications!.map((s, i) => (
                <div key={i} className="flex gap-4 px-4 py-2.5 text-sm">
                  <dt className="w-1/3 shrink-0 font-medium text-slate-600">{s.name}</dt>
                  <dd className="text-ink">{s.value}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}

        <section id="reviews" className="mt-12 max-w-3xl scroll-mt-24">
          <h2 className="text-xl font-bold text-ink">
            {t("listing.reviews_title")}{" "}
            {listing.review_count > 0 && (
              <span className="text-base font-normal text-slate-500">· {t("listing.out_of_5", { rating: average.toFixed(1), count: listing.review_count })}</span>
            )}
          </h2>
          <div className="mt-4">
            <ReviewList reviews={reviews} storeName={store.name} />
          </div>
        </section>

        {more.length > 0 && (
          <section className="mt-16">
            <h2 className="text-xl font-bold text-ink">{t("listing.more_from", { store: store.name })}</h2>
            <div className="mt-6">
              <ListingGrid cards={more} />
            </div>
          </section>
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
      <h1 className="mt-4 text-2xl font-bold text-ink">{t("listing.not_found")}</h1>
      <p className="mt-2 text-slate-600">{t("listing.not_found_text")}</p>
      <a href="/" className="mt-6 font-semibold text-brand-700"><span className="inline-block rtl:rotate-180">←</span> {t("browse.back")}</a>
    </div>
  );
}
