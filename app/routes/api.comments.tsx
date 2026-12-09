import { data } from "react-router";
import type { Route } from "./+types/api.comments";
import { getHeaderUser } from "../modules/auth/session.server";
import { getStaffRoles } from "../modules/auth/roles.server";
import { profileImageUrl } from "../modules/profiles/photos.server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Row = {
  id: string; parent_id: string | null; body: string; likes: number; replies: number; pinned: boolean; created_at: string;
  author_id: string; author_name: string; author_avatar: string | null; is_store_owner: boolean; liked: boolean;
};

// Comments of a video (or the replies of one comment)
export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const video = url.searchParams.get("video") ?? "";
  const parent = url.searchParams.get("parent");
  if (!UUID.test(video) || (parent && !UUID.test(parent))) return data({ comments: [], me: null, videoOwner: false, staff: false }, { status: 400 });
  const { supabase, headers, user } = await getHeaderUser(request);
  const [{ data: rows }, { data: v }, roles] = await Promise.all([
    supabase.rpc("video_comment_list", { target_video: video, parent: parent || null, how_many: 50, skip: 0 }),
    supabase.from("store_videos").select("owner_id").eq("id", video).maybeSingle(),
    user ? getStaffRoles(supabase, user.id) : Promise.resolve([]),
  ]);
  return data(
    {
      comments: ((rows as Row[] | null) ?? []).map(({ author_avatar, ...c }) => ({
        ...c, likes: Number(c.likes), replies: Number(c.replies), author_avatar_url: profileImageUrl(author_avatar),
      })),
      me: user?.id ?? null,
      videoOwner: !!user && v?.owner_id === user.id,
      staff: roles.includes("admin") || roles.includes("moderator"),
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

function errorKey(m: string) {
  if (m.includes("TOO_MANY")) return "comments.too_many";
  if (m.includes("NOT_SIGNED_IN")) return "comments.sign_in";
  return "video.error";
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers, user } = await getHeaderUser(request);
  if (!user) return data({ ok: false, key: "comments.sign_in" }, { status: 401, headers });
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const id = String(form.get("id") ?? "");
  const fail = (m: string) => data({ ok: false, key: errorKey(m) }, { status: 400, headers });

  if (intent === "add") {
    const video = String(form.get("video") ?? "");
    const parent = String(form.get("parent") ?? "");
    const body = String(form.get("body") ?? "").trim().slice(0, 500);
    if (!UUID.test(video) || !body || (parent && !UUID.test(parent))) return fail("INVALID");
    const { error } = await supabase.rpc("add_video_comment", { target_video: video, comment_body: body, reply_to: parent || null });
    return error ? fail(error.message) : data({ ok: true }, { headers });
  }
  if (!UUID.test(id)) return fail("INVALID");
  if (intent === "like") {
    const { data: rows, error } = await supabase.rpc("toggle_comment_like", { target: id });
    const r = (rows as { liked: boolean; like_count: number }[] | null)?.[0];
    return error || !r ? fail(error?.message ?? "") : data({ ok: true, liked: r.liked, likes: Number(r.like_count) }, { headers });
  }
  if (intent === "pin" || intent === "unpin") {
    const { error } = await supabase.rpc("pin_video_comment", { target: id, pin: intent === "pin" });
    return error ? fail(error.message) : data({ ok: true }, { headers });
  }
  if (intent === "delete") {
    const { error } = await supabase.rpc("delete_video_comment", { target: id });
    return error ? fail(error.message) : data({ ok: true }, { headers });
  }
  return fail("INVALID");
}
