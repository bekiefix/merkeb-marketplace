import { data, redirect } from "react-router";
import { useT } from "../i18n/useT";
import type { Route } from "./+types/wishlist";
import { SiteHeader } from "../components/SiteHeader";
import { SiteFooter } from "../components/SiteFooter";
import { ListingGrid } from "../components/ListingGrid";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { getWishlist, toggleWishlist } from "../modules/shop/wishlist.server";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Your wishlist — Marzeneb" }, { name: "robots", content: "noindex" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/wishlist", { headers });
  const wishlist = await getWishlist(supabase, user.id);
  return data({ headerUser, ...wishlist }, { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } });
}

// Save / unsave (used by the ♡ button on listing pages)
export async function action({ request }: Route.ActionArgs) {
  const { user, supabase, headers } = await requireUser(request);
  const form = await request.formData();
  const listingId = String(form.get("listingId") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(listingId)) return data({ saved: false, message: "shop.unknown_item" }, { status: 400, headers });
  return data(await toggleWishlist(supabase, user.id, listingId), { headers });
}

export default function WishlistPage({ loaderData }: Route.ComponentProps) {
  const { headerUser, cards, hiddenCount } = loaderData;
  const t = useT();
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10">
        <h1 className="text-3xl font-bold text-ink">{t("wish.title")}</h1>
        <p className="mt-1 text-sm text-slate-600">
          {cards.length === 1 ? t("wish.count_one") : t("wish.count", { count: cards.length })}
          {hiddenCount > 0 ? ` · ${t("wish.hidden", { count: hiddenCount })}` : ""}
        </p>
        <div className="mt-8">
          {cards.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-brand-200 bg-white p-10 text-center">
              <p className="text-4xl" aria-hidden="true">♡</p>
              <p className="mt-3 font-semibold text-ink">{t("wish.empty")}</p>
              <p className="mt-1 text-sm text-slate-600">{t("wish.empty_tip")}</p>
            </div>
          ) : (
            <ListingGrid cards={cards} />
          )}
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
