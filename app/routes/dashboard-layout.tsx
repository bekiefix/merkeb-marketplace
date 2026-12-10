import { data, Outlet, redirect } from "react-router";
import type { Route } from "./+types/dashboard-layout";
import { getHeaderUser } from "../modules/auth/session.server";
import { profileImageUrl } from "../modules/profiles/photos.server";
import { areaOf } from "../modules/dashboard/nav";
import { DashboardShell } from "../components/DashboardShell";

// One frame for every dashboard: My account, Seller, Courier and Staff.
// Each page inside keeps its own loader; this loads the menu, the profile card,
// the red count bubbles and the light/dark choice.

const THEME_COOKIE = "mz_dash_theme";

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user || !headerUser) throw redirect(`/login?redirectTo=${encodeURIComponent(url.pathname + url.search)}`, { headers });
  // Messages, notifications and help are shared by every dashboard: keep the menu of the
  // dashboard the person came from (remembered in a small cookie), e.g. Seller.
  const own = /^\/(seller|courier|affiliate|admin|account)(\/|$)/.exec(url.pathname)?.[1];
  const remembered = /(?:^|;\s*)mz_dash_area=(seller|courier|affiliate|admin|account)/.exec(request.headers.get("Cookie") ?? "")?.[1];
  const shared = /^\/(messages|notifications|help\/tickets)(\/|$)/.test(url.pathname);
  const area = shared && remembered ? (remembered as ReturnType<typeof areaOf>) : areaOf(url.pathname);
  if (own) headers.append("Set-Cookie", `mz_dash_area=${area}; Path=/; Max-Age=2592000; SameSite=Lax`);
  const roles = headerUser.areas?.staff ?? [];

  const [{ data: store }, badges] = await Promise.all([
    supabase.from("stores").select("id, name, slug, logo_path, status").eq("owner_id", user.id).maybeSingle(),
    (async () => {
      const b: Record<string, number> = { messages: headerUser.unreadMessages, notifications: headerUser.unreadNotifications };
      try {
        if (area === "account") {
          const { count } = await supabase.from("seller_orders").select("id, orders!inner(buyer_id)", { count: "exact", head: true })
            .eq("orders.buyer_id", user.id).in("status", ["paid", "processing", "shipped"]);
          b.ordersActive = count ?? 0;
        } else if (area === "seller") {
          const { data: s } = await supabase.from("stores").select("id").eq("owner_id", user.id).maybeSingle();
          if (s) {
            const [{ count: fulfil }, { count: check }] = await Promise.all([
              supabase.from("seller_orders").select("id", { count: "exact", head: true }).eq("store_id", s.id).in("status", ["paid", "processing"]),
              supabase.from("seller_orders").select("id", { count: "exact", head: true }).eq("store_id", s.id).eq("status", "awaiting_payment").eq("direct_status", "reported"),
            ]);
            b.ordersToFulfil = fulfil ?? 0;
            b.paymentsToCheck = check ?? 0;
            const { count: affVideos } = await supabase.from("store_videos").select("id", { count: "exact", head: true })
              .eq("store_id", s.id).eq("status", "pending");
            b.affiliateVideos = affVideos ?? 0;
          }
        } else if (area === "admin" && (roles.includes("admin") || roles.includes("moderator"))) {
          const { data: st } = await supabase.rpc("admin_dashboard_stats");
          const n = (k: string) => Number((st as Record<string, unknown> | null)?.[k] ?? 0);
          Object.assign(b, { disputes: n("disputes_escalated"), tickets: n("tickets_open"), reports: n("reports_open"), verifications: n("verifications_pending") });
          if (roles.includes("admin")) {
            const { count: aff } = await supabase.from("affiliates").select("user_id", { count: "exact", head: true }).eq("status", "pending");
            b.affiliates = aff ?? 0;
          }
        }
      } catch {
        // counts are a nice-to-have; the page still works without them
      }
      return b;
    })(),
  ]);

  const cookie = request.headers.get("Cookie") ?? "";
  const theme: "dark" | "light" = /(?:^|;\s*)mz_dash_theme=dark/.test(cookie) ? "dark" : "light";
  return data(
    {
      area,
      pathname: url.pathname,
      headerUser,
      roles,
      email: user.email ?? "",
      store: store ? { name: store.name as string, slug: store.slug as string, logoUrl: profileImageUrl(store.logo_path as string | null), status: store.status as string } : null,
      courier: headerUser.areas?.courier ?? false,
      affiliate: headerUser.areas?.affiliate ?? false,
      badges,
      theme,
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export function shouldRevalidate({ currentUrl, nextUrl, formMethod, defaultShouldRevalidate }: { currentUrl: URL; nextUrl: URL; formMethod?: string; defaultShouldRevalidate: boolean }) {
  // Refresh the counts after any change, or when moving to another page
  if (formMethod && formMethod !== "GET") return true;
  if (currentUrl.pathname !== nextUrl.pathname) return true;
  return defaultShouldRevalidate;
}

export default function DashboardLayout({ loaderData }: Route.ComponentProps) {
  return (
    <DashboardShell {...loaderData} themeCookie={THEME_COOKIE}>
      <Outlet />
    </DashboardShell>
  );
}
