// How each page is turned into HTML on the server (based on React Router's
// default). Marzeneb adds: a new random nonce per page + the security headers.
import type { EntryContext, RouterContextProvider } from "react-router";
import { ServerRouter } from "react-router";
import { isbot } from "isbot";
import { renderToReadableStream } from "react-dom/server";
import { env } from "cloudflare:workers";
import { NonceContext } from "./lib/nonce";
import { buildContentSecurityPolicy, createNonce } from "./lib/security-headers";

export const streamTimeout = 5_000;

export default async function handleRequest(
  request: Request,
  responseStatusCode: number,
  responseHeaders: Headers,
  routerContext: EntryContext,
  _loadContext: RouterContextProvider,
) {
  // https://httpwg.org/specs/rfc9110.html#HEAD
  if (request.method.toUpperCase() === "HEAD") {
    return new Response(null, { status: responseStatusCode, headers: responseHeaders });
  }

  // A new random nonce per page in production. The development server has no
  // script rule (see below), so the browser would not hide the nonce there — use none.
  const nonce = import.meta.env.DEV ? "" : createNonce();
  let shellRendered = false;
  const userAgent = request.headers.get("user-agent");

  const body = await renderToReadableStream(
    <NonceContext.Provider value={nonce}>
      <ServerRouter context={routerContext} url={request.url} nonce={nonce} />
    </NonceContext.Provider>,
    {
      nonce,
      signal: AbortSignal.timeout(streamTimeout + 1000),
      onError(error: unknown) {
        responseStatusCode = 500;
        if (shellRendered) console.error(error);
      },
    },
  );
  shellRendered = true;

  if ((userAgent && isbot(userAgent)) || routerContext.isSpaMode) {
    await body.allReady;
  }

  responseHeaders.set("Content-Type", "text/html; charset=utf-8");
  // The development server (npm run dev) injects its own scripts for live
  // reloading, so the strict script rule is only switched on in production.
  if (!import.meta.env.DEV) {
    responseHeaders.set("Content-Security-Policy", buildContentSecurityPolicy({ nonce, supabaseUrl: (env as unknown as { SUPABASE_URL?: string }).SUPABASE_URL }));
  }
  return new Response(body, { headers: responseHeaders, status: responseStatusCode });
}
