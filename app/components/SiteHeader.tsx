import { Logo } from "./Logo";
import { SearchIcon } from "./icons";

type SiteHeaderProps = {
  // Pass the signed-in user (or nothing for visitors).
  user?: { displayName: string; cartCount?: number; unreadMessages?: number; unreadNotifications?: number; suspended?: boolean } | null;
  // Current search words (shown in the search box on the results page).
  query?: string;
};

// Top bar of every Merkeb page: logo, search, language, account links.
export function SiteHeader({ user, query }: SiteHeaderProps = {}) {
  return (
    <header className="sticky top-0 z-20 border-b border-brand-100 bg-white/95 backdrop-blur">
      {user?.suspended && (
        <p role="alert" className="bg-red-700 px-4 py-2 text-center text-sm font-semibold text-white">
          ⛔ Your account is suspended — you can't buy, sell or send messages.{" "}
          <a href="/help/contact?topic=account" className="underline">Contact support</a>
        </p>
      )}
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-4 px-4 py-3">
        <a href="/" aria-label="Merkeb home">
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
            Search Merkeb
          </label>
          <input
            id="site-search"
            name="q"
            type="search"
            defaultValue={query}
            maxLength={100}
            placeholder="Search products, services and stores"
            className="w-full rounded-l-full border border-brand-200 bg-white px-5 py-2.5 text-sm placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
          />
          <button
            type="submit"
            className="flex items-center gap-2 rounded-r-full bg-gold-400 px-5 text-sm font-semibold text-ink hover:bg-gold-300"
          >
            <SearchIcon className="h-4 w-4" />
            <span className="hidden sm:inline">Search</span>
          </button>
        </form>

        {/* Language (placeholder until Phase 10) and account links */}
        <nav className="ml-auto flex items-center gap-4 text-sm text-ink">
          <label htmlFor="language" className="sr-only">
            Language
          </label>
          <select
            id="language"
            defaultValue="en"
            className="rounded-full border border-brand-200 bg-white px-3 py-1.5"
          >
            <option value="en">English</option>
            <option value="am">አማርኛ</option>
            <option value="om">Afaan Oromoo</option>
            <option value="ar">العربية</option>
            <option value="fr">Français</option>
          </select>
          {user && (
            <>
              <a
                href="/notifications"
                aria-label={`Notifications${(user.unreadNotifications ?? 0) > 0 ? `, ${user.unreadNotifications} new` : ""}`}
                title="Notifications"
                className="relative text-lg hover:text-brand-600"
              >
                🔔
                {(user.unreadNotifications ?? 0) > 0 && (
                  <span className="absolute -right-2.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[11px] font-bold text-white">
                    {(user.unreadNotifications ?? 0) > 9 ? "9+" : user.unreadNotifications}
                  </span>
                )}
              </a>
              <a
                href="/messages"
                aria-label={`Messages${(user.unreadMessages ?? 0) > 0 ? `, ${user.unreadMessages} unread` : ""}`}
                title="Messages"
                className="relative text-lg hover:text-brand-600"
              >
                💬
                {(user.unreadMessages ?? 0) > 0 && (
                  <span className="absolute -right-2.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[11px] font-bold text-white">
                    {user.unreadMessages}
                  </span>
                )}
              </a>
              <a href="/wishlist" aria-label="Wishlist" title="Wishlist" className="text-lg hover:text-brand-600">
                ♡
              </a>
              <a href="/cart" aria-label={`Cart, ${user.cartCount ?? 0} items`} title="Cart" className="relative text-lg hover:text-brand-600">
                🛒
                {(user.cartCount ?? 0) > 0 && (
                  <span className="absolute -right-2.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-gold-400 px-1 text-[11px] font-bold text-ink">
                    {user.cartCount}
                  </span>
                )}
              </a>
            </>
          )}
          {user ? (
            <a href="/account" className="max-w-[10rem] truncate font-medium hover:text-brand-600">
              Hi, {user.displayName}
            </a>
          ) : (
            <a href="/login" className="font-medium hover:text-brand-600">
              Sign in
            </a>
          )}
          <a
            href={user ? "/account" : "/signup"}
            className="rounded-full bg-brand-700 px-4 py-2 font-semibold text-white hover:bg-brand-600"
          >
            Sell on Merkeb
          </a>
        </nav>
      </div>
    </header>
  );
}
