import { data } from "react-router";
import type { Route } from "./+types/api.quick";
import { getHeaderUser } from "../modules/auth/session.server";
import { findListings } from "../modules/catalog/listings.server";

// Quick view under a video: price, stock and buy buttons without leaving the video.
export async function loader({ request, params }: Route.LoaderArgs) {
  if (!/^[0-9a-f-]{36}$/i.test(params.id)) throw new Response("Not found", { status: 404 });
  const { supabase, headers, user } = await getHeaderUser(request);
  const [[card], { data: row }] = await Promise.all([
    findListings(supabase, { ids: [params.id], limit: 1 }),
    supabase.from("listings").select("id, department, stock_quantity, status, description, stores!inner(owner_id)").eq("id", params.id).maybeSingle(),
  ]);
  if (!card || !row) throw new Response("Not found", { status: 404, headers });
  const r = row as unknown as { department: "physical" | "digital" | "service"; stock_quantity: number | null; description: string | null; stores: { owner_id: string } };
  return data(
    {
      id: params.id,
      card,
      department: r.department,
      stock: r.department === "physical" ? (r.stock_quantity ?? 0) : 1,
      description: (r.description ?? "").slice(0, 280),
      signedIn: !!user,
      isOwner: !!user && r.stores.owner_id === user.id,
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}
