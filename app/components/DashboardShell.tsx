import { useEffect, useRef, useState, type ReactNode } from "react";
import { Form, useFetcher, useLocation } from "react-router";
import { Avatar } from "./Avatar";
import { Logo } from "./Logo";
import { useT } from "../i18n/useT";
import { isActive, navFor, type Area, type NavItem } from "../modules/dashboard/nav";
import type { HeaderUser } from "../modules/auth/session.server";

type Props = {
  area: Area;
  headerUser: HeaderUser;
  roles: string[];
  email: string;
  store: { name: string; slug: string; logoUrl: string | null; status: string } | null;
  courier: boolean;
  affiliate?: boolean;
  badges: Record<string, number>;
  theme: "light" | "dark";
  themeCookie: string;
  children: ReactNode;
};

const AREA_TITLE: Record<Area, string> = { account: "dash.my_account", seller: "dash.seller", courier: "dash.courier", affiliate: "dash.affiliate", admin: "dash.staff" };

/** Menu labels: "account" items are translation keys, the rest are English. */
function useLabel() {
  const t = useT();
  return (s: string) => (/^[a-z]+\.[a-z_]+$/.test(s) ? t(s as Parameters<typeof t>[0]) : s);
}

function Badge({ n }: { n?: number }) {
  if (!n) return null;
  return <span className="ms-auto min-w-5 rounded-full bg-red-600 px-1.5 text-center text-[11px] font-bold leading-5 text-white">{n > 99 ? "99+" : n}</span>;
}

