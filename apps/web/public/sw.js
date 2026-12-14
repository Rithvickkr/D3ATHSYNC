// D3ATHSYNC service worker.
// - Precaches the app shell, sounds, icons and the self-hosted MoveNet model,
//   so repeat visits start instantly and practice mode works offline.
// - Hashed build files (/_next/static) and model/wasm files: cache-first.
// - Pages: network-first, falling back to the cached copy when offline.
// - Never touches the game server connection (/socket.io).
// Bump VERSION when this file's caching logic changes.

const VERSION = "v1";
const SHELL_CACHE = `d3athsync-shell-${VERSION}`;
const STATIC_CACHE = `d3athsync-static-${VERSION}`;
const MODEL_CACHE = `d3athsync-model-${VERSION}`;
const MAX_STATIC_ENTRIES = 80;

const SHELL = ["/", "/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png", "/pistol.mp3", "/sniper.mp3", "/shotgun.mp3"];
const MODEL = [
  "/models/movenet-lightning/model.json",
  "/models/movenet-lightning/group1-shard1of2.bin",
  "/models/movenet-lightning/group1-shard2of2.bin",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const add = async (cacheName, urls) => {
        const cache = await caches.open(cacheName);
        // One missing file shouldn't block installation.
        await Promise.allSettled(urls.map((url) => cache.add(url)));
      };
      await Promise.all([add(SHELL_CACHE, SHELL), add(MODEL_CACHE, MODEL)]);
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL_CACHE, STATIC_CACHE, MODEL_CACHE]);
      for (const key of await caches.keys()) {
        if (key.startsWith("d3athsync-") && !keep.has(key)) await caches.delete(key);
      }
      await self.clients.claim();
    })()
  );
});

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

async function cacheFirst(request, cacheName) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(cacheName);
    await cache.put(request, response.clone());
    if (cacheName === STATIC_CACHE) void trim(STATIC_CACHE, MAX_STATIC_ENTRIES);
  }
  return response;
}

async function networkFirst(request) {
  try {
    const response = await fetch(request);
    if (response.ok) (await caches.open(SHELL_CACHE)).put(request, response.clone());
    return response;
  } catch (err) {
    const cached = (await caches.match(request)) || (request.mode === "navigate" ? await caches.match("/") : undefined);
    if (cached) return cached;
    throw err;
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/socket.io/") || url.pathname.startsWith("/_next/webpack-hmr")) return;

  if (url.pathname.startsWith("/models/") || url.pathname.startsWith("/tfjs-wasm/")) {
    event.respondWith(cacheFirst(request, MODEL_CACHE));
  } else if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/") || url.pathname.endsWith(".mp3")) {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
  } else if (request.mode === "navigate" || url.pathname === "/manifest.webmanifest") {
    event.respondWith(networkFirst(request));
  }
});
