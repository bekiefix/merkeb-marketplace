// "Continue with Facebook" — sends the visitor to Facebook (through Supabase).
// Facebook sends them back to /auth/confirm, which signs them in.
import { redirect } from "react-router";
import type { Route } from "./+types/auth.facebook";
import { createSupabaseServerClient } from "../lib/supabase.server";
import { safeRedirectPath } from "../modules/auth/validation";
import { isAuthRateLimited } from "../lib/rate-limit.server";
import { facebookLoginEnabled } from "../lib/facebook-auth.server";
import { getPublicDesign } from "../modules/design/design.server";

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const next = safeRedirectPath(url.searchParams.get("next"));
  if (await isAuthRateLimited(request, "login")) throw redirect("/login?error=rate");
  if (!(await getPublicDesign()).facebookLogin || !(await facebookLoginEnabled())) throw redirect("/login?error=facebook");

  const { supabase, headers } = createSupabaseServerClient(request);
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "facebook",
    options: { redirectTo: `${url.origin}/auth/confirm?next=${encodeURIComponent(next)}`, scopes: "email", skipBrowserRedirect: true },
  });
  if (error || !data.url) throw redirect("/login?error=facebook", { headers });
  throw redirect(data.url, { headers });
}
