// Phones only: an app-style tab bar at the bottom of the public pages
// (home, search, store and product pages…), like a native shopping app.
// Dashboards have their own tab bar (DashboardShell), and full-screen or
// focused pages (videos, checkout, payment, sign-in) show none.
import { useLocation, useMatches } from "react-router";
import type { MessageKey } from "../i18n/messages/en";
import { useT } from "../i18n/useT";

export const PHONE_TABS: { href: string; icon: string; label: MessageKey; match: (path: string) => boolean }[] = [
  { href: "/", icon: "🏠", label: "tab.home", match: (p) => p === "/" || p.startsWith("/d/") || p.startsWith("/c/") || p.startsWith("/store/") },
  { href: "/search", icon: "🔍", label: "header.search", match: (p) => p.startsWith("/search") },
  { href: "/watch", icon: "🎬", label: "tab.videos", match: (p) => p.startsWith("/watch") },
  { href: "/messages", icon: "💬", label: "header.messages", match: (p) => p.startsWith("/messages") },
  { href: "/account", icon: "👤", label: "tab.account", match: (p) => p.startsWith("/account") },
];

const HIDDEN_PREFIXES = ["/watch", "/checkout", "/pay", "/login", "/signup", "/auth", "/welcome", "/logout", "/download"];

/** Should the phone tab bar show on this page? */
export function showPhoneTabs(pathname: string, routeIds: string[]) {
  if (routeIds.includes("routes/dashboard-layout")) return false;
  return !HIDDEN_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function usePhoneTabs() {
  const { pathname } = useLocation();
  const ids = useMatches().map((m) => m.id);
  return showPhoneTabs(pathname, ids);
}

export function PhoneTabBar() {
  const t = useT();
  const { pathname } = useLocation();
  if (!usePhoneTabs()) return null;
  return (
    <>
      {/* keeps the footer from hiding behind the bar */}
      <div className="h-16 md:hidden" aria-hidden="true" />
      <nav aria-label={t("tab.menu")}
        className="phone-tabs fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-brand-100 bg-white/95 backdrop-blur md:hidden">
        {PHONE_TABS.map((tab) => {
          const on = tab.match(pathname);
          return (
            <a key={tab.href} href={tab.href} aria-current={on ? "page" : undefined}
              className={`flex flex-col items-center gap-0.5 py-2 text-[11px] font-semibold ${on ? "text-brand-700" : "text-slate-500"}`}>
              <span className={`text-lg leading-none ${on ? "" : "opacity-70 grayscale"}`} aria-hidden="true">{tab.icon}</span>
              <span className="w-full truncate px-1 text-center">{t(tab.label)}</span>
              <span className={`h-0.5 w-6 rounded-full ${on ? "bg-gold-400" : "bg-transparent"}`} aria-hidden="true" />
            </a>
          );
        })}
      </nav>
    </>
  );
}
