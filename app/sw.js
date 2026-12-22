// Service worker: toont meldingen van de bode en bewaart alleen de app zelf (HTML, CSS, JS, lettertypen,
// iconen), zodat de studio snel opent. Video's, stills en gegevens van
// Supabase gaan altijd rechtstreeks en worden nooit bewaard.
const VERSIE = "studio-v10";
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
    fetch(e.request, { cache: "no-cache" }) // altijd even vragen of er iets nieuws is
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

// ---------- meldingen ----------
// De bode stuurt { titel, tekst, pad }. Elke melding wordt getoond (verplicht op de iPhone).
self.addEventListener("push", (e) => {
  let b = {};
  try { b = e.data ? e.data.json() : {}; } catch { b = { titel: e.data ? e.data.text() : "" }; }
  const pad = typeof b.pad === "string" && b.pad.startsWith("#/") ? b.pad : "";
  e.waitUntil(self.registration.showNotification(b.titel || "Jij regelt 't studio", {
    body: b.tekst || "",
    icon: "icons/icon-192.png",
    badge: "icons/icon-192.png",
    tag: pad || undefined,
    data: { pad },
  }));
});

// Tik op de melding: open de studio op de goede plek (of gebruik het open venster).
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const pad = e.notification.data?.pad || "";
  const doel = new URL(`./${pad}`, self.registration.scope).href;
  e.waitUntil((async () => {
    const vensters = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const open = vensters.find((v) => v.url.startsWith(self.registration.scope));
    if (open) {
      await open.focus();
      open.postMessage({ type: "open", pad });
      return;
    }
    await self.clients.openWindow(doel);
  })());
});
