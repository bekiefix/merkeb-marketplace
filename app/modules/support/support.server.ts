// Support tickets (server-only). Writes go through database functions;
// row-level security makes sure customers only see their own tickets.
import type { SupabaseClient } from "@supabase/supabase-js";
import { TICKET_CATEGORIES } from "./help-content";
import { translate, type MessageKey, type Vars } from "../../i18n/translate";

export type TicketSummary = {
  id: string;
  ticket_number: string;
  subject: string;
  category: string;
  status: "open" | "answered" | "closed";
  order_number: string | null;
  requester_name: string;
  assigned_to: string | null;
  last_reply_by: "customer" | "staff";
  last_reply_at: string;
  created_at: string;
};

const SUMMARY_COLUMNS =
  "id, ticket_number, subject, category, status, order_number, requester_name, assigned_to, last_reply_by, last_reply_at, created_at";

export async function listMyTickets(supabase: SupabaseClient, userId: string) {
  const { data } = await supabase
    .from("support_tickets")
    .select(SUMMARY_COLUMNS)
    .eq("user_id", userId)
    .order("last_reply_at", { ascending: false })
    .limit(100);
  return (data as TicketSummary[] | null) ?? [];
}

export type QueueFilter = "open" | "answered" | "closed" | "mine" | "all";
export const QUEUE_FILTERS: QueueFilter[] = ["open", "answered", "closed", "mine", "all"];

/** Staff queue. "open" = waiting for us (oldest first). */
export async function listQueue(supabase: SupabaseClient, filter: QueueFilter, staffId: string, search: string) {
  let query = supabase.from("support_tickets").select(SUMMARY_COLUMNS).limit(200);
  if (filter === "open" || filter === "answered" || filter === "closed") query = query.eq("status", filter);
  if (filter === "mine") query = query.eq("assigned_to", staffId).neq("status", "closed");
  const term = search.replace(/[^\p{L}\p{N} -]/gu, "").trim().slice(0, 60);
  if (term) query = query.or(`ticket_number.ilike.%${term}%,subject.ilike.%${term}%,requester_name.ilike.%${term}%,order_number.ilike.%${term}%`);
  query = filter === "open" ? query.order("last_reply_at", { ascending: true }) : query.order("last_reply_at", { ascending: false });
  const { data } = await query;
  return (data as TicketSummary[] | null) ?? [];
}

export async function countQueue(supabase: SupabaseClient, staffId: string) {
  const count = async (build: (q: ReturnType<typeof base>) => ReturnType<typeof base>) => {
    const { count } = await build(base());
    return count ?? 0;
  };
  const base = () => supabase.from("support_tickets").select("id", { count: "exact", head: true });
  const [open, answered, mine] = await Promise.all([
    count((q) => q.eq("status", "open")),
    count((q) => q.eq("status", "answered")),
    count((q) => q.eq("assigned_to", staffId).neq("status", "closed")),
  ]);
  return { open, answered, mine };
}

export type TicketMessage = {
  id: string;
  author_id: string | null;
  author_role: "customer" | "staff";
  body: string;
  is_internal: boolean;
  created_at: string;
};

export type TicketDetail = TicketSummary & {
  user_id: string;
  requester_email: string | null;
  seller_order_id: string | null;
  closed_at: string | null;
  messages: TicketMessage[];
};

export async function getTicket(supabase: SupabaseClient, id: string): Promise<TicketDetail | null> {
  const { data: ticket } = await supabase
    .from("support_tickets")
    .select(`${SUMMARY_COLUMNS}, user_id, requester_email, seller_order_id, closed_at`)
    .eq("id", id)
    .maybeSingle();
  if (!ticket) return null;
  const { data: messages } = await supabase
    .from("support_messages")
    .select("id, author_id, author_role, body, is_internal, created_at")
    .eq("ticket_id", id)
    .order("created_at", { ascending: true })
    .limit(500);
  return { ...(ticket as Omit<TicketDetail, "messages">), messages: (messages as TicketMessage[] | null) ?? [] };
}

/** Orders the user can attach to a ticket (their recent purchases + the one in ?order=). */
export async function getOrderChoices(supabase: SupabaseClient, userId: string, extraId: string | null) {
  const { data } = await supabase
    .from("seller_orders")
    .select("id, order_number, created_at, stores(name), orders!inner(buyer_id)")
    .eq("orders.buyer_id", userId)
    .order("created_at", { ascending: false })
    .limit(20);
  type Row = { id: string; order_number: string; stores: { name: string } | null };
  const rows = ((data as unknown as Row[] | null) ?? []).map((r) => ({ id: r.id, label: `${r.order_number} · ${r.stores?.name ?? "Store"}` }));
  if (extraId && !rows.some((r) => r.id === extraId)) {
    // e.g. a seller asking about one of their store's orders (RLS decides if they may see it)
    const { data: extra } = await supabase.from("seller_orders").select("id, order_number, stores(name)").eq("id", extraId).maybeSingle();
    if (extra) {
      const r = extra as unknown as Row;
      rows.unshift({ id: r.id, label: `${r.order_number} · ${r.stores?.name ?? "Store"}` });
    }
  }
  return rows;
}

export type TicketFormValues = { category: string; subject: string; body: string; orderId: string };
export type TicketFormErrors = Partial<Record<"category" | "subject" | "body" | "form", string>>;

const UUID = /^[0-9a-f-]{36}$/i;

export function readTicketForm(form: FormData) {
  const values: TicketFormValues = {
    category: String(form.get("category") ?? ""),
    subject: String(form.get("subject") ?? "").trim(),
    body: String(form.get("body") ?? "").trim(),
    orderId: String(form.get("orderId") ?? ""),
  };
  const errors: TicketFormErrors = {};
  if (!TICKET_CATEGORIES.some((c) => c.value === values.category)) errors.category = "help.err_category";
  if (values.subject.length < 5 || values.subject.length > 150) errors.subject = "help.err_subject";
  if (values.body.length < 10 || values.body.length > 4000) errors.body = "help.err_body";
  if (values.orderId && !UUID.test(values.orderId)) values.orderId = "";
  return { values, errors };
}

type Translator = (key: MessageKey, vars?: Vars) => string;
const ENGLISH: Translator = (key, vars) => translate("en", key, vars);

// Pass serverT(request) to get the message in the visitor's language (form errors above are keys).
export function supportErrorText(message: string, t: Translator = ENGLISH) {
  if (message.includes("TOO_MANY_TICKETS")) return t("help.err_too_many_tickets");
  if (message.includes("TOO_MANY_MESSAGES")) return t("help.err_too_many_msgs");
  if (message.includes("INVALID_ORDER")) return t("help.err_invalid_order");
  if (message.includes("TICKET_CLOSED")) return t("help.err_ticket_closed");
  if (message.includes("INVALID_MESSAGE")) return t("help.err_message");
  if (message.includes("NOT_ALLOWED")) return t("help.err_not_allowed");
  return t("common.try_again");
}
