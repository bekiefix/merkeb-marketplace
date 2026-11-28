import { redirect } from "react-router";
import type { EmailOtpType } from "@supabase/supabase-js";
import type { Route } from "./+types/auth.confirm";
import { createSupabaseServerClient } from "../lib/supabase.server";
import { safeRedirectPath } from "../modules/auth/validation";

// The link in the confirmation email lands here.
// Supports both link styles Supabase can send (?code=… or ?token_hash=…).
export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const next = safeRedirectPath(url.searchParams.get("next"));
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;

  const { supabase, headers } = createSupabaseServerClient(request);

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) throw redirect(next, { headers });
  } else if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    if (!error) throw redirect(next, { headers });
  }

  // Link opened in a different browser, expired, or already used.
  throw redirect("/login?error=confirm", { headers });
}
