import { useEffect, useRef } from "react";
import { useLocation } from "react-router";
import { rememberVisitSource } from "../lib/visit-source";
import { rememberAffiliateFromUrl } from "../lib/affiliate-visit";

// Counts a page view each time a page opens (Marzeneb's own counter — no cookies).
// People who ask browsers not to be tracked (Do Not Track / Global Privacy Control) are skipped.
export function VisitBeacon() {
  const { pathname } = useLocation();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) rememberVisitSource(); // for "orders from Facebook" (kept in this tab only)
    rememberAffiliateFromUrl(); // ?aff=handle links from affiliate marketers (this browser, a few days)
    const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
    if (nav.globalPrivacyControl || nav.doNotTrack === "1") return;
    const isEntry = first.current;
    first.current = false;
    const body = JSON.stringify({
      p: pathname,
      e: isEntry,
      r: isEntry ? document.referrer || null : null,
      u: isEntry ? new URLSearchParams(window.location.search).get("utm_source") : null,
    });
    try {
      if (!navigator.sendBeacon?.("/api/hit", new Blob([body], { type: "application/json" }))) {
        void fetch("/api/hit", { method: "POST", body, headers: { "Content-Type": "application/json" }, keepalive: true }).catch(() => {});
      }
    } catch {
      /* counting must never break the page */
    }
  }, [pathname]);
  return null;
}
