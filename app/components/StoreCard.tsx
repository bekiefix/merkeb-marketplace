import type { StoreSummary } from "../modules/catalog/types";
import { Rating } from "./Rating";
import { VerifiedBadge } from "./VerifiedBadge";

// Card for a seller's store.
export function StoreCard({ store }: { store: StoreSummary }) {
  const followers =
    store.followerCount >= 1000
      ? `${(store.followerCount / 1000).toFixed(1)}k`
      : String(store.followerCount);

  return (
    <article className="group relative overflow-hidden rounded-2xl border border-brand-100 bg-white transition hover:-translate-y-1 hover:shadow-lg">
      {/* Banner */}
      <div className="h-20 bg-brand-700 bg-cover bg-center" style={store.coverUrl ? { backgroundImage: `url("${store.coverUrl}")` } : undefined}>
        {!store.coverUrl && <div className="h-full w-full bg-[radial-gradient(circle_at_80%_20%,#d4a01733,transparent_60%)]" />}
      </div>

      <div className="px-5 pb-5">
        {/* Store logo (initials when there is none) */}
        {store.logoUrl ? (
          <img src={store.logoUrl} alt="" loading="lazy" className="-mt-8 h-16 w-16 rounded-2xl border-4 border-white bg-white object-cover" />
        ) : (
          <span className="-mt-8 flex h-16 w-16 items-center justify-center rounded-2xl border-4 border-white bg-gold-400 text-lg font-bold text-ink">
            {store.initials}
          </span>
        )}

        <h3 className="mt-3 flex items-center gap-1 font-semibold text-ink">
          <a href={`/store/${store.slug}`} className="after:absolute after:inset-0 group-hover:text-brand-700">
            {store.name}
          </a>
          {store.verified && <VerifiedBadge />}
        </h3>
        <p className="text-xs text-slate-500">{store.city}</p>
        <p className="mt-2 line-clamp-2 text-sm text-slate-600">{store.tagline}</p>

        <div className="mt-4 flex items-center justify-between text-xs">
          <Rating rating={store.rating} reviewCount={store.reviewCount} />
          {store.followerCount > 0 && (
            <span className="text-slate-600">
              <span className="font-semibold text-ink">{followers}</span> followers
            </span>
          )}
        </div>
      </div>
    </article>
  );
}
