// WatchLog service worker: opens fast from the cache, and lets the installed app open offline.
// - data files and extras.js carry ?v=<data version> (from version.txt, always fetched fresh), so a cached copy with the
//   same address is the right one: served straight from the cache. Only one version of each file is kept.
// - the page itself opens from the cache at once while a fresh copy is fetched; if it changed, the page is told and
//   shows "New version ready · Reload".
// - version.txt, ?t= requests and anything else: network first, the cache only when offline.
const CACHE = "watchlog-v8";
const SHELL = ["./", "index.html", "manifest.webmanifest", "apple-touch-icon.png", "icon-192.png", "icon-512.png", "favicon-32.png", "return-tapes.gif", "magic-word.gif"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
const offline = () => new Response("Offline", { status: 503, statusText: "Offline" });
async function putOnly(req, res) {                    // keep one version per file: drop other ?v= copies of this path
  const c = await caches.open(CACHE), path = new URL(req.url).pathname;
  for (const k of await c.keys()) { const u = new URL(k.url); if (u.pathname === path && k.url !== req.url) await c.delete(k); }
  await c.put(req, res);
}
async function versioned(req) {                       // ?v=… : cache first
  const hit = await caches.match(req);
  if (hit) return hit;
  try { const res = await fetch(req); if (res.ok || res.status === 404) putOnly(req, res.clone()); return res; }
  catch { return (await caches.match(req, { ignoreSearch: true })) || offline(); }
}
async function page(e) {                              // the page: cache now, refresh in the background
  const key = new URL("./", location).href, c = await caches.open(CACHE), hit = await c.match(key), before = hit && hit.clone();
  const fresh = fetch(e.request).then(async res => {
    if (res.ok && res.type === "basic") {
      const txt = await res.clone().text(), old = before ? await before.text() : null;   // hit itself goes to the page
      await c.put(key, res.clone());
      if (old !== null && old !== txt) {             // tell the page that's opening (it may not exist for a moment yet)
        const id = e.resultingClientId || e.clientId;
        for (let n = 0; n < 40; n++) {
          const cl = id && await self.clients.get(id);
          if (cl) { cl.postMessage({ type: "watchlog-updated" }); break; }
          await new Promise(r => setTimeout(r, 250));
        }
      }
    }
    return res;
  });
  if (hit) { e.waitUntil(fresh.catch(() => {})); return hit; }
  return fresh.catch(() => offline());
}
self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;     // posters, APIs: browser as usual
  if (url.pathname.endsWith(".mp4")) return;                               // videos need range requests: leave them to the browser
  if (req.mode === "navigate") { e.respondWith(page(e)); return; }
  if (url.searchParams.has("v")) { e.respondWith(versioned(req)); return; }
  if (/\.(png|gif|ico|webmanifest)$/.test(url.pathname)) {                // icons and GIFs: cache first, refreshed behind
    e.respondWith(caches.match(url.origin + url.pathname).then(hit => {
      const fresh = fetch(req).then(res => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(url.origin + url.pathname, copy)); } return res; });
      if (hit) { e.waitUntil(fresh.catch(() => {})); return hit; }
      return fresh.catch(() => offline());
    }));
    return;
  }
  e.respondWith(
    fetch(req).then(res => {
      if (res.ok && !url.pathname.endsWith("version.txt")) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(url.origin + url.pathname, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then(hit => hit || offline()))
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
