import { createRequestHandler } from "react-router";
import { addBaseSecurityHeaders } from "../app/lib/security-headers";
import { sendQueuedPushes } from "../app/modules/push/push.server";

const requestHandler = createRequestHandler(
  () => import("virtual:react-router/server-build"),
  import.meta.env.MODE,
);

export default {
  async fetch(request) {
    const response = await requestHandler(request);
    // Security headers on everything the Worker answers (see app/lib/security-headers.ts).
    // Redirect answers can't be changed, so we copy them first.
    const safe = new Response(response.body, response);
    addBaseSecurityHeaders(safe.headers, { https: new URL(request.url).protocol === "https:" });
    return safe;
  },
  // Once a minute (see "triggers" in wrangler.jsonc): send waiting phone notifications.
  async scheduled(_controller, _env, ctx) {
    ctx.waitUntil(sendQueuedPushes().then((r) => { if (r.sent || r.failed || r.removed) console.log("push", r); }));
  },
} satisfies ExportedHandler<Env>;
