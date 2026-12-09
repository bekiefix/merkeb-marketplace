import { data } from "react-router";
import type { Route } from "./+types/api.follow";
import { getHeaderUser } from "../modules/auth/session.server";

// Follow or unfollow a store
export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers, user } = await getHeaderUser(request);
  if (!user) return data({ ok: false, key: "follow.sign_in" }, { status: 401, headers });
  const store = String((await request.formData()).get("store") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(store)) return data({ ok: false, key: "video.error" }, { status: 400, headers });
  const { data: rows, error } = await supabase.rpc("toggle_store_follow", { target_store: store });
  const r = (rows as { following: boolean; follower_count: number }[] | null)?.[0];
  if (error || !r) return data({ ok: false, key: "video.error" }, { status: 400, headers });
  return data({ ok: true, following: r.following, followers: Number(r.follower_count) }, { headers });
}
