// WatchLog service worker: lets the installed app open offline with the last data it saw.
// Always tries the network first, so updates show up right away; the cache is only a fallback.
const CACHE = "watchlog-v7";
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

// Phone notifications sent by the daily refresh (see "Phone notifications" in the README).
self.addEventListener("push", e => {
  let n = {};
  try { n = e.data ? e.data.json() : {}; } catch { n = { body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(n.title || "WatchLog", {
    body: n.body || "", tag: n.tag || undefined, icon: "icon-192.png", badge: "favicon-32.png", data: { url: n.url || "./" },
  }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "./", self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    for (const c of list) if (c.url.startsWith(self.registration.scope)) { c.navigate(url).catch(() => {}); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
