/* Rak Baca: service worker.
   Cangkang aplikasi disimpan untuk buka cepat dan luring.
   Katalog selalu jaringan dulu supaya panen baru langsung terlihat.
   Gambar halaman dan sampul yang pernah dibuka disimpan (cache-first),
   jadi bab yang sudah pernah dibaca bisa dibuka lagi tanpa jaringan. */
const VER = "rak-v6";
const SHELL = [".", "index.html", "app.js", "styles.css", "cover-kosong.svg",
  "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VER).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) =>
    Promise.all(keys.filter((k) => k !== VER && k !== "rak-img-v1").map((k) => caches.delete(k)))
  ).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  // Katalog: jaringan dulu, cadangan cache.
  if (url.pathname.endsWith("data/index.json")) {
    e.respondWith(fetch(e.request).then((r) => {
      const copy = r.clone();
      caches.open(VER).then((c) => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request)));
    return;
  }
  // Gambar halaman dan sampul dari Release: cache dulu.
  if (url.hostname === "github.com" && url.pathname.includes("/releases/download/")) {
    e.respondWith(caches.open("rak-img-v1").then(async (c) => {
      const hit = await c.match(e.request.url);
      if (hit) return hit;
      const r = await fetch(e.request);
      if (r && (r.status === 200 || r.type === "opaque")) c.put(e.request.url, r.clone());
      return r;
    }));
    return;
  }
  // Sisanya (cangkang): cache dulu, jaringan untuk pembaruan di latar.
  if (url.origin === location.origin) {
    e.respondWith(caches.match(e.request).then((hit) => {
      const net = fetch(e.request).then((r) => {
        if (r && r.status === 200) { const copy = r.clone(); caches.open(VER).then((c) => c.put(e.request, copy)); }
        return r;
      }).catch(() => hit);
      return hit || net;
    }));
  }
});
