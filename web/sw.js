// Makes the dashboard open without a network, for when the server that hosts
// it is unreachable. Bluetooth needs no network at all.
const CACHE = "pad-2";
const SHELL = [
  "./",
  "index.html",
  "app.js",
  "protocol.js",
  "stats.js",
  "game.js",
  "watch.js",
  "sync.js",
  "expedition.js",
  "expedition-view.js",
  "manifest.webmanifest",
  "icons/icon-192.png",
  "routes/index.json",
];
// Versioned files on a CDN never change, so the stored copy is always right.
const FROZEN = ["https://unpkg.com/leaflet@"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

async function fresh(request) {
  const cache = await caches.open(CACHE);
  try {
    // "no-cache" makes the browser check with the server instead of trusting its own copy.
    const response = await fetch(request, { cache: "no-cache" });
    if (response.ok) cache.put(request, response.clone());
    // A server in trouble (a proxy answering for one that is down) must not stop the page opening.
    if (response.status >= 500) return (await cache.match(request, { ignoreSearch: true })) ?? response;
    return response;
  } catch (err) {
    const stored = await cache.match(request, { ignoreSearch: true });
    if (stored) return stored;
    throw err;
  }
}

async function stored(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  // The newest files win whenever the server answers, so an update never needs a second visit.
  if (new URL(request.url).origin === self.location.origin) event.respondWith(fresh(request));
  else if (FROZEN.some((prefix) => request.url.startsWith(prefix))) event.respondWith(stored(request));
});
