import { Logo } from "./Logo";
import { SearchIcon } from "./icons";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { useT } from "../i18n/useT";

type SiteHeaderProps = {
  // Pass the signed-in user (or nothing for visitors).
  user?: { displayName: string; cartCount?: number; unreadMessages?: number; unreadNotifications?: number; suspended?: boolean } | null;
  // Current search words (shown in the search box on the results page).
  query?: string;
};

// Top bar of every Marzeneb page: logo, search, language, account links.
export function SiteHeader({ user, query }: SiteHeaderProps = {}) {
  const t = useT();
  const unreadN = user?.unreadNotifications ?? 0;
  const unreadM = user?.unreadMessages ?? 0;
  return (
    <header className="sticky top-0 z-20 border-b border-brand-100 bg-white/95 backdrop-blur">
      {user?.suspended && (
        <p role="alert" className="bg-red-700 px-4 py-2 text-center text-sm font-semibold text-white">
          ⛔ {t("header.suspended")}{" "}
          <a href="/help/contact?topic=account" className="underline">{t("header.contact_support")}</a>
        </p>
      )}
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-4 px-4 py-3">
        <a href="/" aria-label={t("header.home")}>
          <Logo size={34} />
        </a>

        {/* Search */}
        <form
          role="search"
          method="get"
          action="/search"
          className="order-last flex w-full sm:order-none sm:flex-1"
        >
          <label htmlFor="site-search" className="sr-only">
            {t("header.search_label")}
          </label>
          <input
            id="site-search"
            name="q"
            type="search"
            defaultValue={query}
            maxLength={100}
            placeholder={t("header.search_placeholder")}
            className="w-full rounded-s-full border border-brand-200 bg-white px-5 py-2.5 text-sm placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
          />
          <button
            type="submit"
            className="flex items-center gap-2 rounded-e-full bg-gold-400 px-5 text-sm font-semibold text-ink hover:bg-gold-300"
          >
            <SearchIcon className="h-4 w-4" />
            <span className="hidden sm:inline">{t("header.search")}</span>
          </button>
        </form>

        {/* Language and account links */}
        <nav className="ms-auto flex flex-wrap items-center gap-4 text-sm text-ink">
          <LanguageSwitcher />
          {user && (
            <>
              <a
                href="/notifications"
                aria-label={unreadN > 0 ? t("header.notifications_new", { count: unreadN }) : t("header.notifications")}
                title={t("header.notifications")}
                className="relative text-lg hover:text-brand-600"
              >
                🔔
                {(user.unreadNotifications ?? 0) > 0 && (
                  <span className="absolute -end-2.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[11px] font-bold text-white">
                    {(user.unreadNotifications ?? 0) > 9 ? "9+" : user.unreadNotifications}
                  </span>
                )}
              </a>
              <a
                href="/messages"
                aria-label={unreadM > 0 ? t("header.messages_unread", { count: unreadM }) : t("header.messages")}
                title={t("header.messages")}
                className="relative text-lg hover:text-brand-600"
              >
                💬
                {(user.unreadMessages ?? 0) > 0 && (
                  <span className="absolute -end-2.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[11px] font-bold text-white">
                    {user.unreadMessages}
                  </span>
                )}
              </a>
              <a href="/wishlist" aria-label={t("header.wishlist")} title={t("header.wishlist")} className="text-lg hover:text-brand-600">
                ♡
              </a>
              <a href="/cart" aria-label={t("header.cart_items", { count: user.cartCount ?? 0 })} title={t("header.cart")} className="relative text-lg hover:text-brand-600">
                🛒
                {(user.cartCount ?? 0) > 0 && (
                  <span className="absolute -end-2.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-gold-400 px-1 text-[11px] font-bold text-ink">
                    {user.cartCount}
                  </span>
                )}
              </a>
            </>
          )}
          {user ? (
            <a href="/account" className="max-w-[10rem] truncate font-medium hover:text-brand-600">
              {t("header.hi", { name: user.displayName })}
            </a>
          ) : (
            <a href="/login" className="font-medium hover:text-brand-600">
              {t("header.sign_in")}
            </a>
          )}
          <a
            href={user ? "/account" : "/signup"}
            className="rounded-full bg-brand-700 px-4 py-2 font-semibold text-white hover:bg-brand-600"
          >
            {t("header.sell")}
          </a>
        </nav>
      </div>
    </header>
  );
}
