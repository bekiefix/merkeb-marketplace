// Where the courier is now — for the buyer, the seller and staff (the database decides who may see it).
import { data } from "react-router";
import type { Route } from "./+types/delivery.location";
import { requireUser } from "../modules/auth/session.server";

export async function loader({ request, params }: Route.LoaderArgs) {
  const { supabase, headers } = await requireUser(request);
  if (!/^[0-9a-f-]{36}$/i.test(params.id)) return data(null, { status: 404, headers });
  const { data: d } = await supabase.from("deliveries").select("status, last_lat, last_lng, last_location_at").eq("id", params.id).maybeSingle();
  return data(
    d ? { status: d.status as string, lat: d.last_lat as number | null, lng: d.last_lng as number | null, at: d.last_location_at as string | null } : null,
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}
