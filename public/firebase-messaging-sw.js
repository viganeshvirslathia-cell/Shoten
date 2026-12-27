import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";
import { getFirestore, doc, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";
import {
  getMessaging,
  getToken,
  onMessage,
  isSupported
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-messaging.js";

const FIREBASE_CONFIG = {
  apiKey: "AIzaSyD_XAHQG-Pp4cNsMf1Edj00DwOMDOW_Nps",
  authDomain: "shoten-72c98.firebaseapp.com",
  projectId: "shoten-72c98",
  storageBucket: "shoten-72c98.firebasestorage.app",
  messagingSenderId: "127926934219",
  appId: "1:127926934219:web:d4fc4aa1569dcf3922994e"
};

const VAPID_KEY =
  "BBsAM9RoBy3ZC3biikA-EtpSa-0CcULQqkyazqE81AHS2tn3jLlg5m4v6TuFXiojlK0dtisaFEmbCHW7CIT4YWU";

const SW_PATH = "/firebase-messaging-sw.js";
const USER_COLLECTION = "users";

const app = getApps().length ? getApps()[0] : initializeApp(FIREBASE_CONFIG);
const auth = getAuth(app);
const db = getFirestore(app);

let messagingInstance = null;
let foregroundListenerAttached = false;
let syncInFlight = null;

async function getMessagingSafe() {
  if (typeof window === "undefined") return null;
  if (!("Notification" in window) || !("serviceWorker" in navigator)) return null;
  const supported = await isSupported().catch(() => false);
  if (!supported) return null;
  if (!messagingInstance) {
    messagingInstance = getMessaging(app);
  }
  return messagingInstance;
}

async function registerMessagingSw() {
  const existing = await navigator.serviceWorker.getRegistration(SW_PATH).catch(() => null);
  const reg = existing || (await navigator.serviceWorker.register(SW_PATH, { scope: "/" }));
  await navigator.serviceWorker.ready;
  return reg;
}

export async function syncFirebaseMessagingToken(uid, { requestPermission = false } = {}) {
  if (!uid) return null;
  if (syncInFlight) return syncInFlight;

  syncInFlight = (async () => {
    const messaging = await getMessagingSafe();
    if (!messaging) return null;

    let permission = Notification.permission;
    if (permission === "default" && requestPermission) {
      permission = await Notification.requestPermission();
    }
    if (permission !== "granted") return null;

    const swReg = await registerMessagingSw();

    const token = await getToken(messaging, {
      vapidKey: VAPID_KEY,
      serviceWorkerRegistration: swReg
    });

    if (!token) return null;

    await setDoc(
      doc(db, USER_COLLECTION, uid),
      {
        fcmToken: token,
        fcmUpdatedAt: serverTimestamp()
      },
      { merge: true }
    );

    if (!foregroundListenerAttached) {
      foregroundListenerAttached = true;
      onMessage(messaging, (payload) => {
        const title = payload.notification?.title || payload.data?.title || "Shoten";
        const body = payload.notification?.body || payload.data?.body || "New message";
        const chatId = payload.data?.chatId || "";

        window.dispatchEvent(
          new CustomEvent("shoten:push", {
            detail: { title, body, chatId, payload }
          })
        );

        if (document.hidden && Notification.permission === "granted") {
          swReg.showNotification(title, {
            body,
            icon: "/shoten-logo-192x192.png",
            badge: "/shoten-logo-192x192.png",
            tag: chatId || "shoten-chat",
            renotify: true,
            data: { chatId }
          });
        }
      });
    }

    return token;
  })().finally(() => {
    syncInFlight = null;
  });

  return syncInFlight;
}

export function attachAuthMessagingSync({ requestPermissionOnLogin = false } = {}) {
  return onAuthStateChanged(auth, (user) => {
    if (!user) return;
    const shouldPrompt = requestPermissionOnLogin || Notification.permission === "granted";
    if (shouldPrompt) {
      syncFirebaseMessagingToken(user.uid, { requestPermission: requestPermissionOnLogin }).catch((err) => {
        console.error("FCM sync failed:", err);
      });
    }
  });
}

export { app, auth, db };
