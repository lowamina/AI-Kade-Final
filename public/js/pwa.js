// =====================================================
// AI kade - installable app helper (loaded on every page)
// Registers the service worker and keeps the browser's "install" offer,
// so a button can show it later (canInstall / install).
// =====================================================
let offer = null;
const listeners = new Set();

export const swReady = "serviceWorker" in navigator
  ? navigator.serviceWorker.register("/sw.js").catch(err => { console.warn("Service worker not registered:", err.message); return null; })
  : Promise.resolve(null);

window.addEventListener("beforeinstallprompt", e => {
  e.preventDefault();
  offer = e;
  listeners.forEach(fn => fn());
});
window.addEventListener("appinstalled", () => { offer = null; listeners.forEach(fn => fn()); });

export const isInstalled = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const canInstall = () => !!offer;
export const onInstallChange = fn => listeners.add(fn);
export async function install() {
  if (!offer) return false;
  offer.prompt();
  const { outcome } = await offer.userChoice;
  offer = null;
  listeners.forEach(fn => fn());
  return outcome === "accepted";
}
