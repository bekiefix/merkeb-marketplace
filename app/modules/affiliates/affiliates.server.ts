// Affiliate marketers (server-only helpers).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Offer } from "./affiliates";

export type Program = { live: boolean; enabled: boolean; platformPayments: boolean; attributionDays: number; maxPercentBps: number; ready: boolean };

/** Is the program on? (ready=false: migration 0045 not run yet) */
export async function getProgram(supabase: SupabaseClient): Promise<Program> {
  const { data, error } = await supabase.rpc("affiliate_program");
  const row = (data as { live: boolean; enabled: boolean; platform_payments: boolean; attribution_days: number; max_percent_bps: number }[] | null)?.[0];
  if (error || !row) return { live: false, enabled: false, platformPayments: false, attributionDays: 7, maxPercentBps: 5000, ready: false };
  return {
    live: row.live, enabled: row.enabled, platformPayments: row.platform_payments,
    attributionDays: row.attribution_days, maxPercentBps: row.max_percent_bps, ready: true,
  };
}

export type MyAffiliate = {
  handle: string; display_name: string; bio: string | null; socials: string; payout_method: string; payout_provider_name: string | null;
  payout_account_name: string; payout_account_number: string; status: "pending" | "approved" | "rejected" | "suspended";
  status_reason: string | null; visits: number; created_at: string; approved_at: string | null;
};

export async function getMyAffiliate(supabase: SupabaseClient, userId: string): Promise<MyAffiliate | null> {
  const { data } = await supabase.from("affiliates").select("*").eq("user_id", userId).maybeSingle();
  return (data as MyAffiliate | null) ?? null;
}

export async function getOffers(supabase: SupabaseClient, search: string | null, limit = 30, skip = 0): Promise<Offer[]> {
  const { data } = await supabase.rpc("affiliate_offer_list", { search: search || null, how_many: limit, skip });
  return ((data as Offer[] | null) ?? []).map((o) => ({ ...o, price_minor: Number(o.price_minor), fixed_minor: o.fixed_minor == null ? null : Number(o.fixed_minor), approved_videos: Number(o.approved_videos) }));
}

