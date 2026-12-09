import { redirect } from "react-router";
import type { Route } from "./+types/at-handle";
import { createSupabaseServerClient } from "../lib/supabase.server";

// Short store links: marzeneb.com/@abebe-phones → the store page.
export async function loader({ request, params }: Route.LoaderArgs) {
  const raw = decodeURIComponent(params.handle ?? "");
  const slug = raw.startsWith("@") ? raw.slice(1).toLowerCase() : "";
  if (!/^[a-z0-9-]{1,60}$/.test(slug)) throw new Response("Not found", { status: 404 });
  const { supabase } = createSupabaseServerClient(request);
  const { data } = await supabase.from("stores").select("slug").eq("slug", slug).eq("status", "active").maybeSingle();
  if (!data) throw new Response("Not found", { status: 404 });
  throw redirect(`/store/${data.slug}`, { status: 301 });
}

export default function AtHandle() {
  return null;
}

export function ErrorBoundary() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <p className="text-5xl" aria-hidden="true">🧭</p>
      <h1 className="mt-4 text-2xl font-bold text-ink">Page not found</h1>
      <a href="/" className="mt-6 font-semibold text-brand-700">← Marzeneb</a>
    </main>
  );
}
