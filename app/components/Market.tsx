// Local / Global market: the "prototype" bar, the "not in your country" banner,
// the country picker and "≈ $12.40" price estimates.
import { Form, useLocation, useRouteLoaderData } from "react-router";
import { ALL_COUNTRIES, approxText, countryName, DEFAULT_MARKET, flag, resolveMarket, type Market } from "../modules/market/market";
import { useLocale, useT } from "../i18n/useT";

const FALLBACK = resolveMarket(DEFAULT_MARKET, "ET", false, []);

export function useMarket(): Market {
  const root = useRouteLoaderData("root") as { market?: Market } | undefined;
  return root?.market ?? FALLBACK;
}

/** Shown at the top of every page and again below the footer. */
export function PrototypeBar({ position }: { position: "top" | "bottom" }) {
  const market = useMarket();
  const t = useT();
  if (!market.prototype) return null;
  return (
    <div role={position === "top" ? "status" : undefined}
      className="bg-amber-400 px-4 py-1.5 text-center text-xs font-bold uppercase tracking-wide text-ink sm:text-sm">
      🧪 {t("market.prototype")}
      <span className="ms-2 font-medium normal-case tracking-normal">{t("market.prototype_note")}</span>
    </div>
  );
}

/** "Marzeneb is not available in your country yet — coming soon" (browsing still works). */
export function CountryBanner() {
  const market = useMarket();
  const t = useT();
  const locale = useLocale();
  if (market.canBuy) return null;
  const name = countryName(market.country, locale);
  return (
    <div className="bg-ink px-4 py-2 text-center text-sm text-white">
      <span className="font-semibold">{flag(market.country)} {market.open ? t("market.not_live_yet") : market.mode === "local" ? t("market.local_only") : t("market.not_available")}</span>
      <span className="ms-2 text-white/75">{t("market.browse_only", { country: name })}</span>
      <a href="#country" className="ms-2 font-semibold text-gold-300 underline">{t("market.change_country")}</a>
    </div>
  );
}

/** "≈ $12.40" next to a Birr price, for visitors abroad when Global is on. */
export function ApproxPrice({ amountMinor, className = "" }: { amountMinor: number; className?: string }) {
  const market = useMarket();
  const locale = useLocale();
  const text = approxText(amountMinor, market, locale);
  if (!text) return null;
  return <span className={`text-sm font-normal text-slate-500 ${className}`}>{text}</span>;
}

/** Footer: which country am I shopping from? */
export function CountryPicker({ dark = true }: { dark?: boolean }) {
  const market = useMarket();
  const t = useT();
  const locale = useLocale();
  const { pathname, search } = useLocation();
  const names = ALL_COUNTRIES.map((c) => [c, countryName(c, locale)] as const).sort((a, b) => a[1].localeCompare(b[1], locale));
  return (
    <Form method="post" action="/api/country" id="country" className="flex items-center gap-2 text-sm">
      <input type="hidden" name="back" value={pathname + search} />
      <label htmlFor="country-select" className={dark ? "text-white/70" : "text-slate-600"}>{t("market.your_country")}</label>
      <select id="country-select" name="country" defaultValue={market.country}
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
        className={`rounded-lg px-2 py-1 text-sm ${dark ? "bg-white/10 text-white ring-1 ring-white/20 [&>option]:text-ink" : "border border-slate-300 bg-white"}`}>
        {names.map(([code, name]) => (
          <option key={code} value={code}>{flag(code)} {name}{market.openCountries.includes(code) || code === "ET" ? "" : " · " + t("market.soon")}</option>
        ))}
      </select>
      <noscript><button className="rounded bg-white/20 px-2">OK</button></noscript>
    </Form>
  );
}
