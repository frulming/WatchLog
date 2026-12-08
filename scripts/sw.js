// WatchLog service worker: lets the installed app open offline with the last data it saw.
// Always tries the network first, so updates show up right away; the cache is only a fallback.
const CACHE = "watchlog-v6";
const SHELL = ["./", "index.html", "manifest.webmanifest", "apple-touch-icon.png", "icon-192.png", "icon-512.png", "favicon-32.png", "return-tapes.gif", "magic-word.gif"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;     // posters, APIs: browser as usual
  if (url.pathname.endsWith(".mp4")) return;                               // videos need range requests: leave them to the browser
  const key = url.origin + url.pathname;                                   // data files carry ?t=…; cache one copy each
  e.respondWith(
    fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(key, copy)); }
      return res;
    }).catch(() => caches.match(key).then(hit => hit || (req.mode === "navigate" ? caches.match(new URL("./", location).href) : undefined))
      .then(hit => hit || new Response("Offline", { status: 503, statusText: "Offline" })))
  );
});
