import type { SupabaseClient } from "@supabase/supabase-js";
import type { Report } from "./report";

/** Loads a report. scope "admin" (staff) or "seller" (the signed-in seller's store). */
export async function loadReport(supabase: SupabaseClient, scope: "admin" | "seller", from: string, to: string) {
  const { data, error } = await supabase.rpc(scope === "admin" ? "admin_analytics" : "seller_analytics", { from_date: from, to_date: to });
  if (error) {
    console.error("analytics failed", scope, error.message);
    return null;
  }
  return data as Report;
}
