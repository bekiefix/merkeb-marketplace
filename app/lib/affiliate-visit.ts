// Which affiliate sent this buyer? Kept in this browser (localStorage, not a
// cookie) for up to 30 days; the database only counts it if it is newer than
// the admin's attribution window (7 days by default). Nothing about the buyer
// is stored here: just the affiliate's handle, the video and the time.
import { cleanAffiliateVisit, type AffiliateVisit } from "../modules/affiliates/affiliates";

const KEY = "mz_aff";

export function rememberAffiliate(handle: string, videoId?: string | null) {
  const visit = cleanAffiliateVisit({ h: handle, v: videoId ?? null, at: Date.now() });
  if (!visit) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(visit));
  } catch {
    // private mode or blocked storage: skip
  }
}

/** A link like marzeneb…/listing/x?aff=hana remembers "hana". */
export function rememberAffiliateFromUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    const h = params.get("aff");
    if (h) rememberAffiliate(h, params.get("av"));
  } catch {
    /* ignore */
  }
}

export function readAffiliate(now = Date.now()): AffiliateVisit | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? cleanAffiliateVisit(JSON.parse(raw), now) : null;
  } catch {
    return null;
  }
}
