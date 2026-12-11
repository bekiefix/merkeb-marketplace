// "Turn on phone notifications" — asks the browser/app for permission, then
// saves this phone's push address. Shown on the Notifications page.
import { useEffect, useState } from "react";
import { useT } from "../i18n/useT";

type State = "loading" | "unsupported" | "blocked" | "off" | "on" | "busy" | "error";

function keyBytes(b64url: string) {
  const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64url.length + 3) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}
function b64url(buf: ArrayBuffer | null) {
  if (!buf) return "";
  return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function post(body: Record<string, string>) {
  const res = await fetch("/api/push", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return res.ok;
}

export function PushToggle({ vapidPublicKey }: { vapidPublicKey: string | null }) {
  const t = useT();
  const [state, setState] = useState<State>("loading");
  const isIos = typeof navigator !== "undefined" && /iPhone|iPad|iPod/.test(navigator.userAgent);

  useEffect(() => {
    if (!vapidPublicKey || !("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      setState("unsupported");
      return;
    }
    if (Notification.permission === "denied") { setState("blocked"); return; }
    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => setState(sub ? "on" : "off"))
      .catch(() => setState("off"));
  }, [vapidPublicKey]);

  async function turnOn() {
    if (!vapidPublicKey) return;
    setState("busy");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") { setState(permission === "denied" ? "blocked" : "off"); return; }
      const reg = await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(vapidPublicKey) }));
      const ok = await post({ intent: "subscribe", endpoint: sub.endpoint, p256dh: b64url(sub.getKey("p256dh")), auth: b64url(sub.getKey("auth")) });
      setState(ok ? "on" : "error");
    } catch {
      setState("error");
    }
  }

  async function turnOff() {
    setState("busy");
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await post({ intent: "unsubscribe", endpoint: sub.endpoint });
        await sub.unsubscribe();
      }
      setState("off");
    } catch {
      setState("error");
    }
  }

  if (state === "loading") return null;
  const box = "mt-6 rounded-2xl border border-brand-100 bg-white p-4 text-sm";
  const button = "mt-3 rounded-full px-5 py-2 text-sm font-semibold disabled:opacity-60";

  if (state === "unsupported") {
    return vapidPublicKey ? <p className={`${box} text-slate-600`}>{isIos ? t("push.ios_hint") : t("push.unsupported")}</p> : null;
  }
  if (state === "blocked") return <p className={`${box} text-slate-600`}>🔕 {t("push.blocked")}</p>;

  return (
    <div className={box}>
      <p className="font-semibold text-ink">📲 {state === "on" ? t("push.on") : t("push.intro")}</p>
      {state === "error" && <p role="alert" className="mt-2 text-red-700">{t("push.error")}</p>}
      {state === "on" ? (
        <button type="button" onClick={turnOff} className={`${button} border border-brand-200 text-brand-800 hover:bg-brand-50`}>
          {t("push.turn_off")}
        </button>
      ) : (
        <button type="button" onClick={turnOn} disabled={state === "busy"} className={`${button} bg-brand-700 text-white hover:bg-brand-600`}>
          {t("push.turn_on")}
        </button>
      )}
    </div>
  );
}
