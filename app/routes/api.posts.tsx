// Feed actions from the post cards: like, comment, delete, report.
import { data, redirect } from "react-router";
import type { Route } from "./+types/api.posts";
import { getSessionUser } from "../modules/auth/session.server";
import { removePostFiles } from "../modules/social/posts.server";
import { COMMENT_MAX_CHARS, postErrorKey, REPORT_REASONS, UUID_RE } from "../modules/social/posts";

export function loader() {
  return redirect("/feed");
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers, user } = await getSessionUser(request);
  if (!user) return data({ ok: false, key: "feed.err_sign_in" }, { status: 401, headers });
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const id = String(form.get("id") ?? "");
  const fail = (m: string) => data({ ok: false, key: postErrorKey(m) }, { status: 400, headers });
  if (!UUID_RE.test(id)) return fail("INVALID");

  switch (intent) {
    case "like": {
      const { data: rows, error } = await supabase.rpc("toggle_post_like", { target: id });
      const r = (rows as { liked: boolean; like_count: number }[] | null)?.[0];
      return error || !r ? fail(error?.message ?? "") : data({ ok: true, liked: r.liked, likes: Number(r.like_count) }, { headers });
    }
    case "comment": {
      const body = String(form.get("body") ?? "").trim().slice(0, COMMENT_MAX_CHARS);
      if (!body) return fail("INVALID");
      const { error } = await supabase.rpc("add_post_comment", { target: id, comment_body: body });
      return error ? fail(error.message) : data({ ok: true }, { headers });
    }
    case "delete": {
      const { data: files, error } = await supabase.rpc("delete_post", { target: id });
      if (error) return fail(error.message);
      await removePostFiles(supabase, (files as string[] | null) ?? []);
      return data({ ok: true }, { headers });
    }
    case "delete_comment": {
      const { error } = await supabase.rpc("delete_post_comment", { target: id });
      return error ? fail(error.message) : data({ ok: true }, { headers });
    }
    case "report": {
      const reason = String(form.get("reason") ?? "");
      if (!(REPORT_REASONS as readonly string[]).includes(reason)) return fail("INVALID");
      const { error } = await supabase.rpc("report_post", { target: id, report_reason: reason, report_details: String(form.get("details") ?? "").slice(0, 500) || null });
      return error ? fail(error.message) : data({ ok: true }, { headers });
    }
    default:
      return fail("INVALID");
  }
}
