/* NEON TETRIS v5.10.0-mobile — sw.js (Network-First Full PWA Service Worker)
 * Updates only Cache Storage; user settings/records in localStorage (nt54_*) are untouched.
 */
const CACHE_NAME = "neontetris-mobile-v5.10.0";
const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./tetris_mobile_v5.8.html",
  "./style_v5.8.css",
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png",
  "./core_v5.8.js",
  "./stores_v5.4.js",
  "./themes_v5.4.js",
  "./effects_v5.4.js",
  "./audio_v5.4.js",
  "./calib_v5.4.js",
  "./ui_pages_v5.8.js",
  "./ui_v5.8.js",
  "./puyo_core_v5.9.js",
  "./puyo_ui_v5.9.js",
  "./replay_v5.4.js",
  "./net_v5.8.js",
  "./multi_v5.8.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match("./tetris_mobile_v5.8.html")))
  );
});
