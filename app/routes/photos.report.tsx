// Someone reports a profile photo, cover or store picture.
import { data, redirect } from "react-router";
import type { Route } from "./+types/photos.report";
import { getSessionUser } from "../modules/auth/session.server";

const KINDS = ["avatar", "cover", "store_logo", "store_cover"];
const REASONS = ["spam", "scam", "abuse", "prohibited_item", "other"];

export function loader() {
  return redirect("/");
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers, user } = await getSessionUser(request);
  if (!user) return data({ ok: false, key: "photo.err_signin" as const }, { status: 401, headers });
  const form = await request.formData();
  const kind = String(form.get("kind") ?? "");
  const target = String(form.get("target") ?? "");
  const reason = String(form.get("reason") ?? "");
  if (!KINDS.includes(kind) || !REASONS.includes(reason) || !/^[0-9a-f-]{36}$/i.test(target)) return data({ ok: false, key: "photo.err_generic" as const }, { status: 400, headers });
  const { error } = await supabase.rpc("report_photo", { kind, target, report_reason: reason, report_details: String(form.get("details") ?? "").slice(0, 500) || null });
  if (error) return data({ ok: false, key: error.message.includes("OWN_PHOTO") ? ("photo.err_own" as const) : ("photo.err_generic" as const) }, { status: 400, headers });
  return data({ ok: true, key: "photo.reported" as const }, { headers });
}
