/* Shwe Moung Hsat service worker.
 *
 * Why this exists: without a service worker the installed app / browser
 * could serve the previous HTML shell from HTTP cache on entry, so the
 * old UI appeared until a manual refresh — and came back on re-entry.
 *
 * Strategy:
 * - Navigations (the HTML shell): network-first with cache:"no-store",
 *   so entry always gets the latest deployed UI. The fresh shell is
 *   kept only as an offline fallback.
 * - Hashed Next.js assets (/_next/static/): cache-first; their URLs
 *   change every build, so a cached copy can never be stale UI.
 * - Everything else same-origin GET: network-first, cache fallback.
 * Demo data lives in localStorage and is never touched here.
 */
const VERSION = "smh-v2";
const SHELL_CACHE = `${VERSION}-shell`;
const ASSET_CACHE = `${VERSION}-assets`;

self.addEventListener("install", (event) => {
  // Activate the new worker immediately instead of waiting for every
  // tab/app window to close — that wait is what kept the old UI alive.
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys.filter((k) => k !== SHELL_CACHE && k !== ASSET_CACHE).map((k) => caches.delete(k)),
    );
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    void self.skipWaiting();
  }
});

async function networkFirstShell(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const fresh = await fetch(request, { cache: "no-store" });
    if (fresh && fresh.ok) {
      void cache.put(request, fresh.clone());
    }
    return fresh;
  } catch {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    const scope = self.registration.scope;
    const fallback = await cache.match(scope, { ignoreSearch: true });
    if (fallback) return fallback;
    throw new Error("offline and no cached shell");
  }
}

async function cacheFirstAsset(request) {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const fresh = await fetch(request);
  if (fresh && fresh.ok) {
    void cache.put(request, fresh.clone());
  }
  return fresh;
}

async function networkFirst(request) {
  const cache = await caches.open(ASSET_CACHE);
  try {
    const fresh = await fetch(request, { cache: "no-cache" });
    if (fresh && fresh.ok) {
      void cache.put(request, fresh.clone());
    }
    return fresh;
  } catch {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    throw new Error("offline");
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirstShell(request));
    return;
  }
  if (url.pathname.includes("/_next/static/")) {
    event.respondWith(cacheFirstAsset(request));
    return;
  }
  event.respondWith(networkFirst(request));
});
