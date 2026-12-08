// The chat bubble sends the conversation here and gets the assistant's answer.
import { data } from "react-router";
import type { Route } from "./+types/api.assistant";
import { getSessionUser } from "../modules/auth/session.server";
import { answer } from "../modules/assistant/assistant.server";
import { cleanHistory } from "../modules/assistant/claude";
import { getLocale } from "../modules/i18n/locale.server";

export function loader() {
  return new Response(null, { status: 405 });
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers, user } = await getSessionUser(request);
  const text = await request.text();
  if (text.length > 20000) return data({ ok: false as const, reason: "empty" as const }, { status: 413, headers });
  let body: { messages?: unknown; page?: unknown } = {};
  try {
    body = JSON.parse(text) as typeof body;
  } catch {
    return data({ ok: false as const, reason: "empty" as const }, { status: 400, headers });
  }
  const history = cleanHistory(body.messages);
  const page = typeof body.page === "string" && body.page.startsWith("/") ? body.page.slice(0, 200) : "/";
  const reply = await answer(request, supabase, user?.id ?? null, history, getLocale(request), page);
  return data(reply, { headers: { ...Object.fromEntries(headers), "Cache-Control": "no-store" } });
}
