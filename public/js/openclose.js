// =====================================================
// AI kade - Open / Closed switch in the owner's header
// Saves shops/{uid}.open. Customers see "Open now" / "Closed now",
// and a closed shop can't take orders (checked again on the server).
// Voice: "kade arinawa" / "kade wahanawa" does the same from the chat.
// =====================================================
import { db, doc, onSnapshot, setDoc } from "./firebase.js";

export function initOpenSwitch(uid) {
  const btn = document.getElementById("openToggle");
  const label = document.getElementById("openLabel");
  let open = true;

  onSnapshot(doc(db, "shops", uid), snap => {
    open = snap.data()?.open !== false;
    btn.classList.toggle("is-closed", !open);
    btn.setAttribute("aria-checked", String(open));
    label.textContent = open ? "Open" : "Closed";
    btn.title = open ? "Customers can order. Tap to close the shop." : "Customers can't order. Tap to open the shop.";
  });

  btn.addEventListener("click", async () => {
    btn.disabled = true;
    try {
      await setDoc(doc(db, "shops", uid), { open: !open }, { merge: true });
    } catch (err) {
      alert("Could not change: " + err.message);
    } finally {
      btn.disabled = false;
    }
  });
}
