// The phone app's short-video uploads. The app sends the signed-in user's
// Supabase access token (Authorization: Bearer …).
//
// POST   /api/mobile/videos {bytes, type, seconds, title, caption, listingIds, vertical}
//          → checks everything in the database first, then asks Cloudflare
//            Stream for a one-time resumable (tus) upload address
//          ← { videoId, uploadUrl, chunkBytes }
// GET    /api/mobile/videos?id=<uuid>  → { status: processing | active | failed, reason }
//          (asks Cloudflare when still processing, so it works without the webhook)
// DELETE /api/mobile/videos?id=<uuid>  → deletes the video here and at Cloudflare
import type { Route } from "./+types/api.mobile.videos";
import { userFromBearer } from "../modules/auth/bearer.server";
import { getServerSecret, serverClient } from "../modules/payments/gateways.server";
import { checkUploadRequest, createTusUpload, VIDEO_LIMITS } from "../modules/videos/stream";
import { deleteQueuedFiles, getStreamCreds, myUpload, refreshFromCloudflare, uploadsConfigured } from "../modules/videos/stream.server";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store" } });

const KNOWN = ["NOT_ALLOWED", "STORE_NOT_FOUND", "VIDEO_FORMAT", "VIDEO_SIZE", "VIDEO_DURATION", "INVALID_VIDEO", "UPLOADS_IN_PROGRESS", "TOO_MANY", "TAG_1_TO_5", "NOT_YOUR_LISTING", "VIDEO_NOT_FOUND"];
const dbError = (message: string) => KNOWN.find((k) => message.includes(k))?.toLowerCase() ?? "failed";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function loader({ request }: Route.LoaderArgs) {
  const auth = await userFromBearer(request);
  if (!auth) return json({ error: "not_signed_in" }, 401);
  const id = new URL(request.url).searchParams.get("id") ?? "";
  let row = await myUpload(auth.supabase, auth.user.id, id);
  if (!row) return json({ error: "not_found" }, 404);
  if (row.status === "processing" && /^[0-9a-f]{32}$/.test(row.video_ref)) {
    await refreshFromCloudflare(row.video_ref);
    row = (await myUpload(auth.supabase, auth.user.id, id)) ?? row;
  }
  return json({ status: row.status, reason: row.failure_reason, thumbnail: row.thumbnail_url });
}

export async function action({ request }: Route.ActionArgs) {
  const auth = await userFromBearer(request);
  if (!auth) return json({ error: "not_signed_in" }, 401);

  if (request.method === "DELETE") {
    const id = new URL(request.url).searchParams.get("id") ?? "";
    if (!UUID.test(id)) return json({ error: "not_found" }, 404);
    const { error } = await auth.supabase.rpc("seller_delete_video", { target: id });
    if (error) return json({ error: dbError(error.message) }, error.message.includes("VIDEO_NOT_FOUND") ? 404 : 400);
    await deleteQueuedFiles();
    return json({ ok: true });
  }
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  if (!uploadsConfigured()) return json({ error: "not_configured" }, 503);
  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  const file = checkUploadRequest(body);
  if (!file.ok) return json({ error: file.error }, 400);
  const listingIds = Array.isArray(body.listingIds) ? body.listingIds.filter((x): x is string => typeof x === "string" && UUID.test(x)).slice(0, 5) : [];

  // 1. The database checks the seller, store, limits and products, and keeps a "processing" row
  const { data: videoId, error } = await auth.supabase.rpc("seller_start_video_upload", {
    file_bytes: file.bytes,
    file_type: file.type,
    seconds: file.seconds,
    new_title: typeof body.title === "string" ? body.title : "",
    new_caption: typeof body.caption === "string" ? body.caption : null,
    listing_ids: listingIds,
    is_vertical: body.vertical !== false,
  });
  if (error || typeof videoId !== "string") return json({ error: dbError(error?.message ?? "") }, 400);

  // 2. Cloudflare gives a one-time upload address with the duration limit built in
  let upload: { uploadUrl: string; uid: string };
  try {
    upload = await createTusUpload(getStreamCreds()!, {
      bytes: file.bytes,
      maxSeconds: VIDEO_LIMITS.maxSeconds,
      videoId,
      creator: auth.user.id,
    });
  } catch (err) {
    console.error("Video upload address failed", err);
    await auth.supabase.rpc("seller_cancel_video_upload", { target: videoId });
    return json({ error: "video_service_unavailable" }, 503);
  }

  // 3. Only the server links the row to that Cloudflare video
  const { error: attachError } = await serverClient().rpc("server_attach_video_upload", {
    server_secret: getServerSecret(),
    target: videoId,
    stream_uid: upload.uid,
  });
  if (attachError) {
    console.error("Video upload not linked", videoId, attachError.message);
    await auth.supabase.rpc("seller_cancel_video_upload", { target: videoId });
    return json({ error: "failed" }, 500);
  }

  // Housekeeping: delete files of videos deleted earlier
  await deleteQueuedFiles().catch(() => {});
  return json({ videoId, uploadUrl: upload.uploadUrl, chunkBytes: VIDEO_LIMITS.chunkBytes });
}
