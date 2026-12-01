import { createRequestHandler } from "react-router";
import { addBaseSecurityHeaders } from "../app/lib/security-headers";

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
} satisfies ExportedHandler<Env>;
