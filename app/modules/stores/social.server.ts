import type { SupabaseClient } from "@supabase/supabase-js";
import { sortLinks, type SocialLink } from "./social";

/** Social links for one or more stores (by store id). Empty before migration 0038. */
export async function getSocialLinks(supabase: SupabaseClient, storeIds: string[]): Promise<Record<string, SocialLink[]>> {
  const ids = [...new Set(storeIds)].filter(Boolean);
  if (ids.length === 0) return {};
  const { data, error } = await supabase.from("store_social_links").select("store_id, network, handle").in("store_id", ids);
  if (error) return {};
  const out: Record<string, SocialLink[]> = {};
  for (const id of ids) {
    const mine = ((data as { store_id: string; network: string; handle: string }[] | null) ?? []).filter((r) => r.store_id === id);
    if (mine.length) out[id] = sortLinks(mine);
  }
  return out;
}