export function DashboardShell({ area, headerUser, roles, store, courier, affiliate = false, badges, theme: initialTheme, themeCookie, children }: Props) {
  const t = useT();
  const label = useLabel();
  const { pathname } = useLocation();
  const [drawer, setDrawer] = useState(false);
  const [theme, setTheme] = useState(initialTheme);
  const groups = navFor(area, roles);
  const tabs = groups.flatMap((g) => g.items).filter((i) => i.tab).slice(0, 4);

  useEffect(() => setDrawer(false), [pathname]);
  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.cookie = `${themeCookie}=${next}; path=/; max-age=31536000; samesite=lax`;
  };

  const roleText = area === "admin" ? roles.join(" · ") : area === "seller" ? "Seller" : area === "courier" ? "Courier" : area === "affiliate" ? "Affiliate marketer" : t("dash.role_buyer");

  const sidebar = (
    <nav aria-label={t(AREA_TITLE[area] as "dash.my_account")} className="flex h-full flex-col">
      <a href="/" className="flex items-center gap-2 px-5 py-4" aria-label={t("dash.back_market")}>
        <Logo size={28} className="dash-logo-light" />
        <Logo size={28} variant="white" className="dash-logo-dark" />
      </a>

      {/* Profile card */}
      <div className="mx-3 rounded-2xl bg-gradient-to-br from-brand-700 to-brand-900 p-4 text-white shadow-sm">
        <div className="flex items-center gap-3">
          <Avatar name={area === "seller" && store ? store.name : headerUser.displayName} url={area === "seller" && store ? store.logoUrl : headerUser.avatarUrl} size={44} />
          <div className="min-w-0">
            <p className="truncate font-semibold">{area === "seller" && store ? store.name : headerUser.displayName}</p>
            <p className="truncate text-xs capitalize text-brand-100">{roleText}</p>
          </div>
        </div>
        {area === "seller" && store && (
          <a href={`/store/${store.slug}`} className="mt-3 block rounded-lg bg-white/15 px-3 py-1.5 text-center text-xs font-semibold hover:bg-white/25">
            {t("dash.view_store")} ↗
          </a>
        )}
        {area === "account" && (
          <a href="/account/profile" className="mt-3 block rounded-lg bg-white/15 px-3 py-1.5 text-center text-xs font-semibold hover:bg-white/25">{t("dash.photos")}</a>
        )}
      </div>

      <div className="mt-4 flex-1 space-y-5 overflow-y-auto px-3 pb-4">
        {groups.map((g, i) => (
          <div key={i}>
            {g.title && <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{label(g.title)}</p>}
            <ul className="space-y-0.5">
              {g.items.map((item) => <NavLink key={item.href} item={item} pathname={pathname} badges={badges} />)}
            </ul>
          </div>
        ))}
      </div>
      <a href="/" className="m-3 rounded-xl px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">← {t("dash.back_market")}</a>
    </nav>
  );

  return (
    <div className={`mz-dash ${theme === "dark" ? "dash-dark" : ""} min-h-screen bg-slate-50 text-ink`}>
      {/* Sidebar: always visible on big screens */}
      <aside className="dash-side fixed inset-y-0 start-0 z-30 hidden w-64 border-e border-slate-200 bg-white lg:block">{sidebar}</aside>
      {drawer && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label={t("dash.menu")}>
          <button type="button" tabIndex={-1} aria-label={t("video.close")} onClick={() => setDrawer(false)} className="absolute inset-0 h-full w-full bg-black/50" />
          <aside className="dash-side mz-drawer absolute inset-y-0 start-0 w-72 max-w-[85vw] bg-white shadow-2xl">{sidebar}</aside>
        </div>
      )}

      <div className="lg:ps-64">
        {/* Top bar */}
        <header className="dash-top sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur sm:px-6">
          <button type="button" onClick={() => setDrawer(true)} aria-label={t("dash.open_menu")} className="rounded-lg p-2 text-xl hover:bg-slate-100 lg:hidden">☰</button>
          <p className="hidden text-sm font-semibold text-slate-500 md:block">{t(AREA_TITLE[area] as "dash.my_account")}</p>
          <DashSearch area={area} />
          <div className="ms-auto flex items-center gap-1 sm:gap-2">
            <button type="button" onClick={toggleTheme} aria-label={theme === "dark" ? t("dash.light") : t("dash.dark")} title={theme === "dark" ? t("dash.light") : t("dash.dark")}
              className="rounded-full p-2 text-lg hover:bg-slate-100">{theme === "dark" ? "☀️" : "🌙"}</button>
            <a href="/notifications" aria-label={t("header.notifications")} className="relative rounded-full p-2 text-lg hover:bg-slate-100">
              🔔{badges.notifications > 0 && <span className="absolute end-0.5 top-0.5 h-2.5 w-2.5 rounded-full bg-red-600 ring-2 ring-white" />}
            </a>
            <ProfileMenu user={headerUser} store={!!store} courier={courier} affiliate={affiliate} staff={roles} />
          </div>
        </header>

        <div className="dash-main pb-24 lg:pb-10">{children}</div>
      </div>

      {/* Phones: bottom tab bar */}
      <nav aria-label={t("dash.menu")} className="dash-top fixed inset-x-0 bottom-0 z-30 grid border-t border-slate-200 bg-white lg:hidden"
        style={{ gridTemplateColumns: `repeat(${tabs.length + 1}, minmax(0, 1fr))` }}>
        {tabs.map((item) => {
          const on = isActive(item, pathname);
          return (
            <a key={item.href} href={item.href} aria-current={on ? "page" : undefined}
              className={`relative flex flex-col items-center gap-0.5 py-2 text-[11px] font-semibold ${on ? "text-brand-700" : "text-slate-500"}`}>
              <span className="text-lg leading-none">{item.icon}</span>
              <span className="w-full truncate px-1 text-center">{label(item.label)}</span>
              {item.badge && badges[item.badge] > 0 && <span className="absolute end-1/4 top-1 h-2 w-2 rounded-full bg-red-600" />}
            </a>
          );
        })}
        <button type="button" onClick={() => setDrawer(true)} className="flex flex-col items-center gap-0.5 py-2 text-[11px] font-semibold text-slate-500">
          <span className="text-lg leading-none">☰</span>{t("dash.menu")}
        </button>
      </nav>
    </div>
  );
}

