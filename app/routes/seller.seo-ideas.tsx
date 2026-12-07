// Keyword ideas for the listing form (called while the seller types).
import { data } from "react-router";
import type { Route } from "./+types/seller.seo-ideas";
import { requireUser } from "../modules/auth/session.server";

export async function loader({ request }: Route.LoaderArgs) {
  const { supabase, headers } = await requireUser(request);
  const url = new URL(request.url);
  const category = Number(url.searchParams.get("category") ?? "");
  const title = (url.searchParams.get("title") ?? "").slice(0, 140);
  if (!Number.isInteger(category) || category <= 0) return data({ ideas: [] }, { headers });
  const { data: rows } = await supabase.rpc("seo_keyword_ideas", { category, title_text: title });
  const ideas = ((rows as { keyword: string; source: "search" | "category"; searches: number }[] | null) ?? []).map((r) => ({
    keyword: r.keyword, source: r.source, count: Number(r.searches),
  }));
  return data({ ideas }, { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, max-age=60" } });
}
