// =====================================================
// AI kade - Orders tab (owner)
// Firestore: shops/{uid}/orders  (made by the backend's placeOrder)
// Accept  → stock goes down (items that have a quantity)
// Cancel  → stock comes back if it was taken
// =====================================================
import {
  db, collection, doc, onSnapshot, writeBatch, serverTimestamp, esc, rs
} from "./firebase.js";
import { telLink } from "./shopinfo.js";
import { runningLow } from "./lowstock.js";

const FILTERS = {
  new: o => o.status === "new",
  preparing: o => o.status === "accepted" || o.status === "ready",
  done: o => o.status === "done" || o.status === "cancelled"
};

export function initOrders(uid, getItems) {
  const $ = id => document.getElementById(id);
  const list = $("ordersList");
  const empty = $("ordersEmpty");
  const badge = $("ordersBadge");
  let orders = [];
  let filter = "new";
  let firstLoad = true;
  const seen = new Set();

  onSnapshot(collection(db, "shops", uid, "orders"), snap => {
    orders = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => time(b) - time(a));
    const fresh = orders.filter(o => o.status === "new" && !seen.has(o.id));
    orders.forEach(o => seen.add(o.id));
    if (!firstLoad && fresh.length) newOrderAlert(fresh[0]);
    firstLoad = false;
    render();
  }, err => {
    empty.textContent = "Could not load orders: " + err.message;
    empty.classList.remove("d-none");
  });

  window.addEventListener("aikade-items", () => renderToday());

  $("orderFilters").addEventListener("click", e => {
    const btn = e.target.closest("[data-filter]");
    if (!btn) return;
    filter = btn.dataset.filter;
    render();
  });

  function render() {
    const counts = Object.fromEntries(Object.entries(FILTERS).map(([k, f]) => [k, orders.filter(f).length]));
    const newCount = counts.new;
    badge.textContent = newCount;
    badge.classList.toggle("d-none", !newCount);
    document.title = newCount ? `(${newCount}) AI kade – Owner` : "AI kade – Owner";

    $("orderFilters").innerHTML = [["new", "New"], ["preparing", "Preparing"], ["done", "Done"]].map(([k, label]) =>
      `<button type="button" class="chip ${k === filter ? "active" : ""}" data-filter="${k}" aria-pressed="${k === filter}">${label}${counts[k] ? ` · ${counts[k]}` : ""}</button>`).join("");

    renderToday();
    const shown = orders.filter(FILTERS[filter]);
    empty.classList.toggle("d-none", shown.length > 0);
    empty.textContent = filter === "new"
      ? "No new orders. Share your shop link so customers can order."
      : filter === "preparing" ? "Nothing being prepared." : "No finished orders yet.";
    list.innerHTML = shown.map(card).join("");
  }

  // Today: orders, sales, cash vs online (unpaid online and cancelled don't count)
  function renderToday() {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const today = orders.filter(o => time(o) >= start.getTime() && !["cancelled", "awaiting_payment"].includes(o.status));
    const sales = today.reduce((s, o) => s + (Number(o.total) || 0), 0);
    const online = today.filter(o => o.paid).length;
    $("todayStats").innerHTML = `
      <div><small>Orders today</small><b>${today.length}</b></div>
      <div><small>Sales today</small><b>${rs(sales)}</b></div>
      <div><small>Cash · Online</small><b>${today.length - online} · ${online}</b></div>`;
    renderLow();
  }

  // Running low: from the last 14 days of orders (same rules as the chat's answers)
  function renderLow() {
    const box = $("lowStock");
    const items = (getItems ? getItems() : []).map(i => ({ ...i, itemId: i.id }));
    const low = runningLow(items, orders);
    box.classList.toggle("d-none", !low.length);
    if (!low.length) return;
    const unitOf = l => (l.unit && !/^\d/.test(l.unit) ? " " + l.unit : "");
    box.innerHTML = `
      <div class="low-head">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9L2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>
        <b>Running low</b><small>From your last 14 days of orders</small>
      </div>
      <ul>${low.map(l => `
        <li>
          <span class="low-name">${esc(l.nameSi ? `${l.name} · ${l.nameSi}` : l.name)}</span>
          <span class="low-left ${l.daysLeft === 0 ? "out" : ""}">${l.daysLeft === 0 ? (l.qty > 0 ? "Runs out today" : "Out of stock") : `About ${l.daysLeft} day${l.daysLeft === 1 ? "" : "s"} left`} · ${l.qty > 0 ? l.qty : 0} left</span>
          <span class="low-bring">Bring about <b>${l.bring}${esc(unitOf(l))}</b></span>
        </li>`).join("")}
      </ul>`;
  }

  function card(o) {
    const call = telLink(o.customer?.phone);
    const actions = {
      new: [["cancelled", "Cancel", "btn-outline-danger"], ["accepted", "Accept order", "btn-success"]],
      accepted: [["cancelled", "Cancel", "btn-outline-danger"], ["ready", o.how === "delivery" ? "Sent for delivery" : "Ready to collect", "btn-success"]],
      ready: [["done", o.how === "delivery" ? "Delivered and paid" : "Collected and paid", "btn-success"]]
    }[o.status] || [];
    const statusLabel = { new: "New", accepted: "Accepted", ready: o.how === "delivery" ? "On the way" : "Ready", done: "Done", cancelled: "Cancelled" }[o.status] || o.status;
    return `
    <article class="order-card s-${esc(o.status)}" data-id="${esc(o.id)}">
      <div class="order-top">
        <b class="order-code-sm">#${esc(o.code)}</b>
        <span class="pay-tag ${o.paid ? "paid" : ""}">${o.paid ? "Paid online" : o.how === "delivery" ? "Cash on delivery" : "Pay at shop"}</span>
        <span class="status-pill s-${esc(o.status)}">${statusLabel}</span>
        <small class="ms-auto text-secondary">${esc(ago(o))}</small>
      </div>
      <div class="order-who">${esc(o.customer?.name)} · ${esc(o.customer?.phone)}</div>
      <div class="order-how">${o.how === "delivery" ? `Delivery · ${esc(o.address)}` : "Pickup at the shop"}</div>
      ${o.customer?.note ? `<div class="order-note">“${esc(o.customer.note)}”</div>` : ""}
      <div class="order-lines">${(o.lines || []).map(l => `
        <div><span>${l.qty} × ${esc(l.name || l.nameSi)}${l.unit ? ` <small>(${esc(l.unit)})</small>` : ""}</span><span>${rs(l.total)}</span></div>`).join("")}
      </div>
      <div class="order-total"><span>Total</span><b>${rs(o.total)}</b>
        ${call ? `<a class="ms-auto" href="${esc(call)}">Call customer</a>` : ""}</div>
      ${actions.length ? `<div class="order-actions">${actions.map(([to, label, cls]) =>
        `<button type="button" class="btn ${cls}" data-to="${to}">${label}</button>`).join("")}</div>` : ""}
    </article>`;
  }

  list.addEventListener("click", async e => {
    const btn = e.target.closest("[data-to]");
    if (!btn) return;
    const o = orders.find(x => x.id === btn.closest("[data-id]").dataset.id);
    if (!o) return;
    const to = btn.dataset.to;
    if (to === "cancelled" && !confirm(`Cancel order #${o.code} for ${o.customer?.name || "this customer"}?${o.paid ? "\n\nThis order was paid online. Refund it from your PayHere account." : ""}`)) return;
    btn.disabled = true;
    try {
      await moveOrder(uid, o, to, getItems());
    } catch (err) {
      btn.disabled = false;
      alert("Could not update the order: " + err.message);
    }
  });
}

