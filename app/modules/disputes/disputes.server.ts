// Disputes (server-only). Every change is a database function that checks
// who you are; refunds are MOCK only.
import type { SupabaseClient } from "@supabase/supabase-js";
import { translate, type MessageKey, type Vars } from "../../i18n/translate";

export type DisputeRow = {
  id: string;
  seller_order_id: string;
  order_id: string;
  buyer_id: string;
  store_id: string;
  order_number: string;
  store_name: string;
  reason: string;
  description: string;
  requested_refund_minor: number;
  status: "open" | "seller_declined" | "escalated" | "resolved" | "closed";
  resolution: string | null;
  resolved_by: string | null;
  refund_minor: number;
  resolution_note: string | null;
  seller_deadline: string;
  escalated_at: string | null;
  resolved_at: string | null;
  created_at: string;
  stores: { owner_id: string } | null;
};
export const DISPUTE_COLUMNS =
  "id, seller_order_id, order_id, buyer_id, store_id, order_number, store_name, reason, description, requested_refund_minor, status, resolution, resolved_by, refund_minor, resolution_note, seller_deadline, escalated_at, resolved_at, created_at, stores(owner_id)";

export type DisputeMessage = { id: number; author_role: "buyer" | "seller" | "staff" | "system"; body: string; created_at: string };

export async function getDispute(supabase: SupabaseClient, id: string) {
  const { data: d } = await supabase.from("disputes").select(DISPUTE_COLUMNS).eq("id", id).maybeSingle();
  if (!d) return null;
  const [{ data: msgs }, { data: refundable }] = await Promise.all([
    supabase.from("dispute_messages").select("id, author_role, body, created_at").eq("dispute_id", id).order("created_at").limit(300),
    supabase.rpc("dispute_refundable", { target_seller_order: (d as unknown as DisputeRow).seller_order_id }),
  ]);
  return {
    dispute: d as unknown as DisputeRow,
    messages: (msgs as DisputeMessage[] | null) ?? [],
    refundableMinor: typeof refundable === "number" ? refundable : Number(refundable ?? 0),
  };
}

type Translator = (key: MessageKey, vars?: Vars) => string;
const ENGLISH: Translator = (key, vars) => translate("en", key, vars);

// Pass serverT(request) to get the message in the visitor's language.
export function disputeErrorText(message: string, t: Translator = ENGLISH) {
  const [code, detail] = message.split(":");
  const birr = (m: string | undefined) => `${(Number(m) / 100).toLocaleString("en", { minimumFractionDigits: 2 })} ETB`;
  switch (code) {
    case "INVALID_AMOUNT": return t("disp.err_invalid_amount", { max: birr(detail) });
    case "REFUND_TOO_LARGE": return t("disp.err_too_large", { max: birr(detail) });
    case "INVALID_DESCRIPTION": return t("disp.err_description");
    case "INVALID_MESSAGE": return t("disp.err_message");
    case "DISPUTE_EXISTS": return t("disp.err_exists");
    case "TOO_MANY_DISPUTES": return t("disp.err_too_many");
    case "NOT_DISPUTABLE": return t("disp.err_not_disputable");
    case "NOTHING_TO_REFUND": return t("disp.all_refunded");
    case "TOO_LATE": return t("disp.err_too_late");
    case "CANNOT_ESCALATE_YET": return t("disp.err_cannot_escalate");
    case "NOT_WAITING_FOR_SELLER": return t("disp.err_not_waiting");
    case "DISPUTE_CLOSED": return t("disp.err_closed");
    case "TOO_MANY_MESSAGES": return t("disp.err_too_many_msgs");
    case "REASON_REQUIRED": return t("disp.err_reason_required");
    case "NOT_ALLOWED": return t("disp.err_not_allowed");
    case "ACCOUNT_SUSPENDED": return t("disp.err_suspended");
    default: return t("common.try_again");
  }
}
