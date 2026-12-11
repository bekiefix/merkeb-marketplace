// Marzeneb service worker — makes Marzeneb installable and shows a friendly
// page when there is no internet.
//
// SAFETY RULES (please keep them):
//  • Pages are NEVER saved. They can contain private data (orders, messages,
//    addresses), so we always ask the server and only fall back to the
//    offline page when the network is down.
//  • Only our own files are saved: the offline page, app icons and the
//    built /assets/ files (their names change on every build).
//  • Only GET requests from our own website. Supabase, fonts, uploads,
//    downloads and every form (POST) go straight to the network.

const VERSION = "marzeneb-v1"; // change this to refresh everything saved
const OFFLINE_URL = "/offline.html";
const PRECACHE = ["/icons/icon-192.png", "/icons/icon.svg", "/manifest.webmanifest"];

// Cloudflare serves "/offline.html" through a redirect to "/offline".
// A redirected answer can't be shown for a page, so we save a clean copy.
async function saveOfflinePage(cache) {
  const response = await fetch(OFFLINE_URL, { cache: "reload" });
  if (!response.ok) throw new Error("offline page missing");
  const clean = new Response(await response.blob(), {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
  await cache.put(OFFLINE_URL, clean);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => Promise.all([cache.addAll(PRECACHE), saveOfflinePage(cache)]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function isStaticFile(url) {
  return url.pathname.startsWith("/assets/") || url.pathname.startsWith("/icons/");
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Pages: always from the network; offline page if that fails.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(() => caches.match(OFFLINE_URL, { ignoreSearch: true })),
    );
    return;
  }

  // Built files and icons: saved copy first (fast, saves mobile data).
  if (isStaticFile(url)) {
    event.respondWith(
      caches.open(VERSION).then(async (cache) => {
        const saved = await cache.match(request);
        if (saved) return saved;
        const response = await fetch(request);
        if (response.ok && response.type === "basic") cache.put(request, response.clone());
        return response;
      }),
    );
  }
  // Everything else: normal network request (not touched).
});

// ---------------------------------------------------------------------
// Phone notifications (Web Push). The server sends { title, body, url, tag }.
// Only links inside Marzeneb are opened.
// ---------------------------------------------------------------------
function safePath(url) {
  return typeof url === "string" && url.startsWith("/") && !url.startsWith("//") ? url : "/notifications";
}

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { body: event.data ? event.data.text() : "" };
  }
  const title = typeof data.title === "string" && data.title ? data.title : "Marzeneb";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof data.body === "string" ? data.body : "",
      icon: "/icons/icon-192.png",
      badge: "/icons/maskable-192.png",
      tag: typeof data.tag === "string" ? data.tag : undefined,
      data: { url: safePath(data.url) },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(safePath(event.notification.data && event.notification.data.url), self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if (client.url === target && "focus" in client) return client.focus();
      }
      for (const client of list) {
        if ("navigate" in client && "focus" in client) return client.navigate(target).then((c) => (c || client).focus());
      }
      return self.clients.openWindow(target);
    }),
  );
});