// Change the status, and take stock off (accept) or put it back (cancel)
export async function moveOrder(uid, o, to, items) {
  const batch = writeBatch(db);
  let stockTaken = o.stockTaken === true;
  const byId = new Map(items.map(i => [i.id, i]));
  const stockChange = sign => {
    for (const l of o.lines || []) {
      const i = byId.get(l.itemId);
      if (!i || typeof i.qty !== "number") continue;      // no quantity kept for this item
      const qty = Math.max(0, i.qty + sign * l.qty);
      batch.update(doc(db, "shops", uid, "items", l.itemId),
        { qty, ...(qty === 0 ? { inStock: false } : sign > 0 && i.inStock === false && i.qty === 0 ? { inStock: true } : {}), updatedAt: serverTimestamp() });
    }
  };
  if (to === "accepted" && !stockTaken) { stockChange(-1); stockTaken = true; }
  if (to === "cancelled" && stockTaken) { stockChange(+1); stockTaken = false; }
  batch.update(doc(db, "shops", uid, "orders", o.id), { status: to, stockTaken, updatedAt: serverTimestamp() });
  await batch.commit();
}

const time = o => o.createdAt?.toDate?.().getTime?.() || 0;
function ago(o) {
  const t = time(o);
  if (!t) return "";
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(t).toLocaleDateString("en-GB");
}

// A short "ding-ding" and a banner when an order arrives (page must be open)
function newOrderAlert(o) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.18].forEach((at, n) => {
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.frequency.value = n ? 1175 : 880;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + at);
      gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.3);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + at);
      osc.stop(ctx.currentTime + at + 0.32);
    });
  } catch { /* browser blocked sound until the owner taps the page */ }
  const bar = document.getElementById("orderToast");
  bar.innerHTML = `<span><b>New order #${esc(o.code)}</b> · ${esc(o.customer?.name || "")} · ${rs(o.total)}</span><button type="button">View</button>`;
  bar.classList.remove("d-none");
  bar.querySelector("button").onclick = () => {
    bar.classList.add("d-none");
    document.querySelector('.tab-btn[data-view="ordersView"]').click();
  };
  setTimeout(() => bar.classList.add("d-none"), 10000);
}
