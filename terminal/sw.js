const CACHE_PREFIX = `sklad-terminal:${self.registration.scope}:`;
const CACHE = CACHE_PREFIX + "sklad-pages-terminal-warehouse-pages-20261205.3";
const STATIC_FILES = ["index.html","depot-dusk.webp","manifest.webmanifest","icon-192.png","assets/index-BmXfS5Ia.css","assets/react-DTyK3yHL.js","assets/query-Umwg5Eql.js","assets/index-BLtDLRey.js"];
const scope = new URL(self.registration.scope);
const shell = new URL("index.html", scope).href;

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(STATIC_FILES.map((file) =>
      new Request(new URL(file, scope), { cache: "reload" })
    ));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) =>
      key.startsWith(CACHE_PREFIX) && key !== CACHE
    ).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;

  if (request.mode === "navigate" && !url.pathname.startsWith(new URL("api/", scope).pathname) && !url.pathname.startsWith(new URL("assets/", scope).pathname)) {
    event.respondWith(fetch(request).catch(async () => {
      const response = await (await caches.open(CACHE)).match(shell);
      return response ?? Response.error();
    }));
    return;
  }

  // Only precached frontend assets qualify. Requests to the API and build ID stay on the network.
  if (!STATIC_FILES.some((file) => new URL(file, scope).href === url.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    return (await cache.match(request)) ?? fetch(request);
  })());
});
