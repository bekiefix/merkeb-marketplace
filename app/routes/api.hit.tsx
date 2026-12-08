// The browser tells us which page it opened (see app/components/VisitBeacon.tsx).
import type { Route } from "./+types/api.hit";
import { recordHit } from "../modules/analytics/hit.server";

export async function action({ request }: Route.ActionArgs) {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  let body: Record<string, unknown> = {};
  try {
    const text = await request.text();
    if (text.length > 2000) return new Response(null, { status: 413 });
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return new Response(null, { status: 400 });
  }
  await recordHit(request, body);
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}

export function loader() {
  return new Response(null, { status: 405 });
}
