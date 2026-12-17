const CACHE_NAME = "shoten-v3";

const APP_FILES = [
  "./shoten.html",
  "./shoten-login.html",
  "./manifest.json",
  "./shoten-lantern.png"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(APP_FILES))
  );
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(key => key !== CACHE_NAME)
          .map(key => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(event.request)
      .then(response => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => {
            cache.put(event.request, copy);
          });
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(event.request);
        if (cached) return cached;

        if (event.request.mode === "navigate") {
          return (
            (await caches.match("./shoten.html")) ||
            (await caches.match("./shoten-login.html")) ||
            new Response("Offline", { status: 503, statusText: "Offline" })
          );
        }

        return new Response("", { status: 504, statusText: "Gateway Timeout" });
      })
  );
});
