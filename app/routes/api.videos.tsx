import { data } from "react-router";
import type { Route } from "./+types/api.videos";
import { getHeaderUser } from "../modules/auth/session.server";
import { createSupabaseServerClient } from "../lib/supabase.server";
import { getVideos } from "../modules/videos/videos.server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// More videos for the Watch feed (loaded while scrolling).
export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const { supabase, headers, user } = await getHeaderUser(request);
  const store = url.searchParams.get("store");
  const listing = url.searchParams.get("listing");
  const by = url.searchParams.get("by");
  const videos = await getVideos(supabase, {
    limit: 8,
    skip: Math.min(Math.max(Number(url.searchParams.get("skip")) || 0, 0), 2000),
    storeSlug: store && /^[a-z0-9-]{1,60}$/.test(store) ? store : undefined,
    listingId: listing && UUID.test(listing) ? listing : undefined,
    newest: url.searchParams.get("sort") === "new",
    affiliate: by && /^[a-z0-9_]{3,30}$/.test(by) ? by : undefined,
    userId: user?.id ?? null,
  });
  return data({ videos }, { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } });
}

// Views, buy clicks, likes and reports.
export async function action({ request }: Route.ActionArgs) {
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const id = String(form.get("id") ?? "");
  if (!UUID.test(id)) return data({ ok: false, key: "video.error" }, { status: 400 });

  if (intent === "view" || intent === "buy" || intent === "share") {
    const { supabase } = createSupabaseServerClient(request);
    await supabase.rpc("record_video_event", { target: id, what: intent });
    return data({ ok: true, key: "" });
  }
  const { supabase, headers, user } = await getHeaderUser(request);
  if (!user) return data({ ok: false, key: "video.sign_in_like" }, { status: 401, headers });
  if (intent === "like") {
    const { data: rows, error } = await supabase.rpc("toggle_video_like", { target: id });
    const r = (rows as { liked: boolean; like_count: number }[] | null)?.[0];
    if (error || !r) return data({ ok: false, key: "video.error" }, { status: 400, headers });
    return data({ ok: true, key: "", liked: r.liked, likes: Number(r.like_count) }, { headers });
  }
  if (intent === "report") {
    const { error } = await supabase.rpc("report_video", {
      target: id, report_reason: String(form.get("reason") ?? "other"), report_details: String(form.get("details") ?? "") || null,
    });
    return error ? data({ ok: false, key: "video.error" }, { status: 400, headers }) : data({ ok: true, key: "video.reported" }, { headers });
  }
  return data({ ok: false, key: "video.error" }, { status: 400, headers });
}
