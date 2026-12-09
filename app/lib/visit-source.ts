// Where did this visit come from (Facebook, Instagram, Telegram, a campaign…)?
// Kept only in this browser tab (sessionStorage, not a cookie) and sent with
// the order, so sellers can see "orders from Facebook". Nothing about the
// person is stored.
import { classifySource } from "../modules/analytics/analytics";

const KEY = "mz_src";

export function rememberVisitSource() {
  try {
    const params = new URLSearchParams(window.location.search);
    let src = classifySource(document.referrer || null, params.get("utm_source"), window.location.hostname);
    if (params.has("fbclid") && (src === "direct" || src === "internal")) src = "facebook"; // Facebook adds fbclid to links
    if (src !== "direct" && src !== "internal" && /^[a-z0-9._-]{1,40}$/.test(src)) sessionStorage.setItem(KEY, src);
  } catch {
    // private mode or blocked storage: skip
  }
}

export function readVisitSource(): string {
  try {
    return sessionStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}
