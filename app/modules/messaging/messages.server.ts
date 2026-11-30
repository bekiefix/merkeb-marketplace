// Messaging (server-only). Writes go through database functions that check
// who you are, blocking and anti-spam. Row-level security protects reading.
import type { SupabaseClient } from "@supabase/supabase-js";
import { storeInitials } from "../catalog/store-utils";

export type ConversationSummary = {
  id: string;
  role: "buyer" | "seller";
  otherName: string;
  otherInitials: string;
  preview: string | null;
  lastAt: string | null;
  unread: boolean;
  blocked: boolean;
};

type ConvRow = {
  id: string;
  buyer_id: string;
  store_id: string;
  buyer_name: string;
  last_message_at: string | null;
  last_sender_role: "buyer" | "seller" | null;
  last_message_preview: string | null;
  buyer_last_read_at: string;
  seller_last_read_at: string;
  blocked_by: "buyer" | "seller" | null;
  stores: { name: string; slug: string } | null;
};

const CONV_COLUMNS =
  "id, buyer_id, store_id, buyer_name, last_message_at, last_sender_role, last_message_preview, buyer_last_read_at, seller_last_read_at, blocked_by, stores(name, slug)";

function summarize(row: ConvRow, userId: string): ConversationSummary {
  const role = row.buyer_id === userId ? "buyer" : "seller";
  const otherName = role === "buyer" ? (row.stores?.name ?? "Store") : row.buyer_name;
  const readAt = role === "buyer" ? row.buyer_last_read_at : row.seller_last_read_at;
  const fromOther = row.last_sender_role !== null && row.last_sender_role !== role;
  return {
    id: row.id,
    role,
    otherName,
    otherInitials: storeInitials(otherName),
    preview: row.last_message_preview,
    lastAt: row.last_message_at,
    unread: Boolean(fromOther && row.last_message_at && row.last_message_at > readAt),
    blocked: row.blocked_by !== null,
  };
}

/** All my conversations (as buyer, and as seller if I have a store). */
export async function listConversations(supabase: SupabaseClient, userId: string) {
  const { data } = await supabase
    .from("conversations")
    .select(CONV_COLUMNS)
    .not("last_message_at", "is", null)
    .order("last_message_at", { ascending: false })
    .limit(100);
  return ((data as unknown as ConvRow[] | null) ?? []).map((r) => summarize(r, userId));
}

export type ThreadMessage = {
  id: string;
  mine: boolean;
  sender_role: "buyer" | "seller";
  body: string;
  created_at: string;
  listing: { title: string; slug: string } | null;
  orderNumber: string | null;
};

export async function getThread(supabase: SupabaseClient, conversationId: string, userId: string) {
  const { data: conv } = await supabase.from("conversations").select(CONV_COLUMNS).eq("id", conversationId).maybeSingle();
  if (!conv) return null;
  const row = conv as unknown as ConvRow;

  const { data: msgs } = await supabase
    .from("messages")
    .select("id, sender_id, sender_role, body, created_at, listings(title, slug), seller_orders(order_number)")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(100);

  const messages: ThreadMessage[] = ((msgs as unknown as {
    id: string; sender_id: string; sender_role: "buyer" | "seller"; body: string; created_at: string;
    listings: { title: string; slug: string } | null; seller_orders: { order_number: string } | null;
  }[] | null) ?? [])
    .reverse()
    .map((m) => ({
      id: m.id,
      mine: m.sender_id === userId,
      sender_role: m.sender_role,
      body: m.body,
      created_at: m.created_at,
      listing: m.listings,
      orderNumber: m.seller_orders?.order_number ?? null,
    }));

  const summary = summarize(row, userId);
  return {
    ...summary,
    storeSlug: row.stores?.slug ?? null,
    blockedBy: row.blocked_by,
    iBlocked: row.blocked_by === summary.role,
    messages,
  };
}

export function messageErrorText(message: string) {
  if (message.includes("BLOCKED")) return "This conversation is blocked. No new messages can be sent.";
  if (message.includes("TOO_MANY_MESSAGES")) return "You're sending messages too quickly. Wait a minute and try again.";
  if (message.includes("INVALID_MESSAGE")) return "Write a message between 1 and 2,000 characters.";
  if (message.includes("TOO_MANY_REPORTS")) return "You've sent many reports today. Our team will review them.";
  if (message.includes("OWN_STORE")) return "This is your own store.";
  return "Something went wrong. Please try again.";
}
