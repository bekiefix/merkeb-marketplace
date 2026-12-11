import { useEffect, useRef, useState } from "react";
import { Avatar } from "./Avatar";
import { ProfileMenu } from "./DashboardShell";
import { Logo } from "./Logo";
import { SearchIcon } from "./icons";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { useCategoryName, useLocale, useT } from "../i18n/useT";
import { useDesign } from "../modules/design/useDesign";
import { pick, safeHref } from "../modules/design/design";

type HeaderUser = { displayName: string; cartCount?: number; unreadMessages?: number; unreadNotifications?: number; suspended?: boolean; avatarUrl?: string | null; areas?: { seller: boolean; courier: boolean; staff: string[]; affiliate?: boolean } };
type SiteHeaderProps = {
  // Pass the signed-in user (or nothing for visitors).
  user?: HeaderUser | null;
  // Current search words (shown in the search box on the results page).
  query?: string;
};

const DEPTS = ["physical", "digital", "service"] as const;

function Badge({ n, gold = false }: { n: number; gold?: boolean }) {
  if (n <= 0) return null;
  return (
    <span className={`absolute -end-2 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-bold ${gold ? "bg-gold-400 text-ink" : "bg-red-600 text-white"}`}>
      {n > 9 ? "9+" : n}
    </span>
  );
}

// Top of every Marzeneb page: announcement, logo, search, account, cart,
// and a second bar with the "All" menu and the Designer's links.
export function SiteHeader({ user, query }: SiteHeaderProps = {}) {
  const t = useT();
  const locale = useLocale();
  const design = useDesign();
  const [drawer, setDrawer] = useState(false);
  const unreadN = user?.unreadNotifications ?? 0;
  const unreadM = user?.unreadMessages ?? 0;
  const ann = design.announcement;
  const annText = ann?.enabled ? pick(ann.text, locale) : "";
  const annHref = safeHref(ann?.href);
  const hover = "rounded-md hover:ring-1 hover:ring-white/50";

  return (
    <>
      {annText && (
        <p className="bg-gold-400 px-4 py-1.5 text-center text-sm font-medium text-ink">
          {annHref ? <a href={annHref} className="underline-offset-2 hover:underline">{annText}</a> : annText}
        </p>
      )}
      <header className="sticky top-0 z-30 bg-brand-900 text-white shadow-md">
        {user?.suspended && (
          <p role="alert" className="bg-red-700 px-4 py-2 text-center text-sm font-semibold text-white">
            ⛔ {t("header.suspended")}{" "}
            <a href="/help/contact?topic=account" className="underline">{t("header.contact_support")}</a>
          </p>
        )}

        {/* Row 1: logo · search · account · cart */}
        <div className="mx-auto flex max-w-7xl items-center gap-2 px-3 py-2 sm:gap-4 sm:px-4">
          <button type="button" onClick={() => setDrawer(true)} aria-label={t("header.open_menu")}
            className="rounded-lg p-2 text-2xl leading-none hover:bg-brand-800 md:hidden">
            ☰
          </button>
          <a href="/" aria-label={t("header.home")} className={`shrink-0 p-1 ${hover}`}>
            {design.logoUrl ? <img src={design.logoUrl} alt="" className="h-8 w-auto max-w-40 object-contain sm:h-9" /> : <Logo variant="white" size={32} />}
          </a>

          <SearchBox query={query} className="hidden flex-1 md:flex" id="site-search" />

          <nav className="ms-auto flex items-center gap-3 text-sm sm:gap-4">
            <div className="hidden lg:block [&_select]:border-white/30 [&_select]:bg-brand-800 [&_select]:text-white">
              <LanguageSwitcher />
            </div>
            {user ? (
              <ProfileMenu user={user} store={!!user.areas?.seller} courier={!!user.areas?.courier} affiliate={!!user.areas?.affiliate} staff={user.areas?.staff ?? []} dark
                label={
                  <span className="hidden max-w-36 text-start leading-tight sm:block">
                    <span className="block truncate text-xs text-brand-200">{t("header.hello", { name: user.displayName })}</span>
                    <span className="block font-semibold text-white">{t("header.account")}</span>
                  </span>
                } />
            ) : (
              <a href="/login" className={`p-1 leading-tight ${hover}`}>
                <span className="block text-xs text-brand-200">{t("header.hello_sign_in")}</span>
                <span className="block font-semibold">{t("header.account")}</span>
              </a>
            )}
            {user && (
              <>
                <a href="/orders" className={`hidden p-1 font-semibold sm:block ${hover}`}>{t("header.orders")}</a>
                <a href="/notifications" title={t("header.notifications")}
                  aria-label={unreadN > 0 ? t("header.notifications_new", { count: unreadN }) : t("header.notifications")}
                  className="relative hidden text-lg sm:block">
                  🔔<Badge n={unreadN} />
                </a>
                <a href="/messages" title={t("header.messages")}
                  aria-label={unreadM > 0 ? t("header.messages_unread", { count: unreadM }) : t("header.messages")}
                  className="relative hidden text-lg sm:block">
                  💬<Badge n={unreadM} />
                </a>
              </>
            )}
            <a href="/cart" title={t("header.cart")} aria-label={t("header.cart_items", { count: user?.cartCount ?? 0 })}
              className={`relative flex items-end gap-1 p-1 ${hover}`}>
              <span className="text-2xl leading-none">🛒</span>
              <Badge n={user?.cartCount ?? 0} gold />
              <span className="hidden font-semibold sm:inline">{t("header.cart")}</span>
            </a>
          </nav>
        </div>

        {/* Phones: search gets its own full row */}
        <div className="px-3 pb-2 md:hidden">
          <SearchBox query={query} className="flex" id="site-search-m" />
        </div>

        {/* Row 2: "All" menu + the Designer's links */}
        <div className="bg-brand-800">
          <nav aria-label="Marzeneb" className="mx-auto flex max-w-7xl items-center gap-1 overflow-x-auto px-2 text-sm [scrollbar-width:none] sm:px-4">
            <button type="button" onClick={() => setDrawer(true)} className={`hidden shrink-0 items-center gap-1.5 px-2 py-2 font-semibold md:flex ${hover}`}>
              <span aria-hidden="true">☰</span> {t("header.all_menu")}
            </button>
            {design.menu.map((link) => {
              const href = safeHref(link.href);
              const label = pick(link.label, locale);
              return href && label ? (
                <a key={href + label} href={href} className={`shrink-0 whitespace-nowrap px-2 py-2 ${hover}`}>
                  {label}
                </a>
              ) : null;
            })}
          </nav>
        </div>
      </header>
      {drawer && <MenuDrawer user={user ?? null} onClose={() => setDrawer(false)} />}
    </>
  );
}

