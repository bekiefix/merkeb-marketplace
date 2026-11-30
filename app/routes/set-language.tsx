import { redirect } from "react-router";
import type { Route } from "./+types/set-language";
import { isLocale } from "../i18n/locales";
import { getSessionUser } from "../modules/auth/session.server";
import { safeRedirectPath } from "../modules/auth/validation";
import { localeCookieHeader } from "../modules/i18n/locale.server";

// POST /set-language  (lang=am, redirectTo=/current/page)
// Remembers the language in a cookie and, for signed-in people, in their profile.
export async function action({ request }: Route.ActionArgs) {
  const form = await request.formData();
  const lang = String(form.get("lang") ?? "");
  const back = safeRedirectPath(form.get("redirectTo"), "/");
  const { user, supabase, headers } = await getSessionUser(request);
  if (!isLocale(lang)) throw redirect(back, { headers });

  headers.append("Set-Cookie", localeCookieHeader(lang, request));
  if (user) {
    // Allowed by row-level security + column grants (own profile, this column)
    await supabase.from("profiles").update({ preferred_language: lang }).eq("id", user.id);
  }
  throw redirect(back, { headers });
}

// Someone opened /set-language directly → just go home.
export async function loader() {
  throw redirect("/");
}
