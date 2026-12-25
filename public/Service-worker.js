const CACHE_NAME = "shoten-v5";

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
    caches.keys()
      .then(keys =>
        Promise.all(
          keys
            .filter(key => key !== CACHE_NAME)
            .map(key => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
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
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy)).catch(() => {});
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

self.addEventListener("message", event => {
  if (event.data?.type === "SET_BADGE" && "setAppBadge" in self.navigator) {
    const count = Number(event.data.count) || 0;
    (count > 0 ? self.navigator.setAppBadge(count) : self.navigator.clearAppBadge()).catch(() => {});
  }
});

self.addEventListener("push", event => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch (_) {
      payload = { notification: { title: "Shoten", body: event.data.text() } };
    }
  }

  const n = payload.notification || {};
  const d = payload.data || {};
  const title = n.title || d.senderName || "Shoten";

  const options = {
    body: n.body || d.text || "New activity",
    icon: "./shoten-lantern.png",
    badge: "./shoten-lantern.png",
    renotify: true,
    data: d
  };

  if (d.messageId) {
    options.tag = `msg-${d.messageId}`;
  }

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const d = event.notification.data || {};
  const targetUrl = d.groupId
    ? `./shoten.html?groupId=${encodeURIComponent(d.groupId)}`
    : "./shoten.html";

  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
      for (const client of list) {
        if ("focus" in client) {
          client.postMessage({ type: "OPEN_PUSH_TARGET", data: d });
          return client.focus();
        }
      }
      return clients.openWindow(targetUrl);
    })
  );
});
