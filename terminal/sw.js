const CACHE_PREFIX = `sklad-terminal:${self.registration.scope}:`;
const CACHE = CACHE_PREFIX + "sklad-pages-terminal-warehouse-pages-20270102.1";
const STATIC_FILES = ["index.html","dock-at-dusk.webp","manifest.webmanifest","icon-192.png","icon-512.png","icon-maskable-512.png","fonts/onest-cyrillic.woff2","fonts/onest-latin.woff2","fonts/jetbrains-mono-cyrillic.woff2","fonts/jetbrains-mono-latin.woff2","assets/winter-depot-zp6-tUOz.webp","assets/index-CUxaKFSM.css","assets/react-B9bxLauI.js","assets/controls-BWB_GaRF.js","assets/query-D-3BagAm.js","assets/index-DGTslRjQ.js"];
const scope = new URL(self.registration.scope);
const shell = new URL("index.html", scope).href;

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(STATIC_FILES.map((file) =>
      new Request(new URL(file, scope), { cache: "reload" })
    ));
    // Не активируем смешанную версию, если CDN ещё возвращает старый HTML.
    const html = await (await cache.match(shell))?.text();
    const version = CACHE.slice((CACHE_PREFIX + "sklad-pages-terminal-").length);
    if (!html?.includes(`name="terminal-build" content="${version}"`)) {
      throw new Error("Terminal HTML and worker versions differ");
    }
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
    event.respondWith((async () => {
      const response = await fetch(request, { cache: "no-store" }).catch(() => null);
      if (response?.ok) return response;
      return (await (await caches.open(CACHE)).match(shell)) ?? response ?? Response.error();
    })());
    return;
  }

  // Only precached frontend assets qualify. Requests to the API and build ID stay on the network.
  if (!STATIC_FILES.some((file) => new URL(file, scope).href === url.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    return (await cache.match(request)) ?? fetch(request);
  })());
});