function NavLink({ item, pathname, badges }: { item: NavItem; pathname: string; badges: Record<string, number> }) {
  const label = useLabel();
  const on = isActive(item, pathname);
  return (
    <li>
      <a href={item.href} aria-current={on ? "page" : undefined}
        className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition ${on ? "bg-brand-50 text-brand-800 ring-1 ring-brand-100" : "text-slate-600 hover:bg-slate-100 hover:text-ink"}`}>
        <span aria-hidden="true" className="w-5 text-center">{item.icon}</span>
        <span className="truncate">{label(item.label)}</span>
        <Badge n={item.badge ? badges[item.badge] : 0} />
      </a>
    </li>
  );
}

// Search box: finds orders, listings, users… depending on the dashboard
type Hit = { href: string; title: string; sub: string; icon: string };
function DashSearch({ area }: { area: Area }) {
  const t = useT();
  const f = useFetcher<{ hits: Hit[] }>();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    window.clearTimeout(timer.current);
    if (q.trim().length < 2) return;
    timer.current = window.setTimeout(() => f.load(`/api/dash-search?area=${area}&q=${encodeURIComponent(q.trim())}`), 250);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, area]);
  useEffect(() => {
    const onDown = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, []);
  const hits = q.trim().length >= 2 ? f.data?.hits ?? [] : [];
  return (
    <div ref={box} className="relative min-w-0 flex-1 sm:max-w-md">
      <label htmlFor="dash-search" className="sr-only">{t("dash.search_label")}</label>
      <input id="dash-search" type="search" value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
        placeholder={t("dash.search")} autoComplete="off" role="combobox" aria-expanded={open && hits.length > 0} aria-controls="dash-search-list"
        className="w-full rounded-full border border-slate-200 bg-slate-50 px-4 py-2 text-sm focus:border-brand-400 focus:bg-white focus:outline-none" />
      {open && q.trim().length >= 2 && (
        <ul id="dash-search-list" role="listbox" className="absolute inset-x-0 top-full z-40 mt-1 max-h-96 overflow-y-auto rounded-xl bg-white p-1 shadow-xl ring-1 ring-slate-200">
          {f.state === "loading" && hits.length === 0 && <li className="px-3 py-2 text-sm text-slate-500">{t("mega.loading")}</li>}
          {f.state === "idle" && hits.length === 0 && <li className="px-3 py-2 text-sm text-slate-500">{t("dash.no_results")}</li>}
          {hits.map((h) => (
            <li key={h.href} role="option" aria-selected="false">
              <a href={h.href} className="flex items-center gap-3 rounded-lg px-3 py-2 hover:bg-slate-100">
                <span aria-hidden="true">{h.icon}</span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-ink">{h.title}</span>
                  <span className="block truncate text-xs text-slate-500">{h.sub}</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Avatar menu with links to every area this person has. Also used in the marketplace header. */
export function ProfileMenu({ user, store, courier, affiliate = false, staff, dark = false, label }: { user: { displayName: string; avatarUrl?: string | null }; store: boolean; courier: boolean; affiliate?: boolean; staff: string[]; dark?: boolean; label?: ReactNode }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("pointerdown", onDown); window.removeEventListener("keydown", onKey); };
  }, [open]);
  const item = "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-ink hover:bg-slate-100";
  const staffHome = staff.includes("admin") || staff.includes("moderator") ? "/admin" : staff.includes("support") ? "/admin/support" : "/admin/design";
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu" aria-label={t("dash.profile_menu")}
        className={`flex items-center gap-2 rounded-full p-0.5 pe-2 ${dark ? "hover:bg-white/10" : "hover:bg-slate-100"}`}>
        <Avatar name={user.displayName} url={user.avatarUrl ?? null} size={label ? 28 : 34} />
        {label}
        <span aria-hidden="true" className={`text-xs ${dark ? "text-white" : "text-slate-500"}`}>▾</span>
      </button>
      {open && (
        <div role="menu" className="dash-pop absolute end-0 top-full z-50 mt-2 w-64 rounded-2xl bg-white p-2 text-ink shadow-xl ring-1 ring-slate-200">
          <p className="truncate px-3 pb-2 pt-1 text-sm font-semibold">{user.displayName}</p>
          <a role="menuitem" href="/account" className={item}>👤 {t("dash.my_account")}</a>
          <a role="menuitem" href="/orders" className={item}>📦 {t("dash.my_orders")}</a>
          <a role="menuitem" href="/seller" className={item}>🏪 {store ? t("dash.seller") : t("dash.open_store")}</a>
          <a role="menuitem" href={courier ? "/courier" : "/courier/apply"} className={item}>🛵 {courier ? t("dash.courier") : t("dash.become_courier")}</a>
          {affiliate && <a role="menuitem" href="/affiliate" className={item}>🎥 {t("dash.affiliate")}</a>}
          {staff.length > 0 && <a role="menuitem" href={staffHome} className={item}>🛡️ {t("dash.staff")}</a>}
          <div className="my-1 border-t border-slate-100" />
          <a role="menuitem" href="/" className={item}>🛍️ {t("dash.back_market")}</a>
          <Form method="post" action="/logout">
            <button role="menuitem" className={`${item} w-full text-start text-red-700`}>↪ {t("dash.sign_out")}</button>
          </Form>
        </div>
      )}
    </div>
  );
}
