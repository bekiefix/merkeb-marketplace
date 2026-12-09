import type { Route } from "./+types/feeds.meta";
import { publicClient, getSiteUrl } from "../modules/seo/seo.server";
import { findListings } from "../modules/catalog/listings.server";
import { feedCsv, type FeedItem } from "../modules/facebook/feed";

// /feeds/meta/<store>.csv — the store's active listings for Meta Commerce Manager.
// Public information only (the same as the store page). Meta fetches it on a schedule.
export async function loader({ request, params }: Route.LoaderArgs) {
  const m = /^([a-z0-9-]{1,60})\.csv$/.exec(params.file ?? "");
  if (!m) throw new Response("Not found", { status: 404 });
  const supabase = publicClient();
  const { data: store } = await supabase.from("stores").select("id, name, slug").eq("slug", m[1]).eq("status", "active").maybeSingle();
  if (!store) throw new Response("Not found", { status: 404 });
  const site = getSiteUrl(request);
  const [cards, { data: rows }] = await Promise.all([
    findListings(supabase, { storeId: store.id as string, limit: 1000 }),
    supabase.from("listings").select("id, description, stock_quantity, department, condition").eq("store_id", store.id).eq("status", "active").limit(1000),
  ]);
  const extra = new Map(((rows as { id: string; description: string | null; stock_quantity: number | null; department: string; condition: string | null }[] | null) ?? []).map((r) => [r.id, r]));
  const items: FeedItem[] = cards.flatMap((c) => {
    const p = c.kind === "product" ? c.product : null;
    const s = c.kind === "service" ? c.service : null;
    const id = p?.id ?? s?.id;
    const x = id ? extra.get(id) : undefined;
    if (!id || !x) return [];
    const href = p?.href ?? s?.href ?? "";
    return [{
      id, title: p?.title ?? s!.title, description: x.description ?? "",
      priceMinor: (p?.price ?? s!.startingPrice).amountMinor, currency: (p?.price ?? s!.startingPrice).currency,
      inStock: x.department !== "physical" || (x.stock_quantity ?? 0) > 0,
      condition: x.condition === "used" || x.condition === "refurbished" ? x.condition : "new",
      link: new URL(href, site).toString(), imageLink: p?.imageUrl ?? s?.seller.logoUrl ?? null,
      brand: store.name as string, category: p?.category ?? s!.category,
    }];
  });
  return new Response(feedCsv(items), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Cache-Control": "public, max-age=900", "X-Robots-Tag": "noindex" },
  });
}
