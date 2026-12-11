// Save or remove this phone's push address (from the "Turn on phone notifications" button).
import { data } from "react-router";
import type { Route } from "./+types/api.push";
import { getSessionUser } from "../modules/auth/session.server";
import { isValidSubscription } from "../modules/push/webpush";

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers, user } = await getSessionUser(request);
  if (!user) return data({ ok: false }, { status: 401, headers });
  let body: Record<string, unknown> = {};
  try {
    const text = await request.text();
    if (text.length > 3000) return data({ ok: false }, { status: 413, headers });
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return data({ ok: false }, { status: 400, headers });
  }
  const sub = { endpoint: body.endpoint, p256dh: body.p256dh, auth: body.auth } as Record<string, unknown>;

  if (body.intent === "unsubscribe") {
    if (typeof sub.endpoint !== "string" || sub.endpoint.length > 1000) return data({ ok: false }, { status: 400, headers });
    const { error } = await supabase.rpc("delete_push_subscription", { p_endpoint: sub.endpoint });
    return data({ ok: !error }, { status: error ? 400 : 200, headers });
  }
  if (body.intent !== "subscribe" || !isValidSubscription(sub)) return data({ ok: false }, { status: 400, headers });
  const { error } = await supabase.rpc("save_push_subscription", { p_endpoint: sub.endpoint, p_p256dh: sub.p256dh, p_auth: sub.auth });
  return data({ ok: !error }, { status: error ? 400 : 200, headers });
}

export function loader() {
  return new Response(null, { status: 405 });
}
