// =====================================================
// AI kade - order alerts on the owner's phone + "install the app"
// Uses Firebase Cloud Messaging. The phone's token is saved in
// shops/{uid}/devices/{id}; the backend (onNewOrder) sends to it.
// =====================================================
import { app, db, doc, setDoc, deleteDoc, serverTimestamp } from "./firebase.js";
import { swReady, isIos, isInstalled, canInstall, install, onInstallChange } from "./pwa.js";

// STEP: Firebase console → Project settings → Cloud Messaging →
// Web Push certificates → "Generate key pair" → copy the key here.
// (This key is public. It is not a secret.)
export const VAPID_KEY = "BA_tAr0AG_Q7bPGRzjr-2wlOmrToDVNR2KgLtlSnVW7bbHWh3xpfWkY51KqFTAjJTA1woXbx9KETC3MhMUkdIAE";

const FCM = "https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging.js";
const SAVED = "aikade-alerts";


export function initAlerts(uid) {
  const $ = id => document.getElementById(id);
  const text = $("alertsText");
  const btn = $("alertsBtn");
  const off = $("alertsOff");
  const test = $("alertsTest");
  let messaging = null, fcm = null;

  const saved = () => { try { return JSON.parse(localStorage.getItem(SAVED) || "null"); } catch { return null; } };
  const save = v => { try { v ? localStorage.setItem(SAVED, JSON.stringify(v)) : localStorage.removeItem(SAVED); } catch { /* ignore */ } };

  function show(message, { button = "", on = false } = {}) {
    text.textContent = message;
    btn.textContent = button;
    btn.classList.toggle("d-none", !button);
    off.classList.toggle("d-none", !on);
    test.classList.toggle("d-none", !on);
    $("alertsCard").classList.toggle("is-on", on);
  }

  async function load() {
    if (fcm) return true;
    try {
      fcm = await import(FCM);
      if (!(await fcm.isSupported())) return false;
      messaging = fcm.getMessaging(app);
      return true;
    } catch (err) {
      console.warn("Alerts not available:", err.message);
      return false;
    }
  }

  async function refresh() {
    if (!VAPID_KEY) return show("Order alerts need the Web Push key. Add it in js/alerts.js (see the comment there).");
    if (isIos() && !isInstalled()) return show("On iPhone: tap Share, then “Add to Home Screen”. Open AI kade from the new icon and turn alerts on there.");
    if (!("Notification" in window) || !(await load())) return show("This browser can't show alerts. Use Chrome on Android, or Chrome/Edge on a laptop.");
    if (Notification.permission === "denied") return show("Alerts are blocked for this site. Allow notifications in the browser's site settings, then reload.");
    if (Notification.permission === "granted" && saved()) {
      show("On for this phone. You'll get a buzz for every new order, even when AI kade is closed.", { on: true });
      keepTokenFresh();
      return;
    }
    show("Get a buzz on this phone for every new order, even when AI kade is closed.", { button: "Turn on alerts" });
  }

  // Ask once, then save this phone's token for the backend
  async function turnOn() {
    btn.disabled = true;
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") return refresh();
      await keepTokenFresh(true);
      await refresh();
    } catch (err) {
      show("Could not turn on alerts: " + err.message, { button: "Try again" });
    } finally {
      btn.disabled = false;
    }
  }

  async function keepTokenFresh(force = false) {
    const reg = await swReady;
    if (!reg) throw new Error("the service worker didn't start");
    const token = await fcm.getToken(messaging, { vapidKey: VAPID_KEY, serviceWorkerRegistration: reg });
    if (!token) throw new Error("no token from Firebase");
    const old = saved();
    if (!force && old && old.token === token) return;
    const id = await shortHash(token);
    await setDoc(doc(db, "shops", uid, "devices", id), { token, label: deviceLabel(), updatedAt: serverTimestamp() });
    if (old && old.id !== id) deleteDoc(doc(db, "shops", uid, "devices", old.id)).catch(() => {});
    save({ id, token });
  }

  async function turnOff() {
    const old = saved();
    try {
      if (old) await deleteDoc(doc(db, "shops", uid, "devices", old.id));
      if (messaging) await fcm.deleteToken(messaging);
    } catch (err) {
      console.warn(err);
    }
    save(null);
    show("Alerts are off for this phone.", { button: "Turn on alerts" });
  }

  async function sendTest() {
    const reg = await swReady;
    await reg?.showNotification("Test alert · AI kade", {
      body: "Order alerts are working on this phone.",
      icon: "/icons/icon-192.png", badge: "/icons/badge-96.png", tag: "aikade-test", data: { link: "/owner.html#orders" }
    });
  }

  btn.addEventListener("click", turnOn);
  off.addEventListener("click", turnOff);
  test.addEventListener("click", sendTest);
  refresh();

  // ---------- install the app ----------
  const card = $("installCard");
  const installBtn = $("installBtn");
  function showInstall() {
    const ios = isIos() && !isInstalled();
    card.classList.toggle("d-none", isInstalled() || (!canInstall() && !ios));
    $("installText").textContent = ios
      ? "Tap Share, then “Add to Home Screen” to get AI kade Shop as an app."
      : "Add AI kade Shop to your home screen. It opens like an app.";
    installBtn.classList.toggle("d-none", !canInstall());
  }
  installBtn.addEventListener("click", install);
  onInstallChange(showInstall);
  showInstall();
}

async function shortHash(text) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].slice(0, 16).map(b => b.toString(16).padStart(2, "0")).join("");
}

function deviceLabel() {
  const ua = navigator.userAgent;
  const os = /android/i.test(ua) ? "Android" : /iphone|ipad/i.test(ua) ? "iPhone" : /windows/i.test(ua) ? "Windows" : /mac/i.test(ua) ? "Mac" : "Phone";
  const br = /edg\//i.test(ua) ? "Edge" : /chrome|crios/i.test(ua) ? "Chrome" : /firefox/i.test(ua) ? "Firefox" : /safari/i.test(ua) ? "Safari" : "Browser";
  return `${os} · ${br}`;
}