function SearchBox({ query, className, id }: { query?: string; className: string; id: string }) {
  const t = useT();
  return (
    <form role="search" method="get" action="/search" className={`${className} overflow-hidden rounded-lg ring-gold-400 focus-within:ring-2`}>
      <label htmlFor={`${id}-d`} className="sr-only">{t("header.search_in")}</label>
      <select id={`${id}-d`} name="d" defaultValue="" className="max-w-24 shrink-0 border-e border-slate-300 bg-slate-100 px-2 text-xs text-ink sm:max-w-36">
        <option value="">{t("header.all_menu")}</option>
        {DEPTS.map((d) => <option key={d} value={d}>{t(`dept.${d}`)}</option>)}
      </select>
      <label htmlFor={id} className="sr-only">{t("header.search_label")}</label>
      <input id={id} name="q" type="search" defaultValue={query} maxLength={100} placeholder={t("header.search_placeholder")}
        className="min-w-0 flex-1 bg-white px-3 py-2.5 text-sm text-ink placeholder:text-slate-500 focus:outline-none" />
      <button type="submit" aria-label={t("header.search")} className="flex items-center bg-gold-400 px-4 text-ink hover:bg-gold-300">
        <SearchIcon className="h-5 w-5" />
      </button>
    </form>
  );
}

// Slide-in menu: departments, categories, the Designer's links, help.
function MenuDrawer({ user, onClose }: { user: HeaderUser | null; onClose: () => void }) {
  const t = useT();
  const locale = useLocale();
  const catName = useCategoryName();
  const design = useDesign();
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  const item = "block px-6 py-2.5 text-sm text-ink hover:bg-slate-100";
  const heading = "px-6 pb-1 pt-4 text-base font-bold text-ink";
  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={t("header.all_menu")}>
      <button type="button" aria-label={t("header.close_menu")} onClick={onClose} tabIndex={-1} className="absolute inset-0 h-full w-full cursor-default bg-black/60" />
      <div className="mz-drawer absolute inset-y-0 start-0 flex w-[85vw] max-w-sm flex-col overflow-y-auto bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-3 bg-brand-800 px-6 py-4 text-white">
          <p className="flex min-w-0 items-center gap-2 text-lg font-bold">
            {user ? (
              <>
                <Avatar name={user.displayName} url={user.avatarUrl} size={30} />
                <span className="truncate">{t("header.hello", { name: user.displayName })}</span>
              </>
            ) : (
              <a href="/login">{t("header.hello_sign_in")}</a>
            )}
          </p>
          <button ref={closeRef} type="button" onClick={onClose} aria-label={t("header.close_menu")} className="rounded-md p-1 text-2xl leading-none hover:bg-brand-700">
            ✕
          </button>
        </div>

        <p className={heading}>{t("header.shop_by_department")}</p>
        {DEPTS.map((d) => <a key={d} href={`/d/${d}`} className={item}>{t(`dept.${d}`)}</a>)}

        {DEPTS.map((d) => {
          const cats = design.categories.filter((c) => c.department === d);
          return cats.length ? (
            <div key={d} className="border-t border-slate-200 pb-2">
              <p className={heading}>{t(`dept.${d}`)}</p>
              {cats.map((c) => <a key={c.slug} href={`/c/${c.slug}`} className={item}>{catName(c.name)}</a>)}
            </div>
          ) : null;
        })}

        {design.menu.length > 0 && (
          <div className="border-t border-slate-200 pb-2">
            <p className={heading}>Marzeneb</p>
            {design.menu.map((l) => {
              const href = safeHref(l.href);
              return href ? <a key={href} href={href} className={item}>{pick(l.label, locale)}</a> : null;
            })}
          </div>
        )}

        <div className="border-t border-slate-200 pb-6">
          <p className={heading}>{t("header.help_settings")}</p>
          <a href="/feed" className={item}>{t("feed.title")}</a>
          <a href="/account" className={item}>{t("header.account")}</a>
          {user && <a href="/orders" className={item}>{t("header.orders")}</a>}
          {user && <a href="/notifications" className={item}>{t("header.notifications")}</a>}
          {user && <a href="/messages" className={item}>{t("header.messages")}</a>}
          <a href="/wishlist" className={item}>{t("header.wishlist")}</a>
          <a href="/help" className={item}>{t("footer.help_center")}</a>
          <div className="px-6 pt-3">
            <LanguageSwitcher id="drawer-language" />
          </div>
        </div>
      </div>
    </div>
  );
}
