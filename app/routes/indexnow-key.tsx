import { getIndexNowKey } from "../modules/seo/seo.server";

// /indexnow.txt — proves to IndexNow search engines that the key is ours
export function loader() {
  const key = getIndexNowKey();
  if (!key) return new Response("Not found", { status: 404 });
  return new Response(key, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=86400" } });
}
