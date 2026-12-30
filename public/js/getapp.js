// =====================================================
// AI kade - "Get the AI kade app" card for customers
// Android / desktop Chrome: one tap opens the browser's install popup.
// iPhone: there is no install button, so it shows the two steps instead.
// Hidden once the app is installed, or for 14 days after "Not now".
// =====================================================
import { isInstalled, isIos, canInstall, install, onInstallChange } from "./pwa.js";

const HIDE_KEY = "aikade-getapp-hidden";
const HIDE_DAYS = 14;

const hiddenByUser = () => {
  try { return Date.now() < Number(localStorage.getItem(HIDE_KEY) || 0); } catch { return false; }
};

export function initGetApp({ dismissible = true } = {}) {
  const card = document.getElementById("getApp");
  if (!card) return;
  const btn = document.getElementById("getAppBtn");
  const sub = document.getElementById("getAppSub");
  const close = document.getElementById("getAppClose");
  const normalSub = sub.textContent;
  let iosSteps = false;

  function update() {
    const ios = isIos() && !isInstalled();
    const show = !isInstalled() && (canInstall() || ios) && !(dismissible && hiddenByUser());
    card.classList.toggle("d-none", !show);
    if (!show) return;
    btn.textContent = canInstall() ? "Install" : iosSteps ? "Got it" : "How?";
    sub.innerHTML = iosSteps
      ? `Tap <b>Share</b> <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-label="(the square with an arrow)"><path d="M12 3v12M8 7l4-4 4 4M5 12v8h14v-8"/></svg> at the bottom of Safari, then <b>Add to Home Screen</b>.`
      : normalSub;
  }

  btn.addEventListener("click", async () => {
    if (canInstall()) {
      await install();
    } else if (isIos()) {
      if (iosSteps) {                       // "Got it": hide for a while
        try { localStorage.setItem(HIDE_KEY, String(Date.now() + HIDE_DAYS * 864e5)); } catch { /* ignore */ }
        iosSteps = false;
      } else {
        iosSteps = true;
      }
    }
    update();
  });
  close?.addEventListener("click", () => {
    try { localStorage.setItem(HIDE_KEY, String(Date.now() + HIDE_DAYS * 864e5)); } catch { /* ignore */ }
    update();
  });

  onInstallChange(update);   // the browser's install offer can arrive a bit later
  update();
}
