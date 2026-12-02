import { useEffect, useState } from "react";
import { useT } from "../i18n/useT";

// "Install the Marzeneb app" (Progressive Web App).
// The browser announces that Marzeneb can be installed with a
// "beforeinstallprompt" event. A tiny script in root.tsx saves that event in
// window.__marzenebInstall (it can arrive before React is ready).

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

declare global {
  interface Window {
    __marzenebInstall?: InstallPromptEvent | null;
  }
}

function isStandalone() {
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIosSafari() {
  const ua = navigator.userAgent;
  const ios = /iphone|ipad|ipod/i.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
  return ios && /safari/i.test(ua) && !/crios|fxios|edgios/i.test(ua);
}

/** Can Marzeneb be installed right now? ("prompt" = button works, "ios" = show instructions) */
export function useInstallState() {
  const [state, setState] = useState<"none" | "prompt" | "ios" | "installed">("none");

  useEffect(() => {
    if (isStandalone()) return setState("installed");
    const update = () => setState(window.__marzenebInstall ? "prompt" : isIosSafari() ? "ios" : "none");
    const installed = () => setState("installed");
    update();
    window.addEventListener("marzeneb:installable", update);
    window.addEventListener("marzeneb:installed", installed);
    return () => {
      window.removeEventListener("marzeneb:installable", update);
      window.removeEventListener("marzeneb:installed", installed);
    };
  }, []);

  async function install() {
    const event = window.__marzenebInstall;
    if (!event) return;
    await event.prompt();
    const { outcome } = await event.userChoice;
    window.__marzenebInstall = null; // the browser allows one prompt per event
    setState(outcome === "accepted" ? "installed" : "none");
  }

  return { state, install };
}

/** Small button for the footer. Shows nothing when installing isn't possible. */
export function InstallAppButton() {
  const t = useT();
  const { state, install } = useInstallState();
  if (state === "prompt") {
    return (
      <button type="button" onClick={install} className="rounded-full bg-gold-400 px-4 py-2 text-sm font-semibold text-ink hover:bg-gold-300">
        {t("pwa.install")}
      </button>
    );
  }
  if (state === "ios") return <p className="text-xs text-brand-200">{t("pwa.ios_hint")}</p>;
  return null;
}

const DISMISS_KEY = "marzeneb_install_dismissed";

/** A card on the home page. "Not now" hides it for 30 days on this device. */
export function InstallBanner() {
  const t = useT();
  const { state, install } = useInstallState();
  const [hidden, setHidden] = useState(true);

  useEffect(() => {
    try {
      const until = Number(localStorage.getItem(DISMISS_KEY) ?? 0);
      setHidden(Date.now() < until);
    } catch {
      setHidden(false);
    }
  }, []);

  function dismiss() {
    setHidden(true);
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now() + 30 * 24 * 60 * 60 * 1000));
    } catch {
      /* private mode: just hide for now */
    }
  }

  if (hidden || (state !== "prompt" && state !== "ios")) return null;
  return (
    <section className="mx-auto max-w-6xl px-4 pt-8">
      <div className="flex flex-wrap items-center gap-4 rounded-2xl bg-white p-5 ring-1 ring-brand-100">
        <img src="/icons/icon-192.png" alt="" width={56} height={56} className="h-14 w-14 rounded-2xl" />
        <div className="min-w-0 flex-1">
          <p className="font-bold text-ink">{t("pwa.banner_title")}</p>
          <p className="text-sm text-slate-600">{state === "ios" ? t("pwa.ios_hint") : t("pwa.banner_text")}</p>
        </div>
        <div className="flex items-center gap-2">
          {state === "prompt" && (
            <button type="button" onClick={install} className="rounded-full bg-brand-700 px-5 py-2 text-sm font-semibold text-white hover:bg-brand-600">
              {t("pwa.install_short")}
            </button>
          )}
          <button type="button" onClick={dismiss} className="rounded-full px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">
            {state === "ios" ? t("pwa.close") : t("pwa.not_now")}
          </button>
        </div>
      </div>
    </section>
  );
}

/** Thin bar at the bottom of the screen when the internet connection drops. */
export function ConnectionBanner() {
  const t = useT();
  const [status, setStatus] = useState<"online" | "offline" | "back">("online");

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const offline = () => {
      clearTimeout(timer);
      setStatus("offline");
    };
    const online = () => {
      setStatus((s) => (s === "offline" ? "back" : "online"));
      timer = setTimeout(() => setStatus("online"), 3000);
    };
    if (!navigator.onLine) offline();
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
    };
  }, []);

  if (status === "online") return null;
  return (
    <div
      role="status"
      className={`fixed inset-x-0 bottom-0 z-50 px-4 py-3 text-center text-sm font-semibold ${status === "offline" ? "bg-ink text-white" : "bg-brand-700 text-white"}`}
    >
      {status === "offline" ? t("net.offline") : t("net.online")}
    </div>
  );
}
