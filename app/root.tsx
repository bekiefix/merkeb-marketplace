import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  data,
  useRouteLoaderData,
} from "react-router";

import type { Route } from "./+types/root";
import { getTestMode } from "./modules/payments/site-mode.server";
import { getMarket } from "./modules/market/market.server";
import { CountryBanner, PrototypeBar } from "./components/Market";
import { getSiteUrl, getVerification } from "./modules/seo/seo.server";
import { assistantOn } from "./modules/assistant/enabled.server";
import { AssistantBubble } from "./components/AssistantBubble";
import { getPublicDesign } from "./modules/design/design.server";
import { facebookLoginEnabled } from "./lib/facebook-auth.server";
import "./app.css";
import { DEFAULT_LOCALE, dirOf, fontFor, isLocale } from "./i18n/locales";
import { getLocale } from "./modules/i18n/locale.server";
import { ConnectionBanner } from "./components/InstallApp";
import { VisitBeacon } from "./components/VisitBeacon";
import { useT } from "./i18n/useT";
import { useNonce } from "./lib/nonce";

// Small script that must run before React starts (see components/InstallApp.tsx).
// It is a fixed text written by us — never put user data in it.
const PWA_SCRIPT = `// Marzeneb app (PWA): remember the "can install" event and start the service worker.
(function () {
  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    window.__marzenebInstall = e;
    window.dispatchEvent(new Event("marzeneb:installable"));
  });
  window.addEventListener("appinstalled", function () {
    window.__marzenebInstall = null;
    window.dispatchEvent(new Event("marzeneb:installed"));
  });
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(function () {});
    });
  }
})();`;

// Runs for every page: which language to show, and whether payments are simulated (test databases only).
export async function loader({ request }: Route.LoaderArgs) {
  return data(
    {
      locale: getLocale(request),
      testMode: await getTestMode(),
      siteUrl: getSiteUrl(request),
      verify: getVerification(),
      assistant: await assistantOn(),
      // Colours, logo, menu and footer chosen by the Designer (cached a minute)
      design: await getPublicDesign(),
      // The button shows when Facebook is on in Supabase AND the Designer's switch is on
      facebookLogin: (await getPublicDesign()).facebookLogin && (await facebookLoginEnabled()),
      // Local (Ethiopia) or Global, this visitor's country, and whether they can buy here
      market: await getMarket(request),
    },
    { headers: { Vary: "Cookie, Accept-Language, CF-IPCountry" } },
  );
}

export const links: Route.LinksFunction = () => [
  { rel: "manifest", href: "/manifest.webmanifest" },
  { rel: "icon", href: "/icons/icon.svg", type: "image/svg+xml" },
  { rel: "apple-touch-icon", href: "/icons/apple-touch-icon.png" },
  { rel: "preconnect", href: "https://fonts.googleapis.com" },
  {
    rel: "preconnect",
    href: "https://fonts.gstatic.com",
    crossOrigin: "anonymous",
  },
  {
    rel: "stylesheet",
    href: "https://fonts.googleapis.com/css2?family=Inter:ital,opsz,wght@0,14..32,100..900;1,14..32,100..900&display=swap",
  },
];

export function Layout({ children }: { children: React.ReactNode }) {
  const rootData = useRouteLoaderData("root") as
    | { locale?: string; verify?: { google: string | null; bing: string | null }; design?: { css: string; brand: string; font?: string } }
    | undefined;
  const locale = isLocale(rootData?.locale) ? rootData.locale : DEFAULT_LOCALE;
  const extraFont = fontFor(locale);
  const nonce = useNonce();
  return (
    <html lang={locale} dir={dirOf(locale)}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="theme-color" content={rootData?.design?.brand ?? "#0f4c4a"} />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-title" content="Marzeneb" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        {/* Proves to Google Search Console / Bing Webmaster Tools that you own the site */}
        {rootData?.verify?.google && <meta name="google-site-verification" content={rootData.verify.google} />}
        {rootData?.verify?.bing && <meta name="msvalidate.01" content={rootData.verify.bing} />}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: PWA_SCRIPT }} />
        {extraFont && <link rel="stylesheet" href={extraFont} />}
        {rootData?.design?.font === "noto" && <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans:wght@400;500;600;700&display=swap" />}
        <Meta />
        <Links />
        {/* The Designer's colours, font and corners (only safe CSS values reach this — see themeCss) */}
        {rootData?.design?.css && <style nonce={nonce} dangerouslySetInnerHTML={{ __html: rootData.design.css }} />}
      </head>
      <body>
        {children}
        <ScrollRestoration nonce={nonce} />
        <Scripts nonce={nonce} />
      </body>
    </html>
  );
}

export default function App() {
  return (
    <>
      <PrototypeBar position="top" />
      <CountryBanner />
      <Outlet />
      <PrototypeBar position="bottom" />
      <ConnectionBanner />
      <VisitBeacon />
      <AssistantBubble />
    </>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const t = useT();
  const offline = typeof navigator !== "undefined" && !navigator.onLine;
  const notFound = isRouteErrorResponse(error) && error.status === 404;
  let stack: string | undefined;
  if (import.meta.env.DEV && error instanceof Error) stack = error.stack;

  const icon = offline ? "📡" : notFound ? "🧭" : "⚠️";
  const title = offline ? t("err.offline_title") : notFound ? t("err.not_found_title") : t("err.generic_title");
  const text = offline ? t("err.offline_text") : notFound ? t("err.not_found_text") : t("err.generic_text");

  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-16 text-center">
      <p className="text-5xl" aria-hidden="true">{icon}</p>
      <h1 className="mt-4 text-2xl font-bold text-ink">{title}</h1>
      <p className="mt-2 max-w-md text-slate-600">{text}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        {!notFound && (
          <button type="button" onClick={() => window.location.reload()} className="rounded-full bg-brand-700 px-6 py-2.5 font-semibold text-white hover:bg-brand-600">
            {t("err.try_again")}
          </button>
        )}
        <a href="/" className="rounded-full border border-brand-200 bg-white px-6 py-2.5 font-semibold text-brand-800 hover:bg-brand-50">
          {t("common.back_home")}
        </a>
      </div>
      {stack && (
        <pre className="mt-8 w-full max-w-3xl overflow-x-auto rounded-xl bg-white p-4 text-start text-xs">
          <code>{stack}</code>
        </pre>
      )}
    </main>
  );
}
