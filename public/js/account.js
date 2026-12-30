// =====================================================
// AI kade - customer "My account" page (account.html)
// Sign in, my orders from every phone (with Order again),
// favourite shops, and details filled in at checkout.
// =====================================================
import { db, doc, getDoc, esc, rs } from "./firebase.js";
import { watchCustomer, signInCustomer, signOutCustomer, saveProfile, toggleFav, accountOrders } from "./customer.js";
import { setQty, clearCart, rememberOrder } from "./cart.js";
import { initGetApp } from "./getapp.js";

initGetApp({ dismissible: false });

const $ = id => document.getElementById(id);
const show = (id, on) => $(id).classList.toggle("d-none", !on);
let orders = [];

// ---------- sign in / out ----------
$("signInBtn").addEventListener("click", async () => {
  show("signInError", false);
  $("signInBtn").disabled = true;
  try { await signInCustomer(); } catch (err) { $("signInError").textContent = err.message; show("signInError", true); }
  $("signInBtn").disabled = false;
});
$("signOutBtn").addEventListener("click", async () => {
  const owner = !$("ownerNote").classList.contains("d-none");
  if (!confirm(owner ? "Sign out on this phone? This also signs you out of your shop page." : "Sign out of AI kade on this phone?")) return;
  await signOutCustomer();
});

let shownFor = null;
watchCustomer((user, profile) => {
  show("loading", false);
  show("signedOut", !user);
  show("signedIn", !!user);
  if (!user) { shownFor = null; return; }

  const name = profile.name || user.displayName || "";
  $("meName").textContent = name || "Signed in";
  $("meEmail").textContent = user.email || "";
  const photo = user.photoURL && /^https:\/\//.test(user.photoURL) ? user.photoURL : "";
  $("meAvatar").innerHTML = photo
    ? `<img src="${esc(photo)}" alt="" referrerpolicy="no-referrer">`
    : esc(([...name.trim()][0] || "?").toUpperCase());
  renderFavs(profile.favs || []);

  if (shownFor === user.uid) return;       // first time for this person only
  shownFor = user.uid;
  $("dName").value = profile.name || user.displayName || "";
  $("dPhone").value = profile.phone || "";
  $("dAddress").value = profile.address || "";
  $("dEmail").value = profile.email || user.email || "";
  getDoc(doc(db, "shops", user.uid)).then(s => show("ownerNote", s.exists())).catch(() => {});
  loadOrders();
});

// ---------- my orders ----------
const LABELS = { new: "Sent", accepted: "Accepted", ready: "Ready", done: "Done", cancelled: "Cancelled" };
function tag(o) {
  if (o.status === "awaiting_payment" && !o.paid) return ["Not paid", "awaiting"];
  if (o.status === "new" && o.paid) return ["Paid", "paid"];
  return [LABELS[o.status] || "Sent", o.status || "new"];
}
const day = iso => iso ? new Date(iso).toLocaleDateString("en-LK", { day: "numeric", month: "short" }) : "";

async function loadOrders() {
  $("ordersMsg").textContent = "Loading your orders…";
  show("ordersMsg", true);
  try {
    orders = await accountOrders();
    // keep this phone's quick list in step (home page "Your orders")
    orders.slice(0, 10).forEach(o => rememberOrder({ shopId: o.shopId, orderId: o.orderId, code: o.code, total: o.total, shopName: o.shopName, status: o.status, paid: o.paid }));
    renderOrders();
  } catch (err) {
    $("ordersMsg").textContent = err.message;
  }
}
$("reloadOrders").addEventListener("click", loadOrders);

function renderOrders() {
  $("ordersMsg").textContent = orders.length ? "" : "No orders yet. Your orders will show here, on any phone you sign in on.";
  show("ordersMsg", !orders.length);
  $("ordersList").innerHTML = orders.map((o, n) => {
    const [label, cls] = tag(o);
    const items = o.lines.map(l => `${l.qty} × ${l.name}`).join(", ");
    const receipt = `order.html?shop=${encodeURIComponent(o.shopId)}&order=${encodeURIComponent(o.orderId)}`;
    return `
    <article class="acct-order">
      <div class="acct-order-top">
        <b>#${esc(o.code)}</b>
        <span class="acct-order-shop">${esc(o.shopName)}</span>
        <span class="status-pill s-${esc(cls)}">${esc(label)}</span>
      </div>
      <p class="acct-order-items">${esc(items)}</p>
      <div class="acct-order-foot">
        <small>${esc(day(o.createdAt))} · <b>${rs(o.total)}</b></small>
        <a class="btn btn-outline-secondary btn-sm" href="${receipt}">Receipt</a>
        <button type="button" class="btn btn-success btn-sm" data-again="${n}">Order again</button>
      </div>
    </article>`;
  }).join("");
}

// Order again: same items in the cart (today's prices), then checkout
$("ordersList").addEventListener("click", e => {
  const btn = e.target.closest("[data-again]");
  if (!btn) return;
  const o = orders[Number(btn.dataset.again)];
  if (!o) return;
  clearCart(o.shopId);
  o.lines.forEach(l => l.itemId && setQty(o.shopId, l.itemId, l.qty));
  location.href = `checkout.html?shop=${encodeURIComponent(o.shopId)}`;
});

// ---------- favourite shops ----------
const shopCache = {};
async function renderFavs(favs) {
  show("favsEmpty", !favs.length);
  const shops = (await Promise.all(favs.map(async id => {
    if (!shopCache[id]) {
      try {
        const s = await getDoc(doc(db, "shops", id));
        shopCache[id] = s.exists() && !s.data().hidden ? { id, ...s.data() } : { id, gone: true };
      } catch { shopCache[id] = { id, gone: true }; }
    }
    return shopCache[id];
  }))).filter(s => !s.gone);
  $("favsList").innerHTML = shops.map(s => `
    <div class="acct-fav">
      <a href="shop.html?shop=${encodeURIComponent(s.id)}">
        <b>${esc(s.name)}</b><small>${esc([s.area, s.type].filter(Boolean).join(" · "))}</small>
      </a>
      <button type="button" class="fav-btn on" data-unfav="${esc(s.id)}" aria-label="Remove ${esc(s.name)} from favourites">
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.5-9.3C1 8 3.4 4.5 7 4.5c2.1 0 3.6 1.1 5 3 1.4-1.9 2.9-3 5-3 3.6 0 6 3.5 4.5 7.2C19.5 16.4 12 21 12 21z"/></svg>
      </button>
    </div>`).join("");
}
$("favsList").addEventListener("click", async e => {
  const btn = e.target.closest("[data-unfav]");
  if (!btn) return;
  btn.disabled = true;
  try { await toggleFav(btn.dataset.unfav); } catch (err) { alert(err.message); btn.disabled = false; }
});

// ---------- my details ----------
$("detailsForm").addEventListener("submit", async e => {
  e.preventDefault();
  const msg = $("detailsMsg");
  const phone = $("dPhone").value.trim();
  const email = $("dEmail").value.trim();
  const fail = t => { msg.textContent = t; msg.className = "small mb-0 text-danger"; };
  if (phone && !/^(\+?94|0)\d{9}$/.test(phone.replace(/[\s\-().]/g, ""))) return fail("Please enter a phone number like 0771234567.");
  if (email && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) return fail("That email doesn't look right.");
  $("saveDetails").disabled = true;
  try {
    await saveProfile({ name: $("dName").value, phone, address: $("dAddress").value, email });
    msg.textContent = "Details saved.";
    msg.className = "small mb-0 text-success";
  } catch (err) {
    fail("Could not save: " + err.message);
  }
  $("saveDetails").disabled = false;
});
