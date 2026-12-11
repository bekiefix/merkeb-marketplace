// Cloudflare Stream says a video finished converting (or failed).
// The signature must be valid (CF_STREAM_WEBHOOK_SECRET), and even then we
// don't trust the body: we ask Cloudflare about the video with our API token.
import type { Route } from "./+types/webhooks.stream";
import { parseStreamVideo, verifyStreamSignature } from "../modules/videos/stream";
import { deleteQueuedFiles, getStreamWebhookSecret, refreshFromCloudflare } from "../modules/videos/stream.server";

export async function action({ request }: Route.ActionArgs) {
  if (request.method !== "POST") return new Response("method not allowed", { status: 405 });
  const raw = await request.text();
  const secret = getStreamWebhookSecret();
  if (!secret) return new Response("not configured", { status: 503 });
  if (!(await verifyStreamSignature(raw, request.headers.get("webhook-signature"), secret))) {
    return new Response("invalid signature", { status: 401 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("bad request", { status: 400 });
  }
  const v = parseStreamVideo(body);
  if (v) await refreshFromCloudflare(v.uid);
  await deleteQueuedFiles().catch(() => {});
  return new Response("ok", { status: 200, headers: { "Cache-Control": "no-store" } });
}

export function loader() {
  return new Response("method not allowed", { status: 405 });
}
