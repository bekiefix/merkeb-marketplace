import type { Route } from "./+types/robots";
import { robotsTxt } from "../modules/seo/seo";
import { getSiteUrl } from "../modules/seo/seo.server";

// /robots.txt — tells search engines what to read and where the sitemap is
export function loader({ request }: Route.LoaderArgs) {
  const site = getSiteUrl(request);
  // The old *.workers.dev address should not compete with your own domain
  const isMirror = new URL(request.url).origin !== site;
  const body = isMirror ? `User-agent: *\nDisallow: /\n\nSitemap: ${site}/sitemap.xml\n` : robotsTxt(site);
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
