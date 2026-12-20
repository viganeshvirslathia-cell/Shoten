importScripts("https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js");

firebase.initializeApp({
  apiKey: "AIzaSyD_XAHQG-Pp4cNsMf1Edj00DwOMDOW_Nps",
  authDomain: "shoten-72c98.firebaseapp.com",
  projectId: "shoten-72c98",
  storageBucket: "shoten-72c98.firebasestorage.app",
  messagingSenderId: "127926934219",
  appId: "1:127926934219:web:d4fc4aa1569dcf3922994e"
});

const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
  const title = payload.notification?.title || payload.data?.title || "New message";
  const body = payload.notification?.body || payload.data?.body || "";
  const chatId = payload.data?.chatId || "";

  self.registration.showNotification(title, {
    body,
    icon: "/shoten-logo-192x192.png",
    badge: "/shoten-logo-192x192.png",
    tag: chatId || "shoten-chat",
    renotify: true,
    data: { chatId }
  });


self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const chatId = event.notification.data?.chatId || "";
  const targetUrl = chatId ? `/?chat=${encodeURIComponent(chatId)}` : "/";

  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ("focus" in client) {
          client.postMessage({ type: "OPEN_CHAT", chatId });
          return client.focus();
        }
      }
      return clients.openWindow(targetUrl);
    })
  );
});
