// Disputes (server-only). Every change is a database function that checks
// who you are; refunds are MOCK only.
import type { SupabaseClient } from "@supabase/supabase-js";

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

export function disputeErrorText(message: string) {
  const [code, detail] = message.split(":");
  const birr = (m: string | undefined) => `${(Number(m) / 100).toLocaleString("en", { minimumFractionDigits: 2 })} ETB`;
  switch (code) {
    case "INVALID_AMOUNT": return `Enter an amount between 0.01 and ${birr(detail)}.`;
    case "REFUND_TOO_LARGE": return `The most that can be refunded is ${birr(detail)}.`;
    case "INVALID_DESCRIPTION": return "Describe the problem (10 to 2,000 characters).";
    case "INVALID_MESSAGE": return "Write a message (at least 5 characters for an answer).";
    case "DISPUTE_EXISTS": return "There is already an open dispute for this order.";
    case "TOO_MANY_DISPUTES": return "This order has had 3 disputes already. Please contact support.";
    case "NOT_DISPUTABLE": return "This order can't be disputed (it isn't paid, or it was already refunded).";
    case "NOTHING_TO_REFUND": return "Everything for this order was already refunded.";
    case "TOO_LATE": return "Disputes can be opened up to 30 days after the order. Please contact support.";
    case "CANNOT_ESCALATE_YET": return "You can ask Merkeb to decide after the seller declines, or if they don't answer within 3 days.";
    case "NOT_WAITING_FOR_SELLER": return "The seller can't answer at this stage.";
    case "DISPUTE_CLOSED": return "This dispute is finished.";
    case "TOO_MANY_MESSAGES": return "You're sending messages too quickly. Wait a little.";
    case "REASON_REQUIRED": return "Write the reason for your decision (at least 5 characters).";
    case "NOT_ALLOWED": return "Your role can't do this.";
    case "ACCOUNT_SUSPENDED": return "Your account is suspended. Please contact support.";
    default: return "Something went wrong. Please try again.";
  }
}
