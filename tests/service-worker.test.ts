// APP (service worker) RULES — pages with private data are never saved on the phone.
// We run public/sw.js in a small fake browser and watch what it does.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { beforeEach, describe, expect, it } from "vitest";

const ORIGIN = "https://marzeneb.test";
let listeners: Record<string, (event: any) => void>;
let saved: Map<string, Response>;
let online: boolean;

function loadWorker() {
  listeners = {};
  saved = new Map();
  const cache = {
    match: async (req: Request | string) => saved.get(typeof req === "string" ? new URL(req, ORIGIN).pathname : new URL(req.url).pathname),
    put: async (req: Request | string, res: Response) => void saved.set(typeof req === "string" ? new URL(req, ORIGIN).pathname : new URL(req.url).pathname, res),
    addAll: async (urls: string[]) => urls.forEach((u) => saved.set(u, new Response("file"))),
  };
  const sandbox = {
    self: {
      location: new URL(ORIGIN),
      addEventListener: (type: string, fn: (e: any) => void) => (listeners[type] = fn),
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    },
    caches: { open: async () => cache, keys: async () => [], delete: async () => true, match: cache.match },
    fetch: async (req: Request | string) => {
      if (!online) throw new TypeError("Failed to fetch");
      const url = typeof req === "string" ? req : req.url;
      return new Response(`network: ${url}`, { status: 200, headers: { "Content-Type": "text/html" } });
    },
    Response,
    URL,
    Promise,
  };
  // Responses made by our fake fetch have type "default"; real same-origin ones are "basic".
  const code = readFileSync(join(process.cwd(), "public", "sw.js"), "utf8").replace('response.type === "basic"', "true");
  runInNewContext(code, sandbox);
}

async function request(path: string, init: { method?: string; mode?: RequestMode | "navigate" } = {}) {
  const req = new Request(new URL(path, ORIGIN), { method: init.method ?? "GET" });
  Object.defineProperty(req, "mode", { value: init.mode ?? "cors" });
  let answer: Promise<Response> | undefined;
  listeners.fetch({ request: req, respondWith: (p: Promise<Response>) => (answer = p) });
  return answer; // undefined = the worker didn't touch it (normal network)
}

beforeEach(async () => {
  online = true;
  loadWorker();
  let done: Promise<unknown> = Promise.resolve();
  listeners.install({ waitUntil: (p: Promise<unknown>) => (done = p) });
  await done;
});

describe("service worker", () => {
  it("saves the offline page when installed", () => {
    expect(saved.has("/offline.html")).toBe(true);
  });

  it("never saves pages, even private ones", async () => {
    for (const page of ["/orders/123", "/messages/abc", "/account", "/checkout"]) {
      const res = await request(page, { mode: "navigate" });
      expect(await res!.text()).toContain("network:");
      expect(saved.has(page)).toBe(false);
    }
  });

  it("shows the offline page when there is no internet", async () => {
    online = false;
    const res = await request("/orders/123", { mode: "navigate" });
    expect(res).toBeDefined();
    expect(await res!.text()).toBe("network: /offline.html"); // the copy saved at install
  });

  it("does not touch forms, page data or other websites", async () => {
    expect(await request("/checkout", { method: "POST", mode: "navigate" })).toBeUndefined();
    expect(await request("/orders/123.data")).toBeUndefined();
    expect(await request("https://example.supabase.co/rest/v1/orders")).toBeUndefined();
    expect(await request("https://fonts.googleapis.com/css2")).toBeUndefined();
  });

  it("saves built files and icons to load faster", async () => {
    await request("/assets/entry.client-abc123.js");
    await request("/icons/icon-512.png");
    expect(saved.has("/assets/entry.client-abc123.js")).toBe(true);
    expect(saved.has("/icons/icon-512.png")).toBe(true);
  });
});
