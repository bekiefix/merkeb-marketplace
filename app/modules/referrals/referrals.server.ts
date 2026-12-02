// Referral program (server-only).
import type { SupabaseClient } from "@supabase/supabase-js";

export const REF_COOKIE = "marzeneb_ref";
const CODE = /^[A-Z0-9]{8}$/;
const THIRTY_DAYS = 60 * 60 * 24 * 30;

export function cleanCode(value: string | null | undefined) {
  const code = (value ?? "").trim().toUpperCase();
  return CODE.test(code) ? code : null;
}

/** The invite code remembered from /r/CODE (if any). */
export function readRefCookie(request: Request) {
  const cookie = request.headers.get("Cookie") ?? "";
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${REF_COOKIE}=([A-Za-z0-9]{8})(?:;|$)`));
  return cleanCode(match?.[1]);
}

export function refCookieHeader(code: string, request: Request) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${REF_COOKIE}=${code}; Max-Age=${THIRTY_DAYS}; Path=/; HttpOnly; SameSite=Lax${secure}`;
}

export function clearRefCookieHeader() {
  return `${REF_COOKIE}=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax`;
}

/** "Abebe" for a valid code, null otherwise. */
export async function getInviterName(supabase: SupabaseClient, code: string | null) {
  if (!code) return null;
  const { data } = await supabase.rpc("referral_inviter_name", { code });
  return typeof data === "string" ? data : null;
}

export type Voucher = {
  id: string;
  amount_minor: number;
  min_order_minor: number;
  reason: "referral_inviter" | "referral_welcome";
  status: "available" | "reserved" | "used" | "cancelled";
  expires_at: string;
  created_at: string;
};

export async function listMyVouchers(supabase: SupabaseClient) {
  const { data } = await supabase
    .from("vouchers")
    .select("id, amount_minor, min_order_minor, reason, status, expires_at, created_at")
    .order("created_at", { ascending: false })
    .limit(100);
  return (data as Voucher[] | null) ?? [];
}

/** Rewards that can be used right now. */
export async function listUsableVouchers(supabase: SupabaseClient) {
  const now = Date.now();
  return (await listMyVouchers(supabase)).filter((v) => v.status === "available" && new Date(v.expires_at).getTime() > now);
}
