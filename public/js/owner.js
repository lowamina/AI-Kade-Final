// =====================================================
// AI kade - owner page: login check, tabs, starts each tab
// =====================================================
import { auth, db, doc, getDoc, onAuthStateChanged, signOut } from "./firebase.js";
import { initChat } from "./chat.js";
import { initStock, getItems } from "./stock.js";
import { initOrders } from "./orders.js";
import { initNaya } from "./naya.js";
import { initProfile } from "./profile.js";

const shopTitle = document.getElementById("shopTitle");

// ---------- tabs ----------
document.querySelectorAll(".tab-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach(b => {
      b.classList.toggle("active", b === btn);
      b.setAttribute("aria-selected", b === btn);
    });
    document.querySelectorAll(".view").forEach(v => v.classList.toggle("d-none", v.id !== btn.dataset.view));
  });
});

// ---------- log out + share ----------
document.getElementById("logoutBtn").addEventListener("click", async () => {
  await signOut(auth);
  location.href = "login.html";
});

document.getElementById("shareBtn").addEventListener("click", async e => {
  const link = `${location.origin}/shop.html?shop=${auth.currentUser.uid}`;
  try {
    await navigator.clipboard.writeText(link);
    e.target.textContent = "Link copied ✓";
  } catch {
    prompt("Copy your shop link:", link);
  }
  setTimeout(() => (e.target.textContent = "Copy shop link"), 2000);
});

// ---------- login check (runs once) ----------
let started = false;
onAuthStateChanged(auth, async user => {
  if (!user) {
    location.href = "login.html";
    return;
  }
  if (started) return;
  started = true;

  const shop = await getDoc(doc(db, "shops", user.uid));
  if (!shop.exists()) {
    location.href = "login.html";   // shop not created yet
    return;
  }
  shopTitle.textContent = shop.data().name;

  const uid = user.uid;
  initStock(uid);
  initOrders(uid, getItems);
  initNaya(uid);
  initChat(uid);
  initProfile(uid, name => (shopTitle.textContent = name));
});
