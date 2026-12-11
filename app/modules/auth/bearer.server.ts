// For requests from the phone app: the app signs in with Supabase itself and
// sends its access token as "Authorization: Bearer <token>". We ask Supabase
// who that is (this checks the token), then use a client that carries the same
// token, so Row Level Security applies exactly as for the user on the website.
import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { getSupabaseConfig } from "../../lib/supabase.server";

export async function userFromBearer(request: Request): Promise<{ user: User; supabase: SupabaseClient } | null> {
  const match = /^Bearer\s+([A-Za-z0-9._-]{20,4096})$/.exec(request.headers.get("authorization") ?? "");
  if (!match) return null;
  const token = match[1];
  const { url, publishableKey } = getSupabaseConfig();
  const supabase = createClient(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) return null;
  return { user: data.user, supabase };
}
