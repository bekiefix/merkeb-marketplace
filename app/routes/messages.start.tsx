import { redirect } from "react-router";
import type { Route } from "./+types/messages.start";
import { requireUser } from "../modules/auth/session.server";

const UUID = /^[0-9a-f-]{36}$/i;

// POST: open (or reopen) a conversation, then go to it.
//   buyer:  storeId (+ optional listingId / orderId for context)
//   seller: sellerOrderId (contact a buyer who ordered from you)
export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  const form = await request.formData();
  const storeId = String(form.get("storeId") ?? "");
  const listingId = String(form.get("listingId") ?? "");
  const orderId = String(form.get("orderId") ?? "");
  const sellerOrderId = String(form.get("sellerOrderId") ?? "");

  const { data: conversationId, error } = UUID.test(sellerOrderId)
    ? await supabase.rpc("seller_start_conversation", { target_order: sellerOrderId })
    : UUID.test(storeId)
      ? await supabase.rpc("start_conversation", { target_store: storeId })
      : { data: null, error: { message: "bad request" } };

  if (error || !conversationId) throw redirect("/messages", { headers });

  const params = new URLSearchParams();
  if (UUID.test(listingId)) params.set("listing", listingId);
  if (UUID.test(orderId)) params.set("order", orderId);
  if (UUID.test(sellerOrderId)) params.set("order", sellerOrderId);
  throw redirect(`/messages/${conversationId}${params.size ? `?${params}` : ""}`, { headers });
}

export async function loader() {
  throw redirect("/messages");
}
