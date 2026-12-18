// Service worker: bewaart alleen de app zelf (HTML, CSS, JS, lettertypen,
// iconen), zodat de studio snel opent. Video's, stills en gegevens van
// Supabase gaan altijd rechtstreeks en worden nooit bewaard.
const VERSIE = "studio-v2";
const SCHIL = [
  "./", "index.html", "app.css", "app.js", "config.js", "manifest.webmanifest",
  "vendor/supabase-2.120.1.js", "fonts/SpaceGrotesk-Regular.woff2", "fonts/SpaceGrotesk-Bold.woff2",
  "icons/icon.svg", "icons/apple-touch-icon.png", "icons/icon-192.png", "icons/icon-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSIE).then((c) => c.addAll(SCHIL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSIE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Eerst het netwerk (altijd de nieuwste versie), de bewaarde kopie alleen als je offline bent.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((antwoord) => {
        if (antwoord.ok) {
          const kopie = antwoord.clone();
          caches.open(VERSIE).then((c) => c.put(e.request, kopie));
        }
        return antwoord;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match("index.html"))),
  );
});
