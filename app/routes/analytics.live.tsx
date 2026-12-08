// "Live now": people on the site (or on your store's pages) in the last 5 minutes.
import { data } from "react-router";
import type { Route } from "./+types/analytics.live";
import { requireUser } from "../modules/auth/session.server";

export async function loader({ request }: Route.LoaderArgs) {
  const { supabase, headers } = await requireUser(request);
  const { data: live, error } = await supabase.rpc("live_visitors");
  if (error) return data({ visitors: 0, pages: [] as { path: string; visitors: number }[] }, { status: 403, headers });
  return data(live as { visitors: number; pages: { path: string; visitors: number }[] }, { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } });
}
