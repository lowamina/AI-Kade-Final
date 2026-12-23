// =====================================================
// AI kade - service worker
// 1. Shows order alerts on the owner's phone (Firebase Cloud Messaging push),
//    even when the AI kade page is closed.
// 2. Makes the site installable ("Add to Home Screen").
// No offline cache on purpose: every deploy shows straight away.
// =====================================================
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

self.addEventListener("push", event => {
  let p = {};
  try { p = event.data ? event.data.json() : {}; } catch { p = {}; }
  const n = p.notification || {};
  const d = p.data || {};
  const title = n.title || d.title || "AI kade";
  const link = (p.fcmOptions && p.fcmOptions.link) || d.link || "/owner.html#orders";

  event.waitUntil((async () => {
    // Owner page open and on screen → it already rings, don't show twice
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (wins.some(w => w.focused && new URL(w.url).pathname.endsWith("/owner.html"))) return;
    await self.registration.showNotification(title, {
      body: n.body || d.body || "",
      icon: n.icon || "/icons/icon-192.png",
      badge: n.badge || "/icons/badge-96.png",
      tag: n.tag || d.code || "aikade",
      renotify: true,
      requireInteraction: true,
      vibrate: [200, 100, 200],
      data: { link }
    });
  })());
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const link = new URL((event.notification.data && event.notification.data.link) || "/owner.html#orders", self.location.origin).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const owner = wins.find(w => new URL(w.url).pathname.endsWith("/owner.html"));
    if (owner) {
      await owner.focus();
      owner.postMessage({ type: "open-orders" });
      return;
    }
    await self.clients.openWindow(link);
  })());
});
