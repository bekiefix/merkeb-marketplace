import { data } from "react-router";
import type { Route } from "./+types/admin";
import { SiteHeader } from "../components/SiteHeader";
import { requireRole } from "../modules/auth/roles.server";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Admin — Merkeb" }, { name: "robots", content: "noindex" }];
}

// Only users with the "admin" role get past requireRole().
// Everyone else sees "Not found".
export async function loader({ request }: Route.LoaderArgs) {
  const { user, roles, headers } = await requireRole(request, "admin");
  return data(
    { email: user.email, roles },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export default function Admin({ loaderData }: Route.ComponentProps) {
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={{ displayName: loaderData.email ?? "Admin" }} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-12">
        <p className="text-sm font-semibold uppercase tracking-wider text-gold-700">Admin area</p>
        <h1 className="mt-2 text-3xl font-bold text-ink">Merkeb administration</h1>
        <p className="mt-4 rounded-2xl border border-brand-100 bg-white p-6 text-slate-600">
          ✅ Access confirmed for <strong>{loaderData.email}</strong> (roles: {loaderData.roles.join(", ")}).
          <br />
          The full admin dashboard — users, sellers, listings, disputes — is built in Phase 9.
        </p>
        <a href="/admin/support" className="mt-6 inline-block rounded-full bg-brand-700 px-6 py-2.5 font-semibold text-white hover:bg-brand-600">
          🛟 Open the support queue
        </a>
      </main>
    </div>
  );
}
