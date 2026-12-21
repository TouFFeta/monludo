"use strict";

/* Service worker minimal sans mise en cache agressive :
   - Permet l'installation PWA propre (Chrome/Edge/Android)
   - Laisse passer 100 % des requêtes réseau en direct pour ne jamais
     servir de code obsolète ni perturber Socket.io / API / Neon Postgres. */

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (!req || req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/socket.io") || url.pathname.startsWith("/api/")) return;
  // Network-only passthrough: always fresh, zero stale online state
  event.respondWith(fetch(req));
});
