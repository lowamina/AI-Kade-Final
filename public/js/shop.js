// =====================================================
// AI kade - customer pages
// shop.html               → customer home: every shop, nearest first,
//                            search an item across all shops
// shop.html?shop=<shopId>  → one shop: profile, live items, "Ask the kade"
// =====================================================
import {
  db, doc, collection, collectionGroup, onSnapshot, callApi, esc, rs
} from "./firebase.js";
import { telLink, whatsappLink, directionsLink } from "./shopinfo.js";
import { itemMatches, findShops, distanceKm, formatKm, walkTime, hasPoint } from "./finder.js";
import { getCart, setQty, cartLines, myOrders, rememberOrder, forgetOrders } from "./cart.js";
import { initGetApp } from "./getapp.js";
import { planList } from "./shoplist.js";
import { qtyText, perUnit } from "./units.js";
import { startVoice, canRecord } from "./voicerec.js";
import { watchCustomer, isFav, toggleFav, signInCustomer, accountOrders, currentCustomer, whenLoaded } from "./customer.js";

// Orders from the customer's account (signed in), else null = this phone's list
let acctList = null;

const HEART = `<svg width="22" height="22" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.5-9.3C1 8 3.4 4.5 7 4.5c2.1 0 3.6 1.1 5 3 1.4-1.9 2.9-3 5-3 3.6 0 6 3.5 4.5 7.2C19.5 16.4 12 21 12 21z"/></svg>`;

const params = new URLSearchParams(location.search);
const shopId = params.get("shop");
const $ = id => document.getElementById(id);
const errorBox = $("shopError");
const showError = t => { errorBox.textContent = t; errorBox.classList.toggle("d-none", !t); };

// ---------- shared bits ----------
const TINTS = ["#1e7d4f", "#2f8f5b", "#b8641d", "#3b6ea8", "#8a4fa3", "#a5452b", "#4a7d1e"];
const tint = text => TINTS[[...String(text || "?")].reduce((n, c) => n + c.codePointAt(0), 0) % TINTS.length];
const firstLetter = s => ([...String(s || "").trim()][0] || "?").toUpperCase();

// Item picture: the product photo if it has one, else a coloured letter tile
function itemTile(i, cls = "item-tile") {
  const t = tint(i.name);
  const url = i.photo?.url;
  if (url && /^(https:|data:image\/)/.test(url)) {
    return `<span class="${cls} has-photo"><img src="${esc(url)}" alt="${esc(i.name || "")}" loading="lazy" referrerpolicy="no-referrer"
      title="${esc(i.photo.credit || "")}" onerror="this.parentNode.classList.remove('has-photo');this.replaceWith(document.createTextNode('${esc(firstLetter(i.name))}'))"></span>`;
  }
  return `<span class="${cls}" style="background:${t}22;color:${t}">${esc(firstLetter(i.name))}</span>`;
}

// Shop photo, or a coloured tile with the first letter
function avatarHtml(s, cls = "shop-avatar") {
  if (s.photo) return `<span class="${cls}" style="background-image:url('${esc(s.photo)}')" aria-hidden="true"></span>`;
  return `<span class="${cls}" style="background:${tint(s.name)};color:#fff" aria-hidden="true">${esc(firstLetter(s.name))}</span>`;
}

function openBadge(s) {
  if (!("open" in s)) return "";
  return s.open === false
    ? `<span class="badge-closed">Closed now</span>`
    : `<span class="badge-open">Open</span>`;
}

const ICONS = {
  call: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
  chat: '<path d="M4 20l1.4-4.2A8 8 0 1 1 8.4 19z"/>',
  directions: '<path d="M3 11l18-8-8 18-2-8-8-2z"/>'
};
const icon = name => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

// Ask for the customer's location once. Never saved anywhere.
function getHere() {
  return new Promise(resolve => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 });
  });
}

if (shopId) showShop(shopId);
else showHome();

// =====================================================
// CUSTOMER HOME
// =====================================================
function showHome() {
  $("homeView").classList.remove("d-none");
  document.title = "AI kade – Find your local shops";

  const input = $("homeSearch");
  const clear = $("homeClear");
  let shops = [];
  let itemsByShop = {};
  let here = null;
  let type = "";
  let itemsReady = false;

  input.value = params.get("q") || "";
  initGetApp();
  const askHome = setupAsk("home", {
    title: q => `Can't find “${q}”?`,
    sub: t => `Ask ${t.map(x => x.name).join(", ")} to stock it. Shops see how many people want it.`,
    button: t => `Ask ${t.length === 1 ? t[0].name : t.length + " shops"} to stock it`
  });

  // Account button + favourites first + orders from every phone
  let acctUid = null;
  watchCustomer((user, profile) => {
    $("acctLabel").textContent = user ? (profile.name || user.displayName || "My account").split(" ")[0] : "Sign in";
    $("acctBtn").setAttribute("aria-label", user ? "My account" : "Sign in to your account");
    const photo = user?.photoURL && /^https:\/\//.test(user.photoURL) ? user.photoURL : "";
    if (photo) $("acctPic").innerHTML = `<img src="${esc(photo)}" alt="" referrerpolicy="no-referrer">`;
    render();
    if ((user?.uid || null) === acctUid) return;
    acctUid = user?.uid || null;
    acctList = null;
    renderMyOrders();
    if (user) accountOrders().then(list => { if (acctUid === user.uid) { acctList = list; renderMyOrders(); } }).catch(() => {});
  });

  // live shops + live items of every shop
  onSnapshot(collection(db, "shops"), snap => {
    shops = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(s => s.hidden !== true);
    renderChips();
    render();
  }, err => showError("Could not load shops: " + err.message));

  onSnapshot(collectionGroup(db, "items"), snap => {
    itemsByShop = {};
    for (const d of snap.docs) {
      const owner = d.ref.parent.parent?.id;
      if (owner) (itemsByShop[owner] ||= []).push({ id: d.id, ...d.data() });
    }
    itemsReady = true;
    render();
  }, err => {
    console.warn("Item search unavailable:", err.message);
    itemsReady = true;
    render();
  });

  // location
  async function locate() {
    $("locText").textContent = "Finding your location…";
    $("locBtn").classList.add("d-none");
    here = await getHere();
    $("locText").textContent = here ? "Showing distance from your location" : "Turn on location to see how far each shop is";
    $("locBtn").textContent = here ? "Refresh" : "Use my location";
    $("locBtn").classList.remove("d-none");
    render();
  }
  $("locBtn").addEventListener("click", locate);
  locate();

  // search
  let timer;
  input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(render, 150); });
  $("homeSearchForm").addEventListener("submit", e => { e.preventDefault(); input.blur(); render(); });
  clear.addEventListener("click", () => { input.value = ""; input.focus(); render(); });

  // ---------- voice search (customers) ----------
  const voiceBtn = $("voiceBtn");
  const heardLine = $("voiceHeard");
  let rec = null;
  if (!canRecord()) voiceBtn.classList.add("d-none");
  function micState(btn, on, busy = false) {
    btn.classList.toggle("on", on);
    btn.classList.toggle("busy", busy);
    btn.setAttribute("aria-pressed", on);
    btn.disabled = busy;
  }
  const say = (el, text, bad = false) => {
    el.textContent = text;
    el.classList.toggle("d-none", !text);
    el.classList.toggle("bad", bad);
  };
  async function voiceSearch() {
    if (rec) {                                    // second tap: stop and search
      const r = rec; rec = null;
      micState(voiceBtn, false, true);
      say(heardLine, "Listening done. Finding it…");
      try {
        const audio = await r.stop();
        const out = await callApi("shopper", { kind: "audio", ...audio });
        if (out.items.length > 1) {               // a whole list: use the shopping list
          openList(true);
          $("listText").value = out.items.map(i => [i.local || i.name, i.qty ? `${i.qty}${i.unit && i.unit !== "pcs" ? " " + i.unit : ""}` : ""].join(" ").trim()).join(", ");
          say(heardLine, `I heard: “${out.heard}”. That's a list, so here are the best shops for it.`);
          showPlan(out.items);
        } else {
          input.value = out.query || out.heard || "";
          say(heardLine, out.heard ? `I heard: “${out.heard}”` : "");
          render();
        }
      } catch (err) {
        say(heardLine, err.message, true);
      }
      micState(voiceBtn, false);
      return;
    }
    try {
      rec = await startVoice({ maxMs: 12000, onLevel: v => voiceBtn.style.setProperty("--level", v), onAutoStop: voiceSearch });
      micState(voiceBtn, true);
      say(heardLine, "Listening… say an item, like “ala kilo ekak” or “பால்”. Tap the mic again when done.");
    } catch (err) {
      rec = null;
      say(heardLine, err.message, true);
    }
  }
  voiceBtn.addEventListener("click", voiceSearch);

  // ---------- smart shopping list ----------
  const listPanel = $("listPanel");
  function openList(on) {
    listPanel.classList.toggle("d-none", !on);
    $("listCard").classList.toggle("open", on);
    $("listOpen").setAttribute("aria-expanded", on);
    if (on && !$("listText").value) setTimeout(() => $("listText").focus(), 50);
  }
  $("listOpen").addEventListener("click", () => openList(listPanel.classList.contains("d-none")));
  $("listClose").addEventListener("click", () => openList(false));
  const listMsg = (t, bad = false) => say($("listMsg"), t, bad);

  $("listGo").addEventListener("click", async () => {
    const text = $("listText").value.trim();
    if (!text) return listMsg("Type or say what you need first.", true);
    $("listGo").disabled = true;
    listMsg("Reading your list…");
    try {
      const out = await callApi("shopper", { kind: "text", text });
      showPlan(out.items);
    } catch (err) {
      listMsg(err.message, true);
    }
    $("listGo").disabled = false;
  });

  let listRec = null;
  $("listMic").addEventListener("click", async () => {
    const btn = $("listMic");
    if (listRec) {
      const r = listRec; listRec = null;
      micState(btn, false, true);
      listMsg("Reading your list…");
      try {
        const out = await callApi("shopper", { kind: "audio", ...(await r.stop()) });
        $("listText").value = out.heard || "";
        showPlan(out.items);
      } catch (err) {
        listMsg(err.message, true);
      }
      micState(btn, false);
      return;
    }
    try {
      listRec = await startVoice({ maxMs: 30000, onLevel: v => btn.style.setProperty("--level", v), onAutoStop: () => btn.click() });
      micState(btn, true);
      listMsg("Listening… say your whole list. Tap the mic again when done.");
    } catch (err) {
      listRec = null;
      listMsg(err.message, true);
    }
  });

  let plan = null;
  const amountText = w => w.qty ? ` · ${w.qty}${w.unit && w.unit !== "pcs" ? " " + w.unit : ""}` : "";
  const kmText = km => km === null || km === undefined ? "" : ` · ${formatKm(km)}`;
  function linesHtml(lines) {
    return `<ul class="plan-lines">${lines.map(l => `
      <li><span>${esc(l.item.name)}${l.item.unit ? ` <small>${esc(l.item.unit)}</small>` : ""} × ${l.qty}</span>
      <b>${l.total === null ? "Ask price" : rs(l.total)}</b></li>`).join("")}</ul>`;
  }
  function showPlan(wants) {
    if (!wants.length) { $("listResult").innerHTML = ""; return listMsg("I couldn't find any products in that. Try “sini 1kg, pan 2”.", true); }
    plan = planList(wants, shops, itemsByShop, here);
    listMsg(`Your list: ${plan.wants.map(w => (w.local || w.name) + amountText(w)).join(", ")}`);
    if (!plan.best.length) { $("listResult").innerHTML = `<p class="empty-box">None of the shops on AI kade have these right now.</p>`; return; }
    const card = (p, i) => `
      <article class="plan-card ${i === 0 ? "top" : ""}">
        <div class="plan-head">
          <div><b>${esc(p.shop.name)}</b><small>${p.found.length} of ${plan.wants.length} items${kmText(p.km)}${p.shop.open === false ? " · Closed now" : ""}</small></div>
          ${i === 0 ? `<span class="plan-badge">Best shop</span>` : ""}
        </div>
        ${linesHtml(p.found)}
        ${p.missing.length ? `<p class="plan-missing">Not here: ${p.missing.map(w => esc(w.local || w.name)).join(", ")}</p>` : ""}
        <div class="plan-foot"><span>Total <b>${rs(p.total)}</b>${p.priced ? "" : " + items without a price"}</span>
          <button type="button" class="btn btn-success btn-sm" data-plan="best" data-i="${i}">Add ${p.found.length} to cart</button></div>
      </article>`;
    const s = plan.split;
    const splitHtml = s.worthIt ? `
      <article class="plan-card split">
        <div class="plan-head"><div><b>Cheapest across ${s.byShop.length} shops</b>
          <small>${s.lines.length} of ${plan.wants.length} items · ${rs(s.total)} in all</small></div></div>
        ${s.byShop.map((g, gi) => `
          <div class="plan-group">
            <div class="plan-group-head"><b>${esc(g.shop.name)}</b><small>${kmText(g.km).replace(" · ", "")}</small>
              <button type="button" class="btn btn-outline-success btn-sm" data-plan="split" data-i="${gi}">Add ${g.lines.length} to cart</button></div>
            ${linesHtml(g.lines)}
          </div>`).join("")}
      </article>` : "";
    $("listResult").innerHTML = card(plan.best[0], 0) + splitHtml + plan.best.slice(1).map((p, i) => card(p, i + 1)).join("");
  }
  $("listResult").addEventListener("click", e => {
    const b = e.target.closest("[data-plan]");
    if (!b || !plan) return;
    const group = b.dataset.plan === "best" ? plan.best[Number(b.dataset.i)] : plan.split.byShop[Number(b.dataset.i)];
    const lines = group.found || group.lines;
    const cart = getCart(group.shop.id);
    for (const l of lines) setQty(group.shop.id, l.item.id, (cart[l.item.id] || 0) + l.qty);
    b.textContent = "Added ✓";
    showToast(`Added ${lines.length} item${lines.length === 1 ? "" : "s"} to ${group.shop.name}'s cart`, `checkout.html?shop=${encodeURIComponent(group.shop.id)}`);
  });

  // Add from the search results, without opening the shop
  $("shopCards").addEventListener("click", e => {
    const btn = e.target.closest(".btn-add");
    if (!btn) return;
    const { shop: sid, item } = btn.dataset;
    setQty(sid, item, (getCart(sid)[item] || 0) + 1);
    const s = shops.find(x => x.id === sid);
    const { count, total } = cartLines(getCart(sid), itemsByShop[sid] || []);
    showToast(`Added to ${s?.name || "the shop"}'s cart · ${count} item${count === 1 ? "" : "s"} · ${rs(total)}`,
      `checkout.html?shop=${encodeURIComponent(sid)}`);
    render();
  });

  // Orders this customer made from this phone (last 7 days), with their status
  renderMyOrders();
  refreshMyOrders();
  $("clearOrders").addEventListener("click", () => {
    if (!confirm("Clear this list? Your orders stay with the shops. Only this phone's list is cleared.")) return;
    forgetOrders();
    renderMyOrders();
  });

  function renderChips() {
    const types = [...new Set(shops.map(s => s.type || "Other"))].sort((a, b) => (a === "Other") - (b === "Other") || a.localeCompare(b));
    if (type && !types.includes(type)) type = "";
    $("typeChips").innerHTML = types.length < 2 ? "" : ["", ...types].map(t => `
      <button type="button" class="chip ${t === type ? "active" : ""}" data-type="${esc(t)}" aria-pressed="${t === type}">${esc(t || "All shops")}</button>`).join("");
  }
  $("typeChips").addEventListener("click", e => {
    const btn = e.target.closest(".chip");
    if (!btn) return;
    type = btn.dataset.type;
    renderChips();
    render();
  });

  function render() {
    const q = input.value.trim();
    clear.classList.toggle("d-none", !q);
    const url = new URL(location.href);
    q ? url.searchParams.set("q", q) : url.searchParams.delete("q");
    history.replaceState(null, "", url);

    const { results, soldOutAt } = findShops(shops, itemsByShop, q, here, type);
    // Favourite shops first (keeps nearest-first inside each group)
    results.sort((a, b) => isFav(b.shop.id) - isFav(a.shop.id));
    const withItem = results.filter(r => r.matches.length);
    const sorted = here ? "nearest first" : "A to Z";

    if (!q) {
      $("resultTitle").textContent = here ? "All shops near you" : "All shops";
      $("resultSub").textContent = `${results.length} shop${results.length === 1 ? "" : "s"} · ${sorted}`;
    } else if (withItem.length) {
      // Same item everywhere ("Potatoes") → use its name, else what they typed
      const it = withItem[0].matches[0];
      const same = withItem.every(r => r.matches.every(m => (m.name || "").toLowerCase() === (it.name || "").toLowerCase()));
      const label = !same ? `“${q}”` : it.nameSi && it.nameSi !== it.name ? `${it.name} (${it.nameSi})` : it.name;
      $("resultTitle").textContent = `${withItem.length} shop${withItem.length === 1 ? " has" : "s have"} ${label}`;
      $("resultSub").textContent = `In stock now · ${sorted}`;
    } else {
      $("resultTitle").textContent = results.length ? `Shops matching “${q}”` : `Nothing found for “${q}”`;
      $("resultSub").textContent = !itemsReady ? "Checking stock…" : "";
    }

    $("shopCards").innerHTML = results.map(r => r.matches.length ? itemCard(r, q) : shopCard(r)).join("");

    const empty = $("homeEmpty");
    empty.classList.toggle("d-none", results.length > 0);
    empty.textContent = !shops.length ? "No shops yet."
      : q ? "No shop has this in stock right now. Try another word, like “potatoes” or “ala”." : "No shops of this type yet.";

    // Nobody has it in stock → let the customer ask nearby shops to stock it
    let targets = [];
    if (q && !withItem.length && itemsReady) {
      const open = shops.filter(s => !s.hidden);
      const near = here ? [...open].sort((a, b) => (distanceKm(here, a) ?? 1e9) - (distanceKm(here, b) ?? 1e9)) : open;
      targets = [...soldOutAt, ...near].filter((s, i, a) => a.findIndex(x => x.id === s.id) === i).slice(0, here ? 3 : 5);
    }
    askHome(q, targets.map(s => ({ id: s.id, name: s.name })));

    const note = $("soldOutNote");
    note.classList.toggle("d-none", !q || !soldOutAt.length);
    note.textContent = soldOutAt.length
      ? `${soldOutAt.map(s => s.name).join(", ")} ${soldOutAt.length === 1 ? "has" : "have"} it, but it's out of stock now.` : "";
  }
}

// ---------- "Ask shops to stock it" (search found nothing) ----------
// update(q, targets): show the box for item q, sent to targets [{ id, name }]
const ASKED = "aikade-asked";
function setupAsk(pre, words) {
  const box = $(pre + "Ask"), btn = $(pre + "AskBtn"), msg = $(pre + "AskMsg");
  let how = "once", item = "", targets = [];
  const keyOf = () => `${item.toLowerCase()}|${targets.map(t => t.id).sort().join(",")}`;
  const asked = () => { try { return JSON.parse(localStorage.getItem(ASKED) || "{}"); } catch { return {}; } };
  const sentToday = () => (Date.now() - (asked()[keyOf()] || 0)) < 86400000;
  box.addEventListener("click", e => {
    const chip = e.target.closest("[data-how]");
    if (!chip) return;
    how = chip.dataset.how;
    box.querySelectorAll("[data-how]").forEach(c => { c.classList.toggle("active", c === chip); c.setAttribute("aria-pressed", c === chip); });
  });
  function paint() {
    const sent = sentToday();
    btn.disabled = sent;
    btn.textContent = sent ? "Request sent ✓" : words.button(targets);
  }
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    msg.classList.add("d-none");
    try {
      const r = await callApi("requestItem", { shopIds: targets.map(t => t.id), item, how });
      const all = asked(); all[keyOf()] = Date.now();
      try { localStorage.setItem(ASKED, JSON.stringify(all)); } catch { /* ignore */ }
      msg.textContent = `Sent. ${r.shops.join(", ")} will see that people want ${r.item}.`;
      msg.className = "small mt-2 mb-0 text-success";
    } catch (err) {
      msg.textContent = err.message;
      msg.className = "small mt-2 mb-0 text-danger";
    }
    paint();
  });
  return function update(q, list) {
    item = (q || "").trim().slice(0, 60);
    targets = list || [];
    const show = item.length >= 2 && targets.length > 0;
    box.classList.toggle("d-none", !show);
    if (!show) return;
    $(pre + "AskTitle").textContent = words.title(item);
    $(pre + "AskSub").textContent = words.sub(targets);
    msg.classList.add("d-none");
    paint();
  };
}

// ---------- "Your orders" on the customer home ----------
function orderTag(o) {
  if (o.status === "awaiting_payment" && !o.paid) return ["Not paid", "awaiting"];
  const labels = { new: o.paid ? "Paid" : "Sent", accepted: "Accepted", ready: "Ready", done: "Done", cancelled: "Cancelled" };
  return [labels[o.status] || "Sent", o.status === "new" && o.paid ? "paid" : o.status || "new"];
}

function renderMyOrders() {
  const recent = acctList ? acctList.slice(0, 6) : myOrders();
  $("clearOrders").classList.toggle("d-none", !!acctList);
  $("myOrdersTitle").innerHTML = acctList ? `Your orders <a href="account.html" class="small fw-normal">See all</a>` : "Your orders";
  $("myOrders").classList.toggle("d-none", !recent.length);
  $("myOrdersList").innerHTML = recent.map(o => {
    const [label, cls] = orderTag(o);
    return `
    <a class="my-order" href="order.html?shop=${encodeURIComponent(o.shopId)}&order=${encodeURIComponent(o.orderId)}">
      <b>#${esc(o.code)}</b><span>${esc(o.shopName || "")}</span>
      <span class="status-pill s-${esc(cls)}">${esc(label)}</span>
      <span>${rs(o.total)}</span>
    </a>`;
  }).join("");
}

// Ask the server for the latest status of orders that aren't finished yet
async function refreshMyOrders() {
  if (acctList) return;
  const open = myOrders().filter(o => !["done", "cancelled"].includes(o.status)).slice(0, 5);
  if (!open.length) return;
  await Promise.allSettled(open.map(async o => {
    const r = await callApi("getOrder", { shopId: o.shopId, orderId: o.orderId });
    rememberOrder({ orderId: o.orderId, status: r.status, paid: r.paid === true });
  }));
  renderMyOrders();
}

let toastTimer;
function showToast(text, href) {
  const t = $("toast");
  t.innerHTML = `<span>${esc(text)}</span>${href ? `<a href="${esc(href)}">Checkout</a>` : ""}`;
  t.classList.remove("d-none");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add("d-none"), 5000);
}

const shopLink = (id, q) => `shop.html?shop=${encodeURIComponent(id)}${q ? `&q=${encodeURIComponent(q)}` : ""}`;

function distanceHtml(km) {
  if (km == null) return "";
  const walk = walkTime(km);
  return `<span class="card-km"><b>${formatKm(km)}</b>${walk ? `<small>${walk}</small>` : ""}</span>`;
}

// Card for the plain list (no search)
function shopCard({ shop: s, km }) {
  const sub = [s.area, s.type].filter(Boolean).join(" · ");
  return `
  <a class="shop-card" href="${shopLink(s.id)}">
    ${avatarHtml(s, "shop-avatar md")}
    <span class="shop-card-body">
      <span class="shop-card-name">${esc(s.name)}${isFav(s.id) ? `<span class="fav-mark" title="Favourite shop" aria-label="Favourite">♥</span>` : ""}</span>
      ${sub ? `<span class="shop-card-sub">${esc(sub)}</span>` : ""}
      ${s.description ? `<span class="shop-card-desc">${esc(s.description)}</span>` : ""}
      ${openBadge(s)}
    </span>
    ${distanceHtml(km)}
  </a>`;
}

// Card when the customer searched an item: shows the item and its price
function itemCard({ shop: s, km, matches }, q) {
  const dir = directionsLink(s);
  const shown = matches.slice(0, 3);
  return `
  <article class="shop-card is-result">
    <div class="shop-card-top">
      ${avatarHtml(s, "shop-avatar md")}
      <span class="shop-card-body">
        <a class="shop-card-name" href="${shopLink(s.id, q)}">${esc(s.name)}</a>
        <span class="shop-card-sub">${esc(s.area || "")}${s.area && "open" in s ? " · " : ""}${openBadge(s)}</span>
      </span>
      ${distanceHtml(km)}
    </div>
    ${shown.map(i => `
      <div class="found-item">
        ${itemTile(i, "item-tile sm")}
        <span class="flex-grow-1">
          <b>${esc(i.name)}${i.nameSi && i.nameSi !== i.name ? ` · ${esc(i.nameSi)}` : ""}</b>
          <small>${rs(i.price)}${perUnit(i.unit) ? " " + esc(perUnit(i.unit)) : ""}${typeof i.qty === "number" ? ` · ${esc(qtyText(i.qty, i.unit))} left` : ""}</small>
        </span>
        ${typeof i.price === "number" && s.open !== false ? `<button type="button" class="btn btn-success btn-add" data-shop="${esc(s.id)}" data-item="${esc(i.id)}" aria-label="Add ${esc(i.name)} from ${esc(s.name)} to cart">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4h2l2.4 11h11L21 8H7"/><circle cx="10" cy="20" r="1.5"/><circle cx="17" cy="20" r="1.5"/></svg>${(getCart(s.id)[i.id] || 0) ? `${getCart(s.id)[i.id]} in cart` : "Add"}</button>` : ""}
      </div>`).join("")}
    ${matches.length > shown.length ? `<small class="text-secondary">+${matches.length - shown.length} more</small>` : ""}
    <div class="card-actions">
      <a class="btn btn-outline-success" href="${shopLink(s.id, q)}">Open shop</a>
      ${dir ? `<a class="btn btn-outline-success" href="${esc(dir)}" target="_blank" rel="noopener">${icon("directions")} Directions</a>` : ""}
    </div>
  </article>`;
}

// =====================================================
// ONE SHOP
// =====================================================
function showShop(id) {
  $("shopView").classList.remove("d-none");

  // Favourite heart (needs an account; asks to sign in the first time)
  const fav = $("favShop");
  watchCustomer(() => {
    const on = isFav(id);
    fav.classList.toggle("on", on);
    fav.setAttribute("aria-pressed", on);
    fav.setAttribute("aria-label", on ? "Remove from favourite shops" : "Add to favourite shops");
  });
  fav.addEventListener("click", async () => {
    fav.disabled = true;
    try {
      if (!currentCustomer()) {
        if (!confirm("Sign in with Google to save your favourite shops? You can still order without signing in.")) return;
        if (!(await signInCustomer())) return;
        await whenLoaded();
        if (isFav(id)) return showToast("Already in your favourite shops");
      }
      const on = await toggleFav(id);
      showToast(on ? "Added to your favourite shops" : "Removed from favourites");
    } catch (err) {
      showToast(err.message);
    } finally {
      fav.disabled = false;
    }
  });
  const list = $("itemList");
  const search = $("search");
  const empty = $("empty");
  const askShop = setupAsk("shop", {
    title: q => `Not here: “${q}”`,
    sub: t => `Ask ${t[0].name} to add it. The owner sees what customers want.`,
    button: t => `Ask ${t[0].name} to add it`
  });
  let items = [];
  let shop = {};
  let here = null;

  search.value = params.get("q") || "";

  // Only show distance here if the customer already allowed location
  navigator.permissions?.query({ name: "geolocation" }).then(p => {
    if (p.state === "granted") getHere().then(h => { here = h; showProfile(shop); });
  }).catch(() => {});

  onSnapshot(doc(db, "shops", id), snap => {
    if (!snap.exists()) return showError("This shop does not exist.");
    if (snap.data().hidden === true) {
      $("shopView").classList.add("d-none");
      return showError("This shop is not available right now.");
    }
    shop = snap.data();
    $("shopName").textContent = shop.name;
    document.title = `${shop.name} – AI kade`;
    showProfile(shop);
  });

  function showProfile(s) {
    $("heroBanner").style.backgroundImage = s.banner ? `url("${s.banner}")` : "";
    const photo = $("heroPhoto");
    photo.style.cssText = s.photo ? `background-image:url("${s.photo}")` : `background:${tint(s.name)};color:#fff`;
    photo.textContent = s.photo ? "" : firstLetter(s.name);

    $("heroName").textContent = s.name || "";
    const km = hasPoint(here) && hasPoint(s) ? formatKm(distanceKm(here, s)) : "";
    $("heroMeta").textContent = [[s.area, km].filter(Boolean).join(" · "), s.hours].filter(Boolean).join("   ·   ");
    $("heroDesc").textContent = s.description || "";
    $("heroDesc").classList.toggle("d-none", !s.description);

    const pill = $("heroOpen");
    pill.classList.toggle("d-none", !("open" in s));
    pill.className = `open-pill ${s.open === false ? "closed" : ""} ${"open" in s ? "" : "d-none"}`;
    pill.textContent = s.open === false ? "Closed now" : "Open now";
    $("closedNote").classList.toggle("d-none", s.open !== false);
    if (items.length) render();

    const call = telLink(s.phone);
    const wa = whatsappLink(s.whatsapp || s.phone);
    const dir = directionsLink(s);
    $("heroActions").innerHTML = [
      call && `<a class="btn btn-success" href="${esc(call)}">${icon("call")} Call</a>`,
      wa && `<a class="btn btn-wa" href="${esc(wa)}" target="_blank" rel="noopener">${icon("chat")} WhatsApp</a>`,
      dir && `<a class="btn btn-outline-success" href="${esc(dir)}" target="_blank" rel="noopener">${icon("directions")} Directions</a>`
    ].filter(Boolean).join("");
  }

  onSnapshot(collection(db, "shops", id, "items"), snap => {
    items = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.inStock !== false) - (a.inStock !== false) || (a.name || "").localeCompare(b.name || ""));
    const times = items.map(i => i.updatedAt?.toDate?.()).filter(Boolean);
    const last = times.length ? new Date(Math.max(...times)) : null;
    $("shopUpdated").textContent = last ? `Stock updated ${timeAgo(last)}` : "";
    render();
  }, err => showError("Could not load items: " + err.message));

  function render() {
    const q = search.value.trim();
    const shown = items.filter(i => itemMatches(i, q));
    const cart = getCart(id);
    const closed = shop.open === false;
    $("itemCount").textContent = `${items.length} item${items.length === 1 ? "" : "s"}`;
    empty.classList.toggle("d-none", shown.length > 0);
    askShop(shown.length || !items.length ? "" : q, [{ id, name: shop.name || "this shop" }]);
    list.innerHTML = shown.map(i => {
      const inStock = i.inStock !== false;
      const canBuy = inStock && typeof i.price === "number" && !closed;
      const max = typeof i.qty === "number" ? Math.min(99, i.qty) : 99;
      const n = canBuy ? Math.min(cart[i.id] || 0, max) : 0;
      const t = tint(i.name);
      const label = esc(i.name || i.nameSi);
      return `
        <div class="item-card ${inStock ? "" : "out"}">
          ${itemTile(i)}
          <span class="item-name">${esc(i.nameSi || i.name)}</span>
          <small class="item-sub">${esc(i.nameSi ? i.name : "")}${i.nameSi && i.unit ? " · " : ""}${esc(i.unit || "")}</small>
          <span class="item-price">${rs(i.price)}${typeof i.price === "number" && perUnit(i.unit) ? ` <small class="item-per">${esc(perUnit(i.unit))}</small>` : ""}</span>
          ${inStock && typeof i.qty === "number" && i.qty > 0 ? `<small class="item-left">${esc(qtyText(i.qty, i.unit))} left</small>` : ""}
          <span class="item-foot">
            <span class="${inStock ? "stock-in" : "stock-out"}">${inStock ? "In stock" : "Out of stock"}</span>
            ${!canBuy ? "" : n ? `
              <span class="stepper" role="group" aria-label="${label} in cart">
                <button type="button" data-step="-1" data-id="${esc(i.id)}" aria-label="Remove one ${label}">−</button>
                <span aria-live="polite">${n}</span>
                <button type="button" data-step="1" data-id="${esc(i.id)}" ${n >= max ? "disabled" : ""} aria-label="Add one more ${label}">+</button>
              </span>` : `
              <button type="button" class="add-btn" data-step="1" data-id="${esc(i.id)}" aria-label="Add ${label} to cart">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
              </button>`}
          </span>
        </div>`;
    }).join("");
    renderCartBar();
    renderCredits();
  }

  // Photo credits (the libraries allow reuse when the author is named)
  function renderCredits() {
    const credited = items.filter(i => i.photo?.url && i.photo.source && i.photo.source !== "owner");
    const box = $("photoCredits");
    box.classList.toggle("d-none", !credited.length);
    $("photoCreditList").innerHTML = credited.map(i =>
      `<li>${esc(i.name)}: <a href="${esc(i.photo.page || "#")}" target="_blank" rel="noopener">${esc(i.photo.credit || i.photo.source)}</a></li>`).join("");
  }

  list.addEventListener("click", e => {
    const btn = e.target.closest("[data-step]");
    if (!btn) return;
    const cart = getCart(id);
    setQty(id, btn.dataset.id, (cart[btn.dataset.id] || 0) + Number(btn.dataset.step));
    render();
  });

  function renderCartBar() {
    const { count, total } = cartLines(getCart(id), items);
    const bar = $("cartBar");
    bar.classList.toggle("d-none", !count);
    document.body.classList.toggle("has-cart", !!count);
    $("cartCount").textContent = `${count} item${count === 1 ? "" : "s"} · ${rs(total)}`;
    $("cartGo").href = `checkout.html?shop=${encodeURIComponent(id)}`;
  }
  // the cart may change in another tab (checkout)
  window.addEventListener("storage", render);
  window.addEventListener("pageshow", render);

  search.addEventListener("input", render);

  // share this shop
  $("shareShop").addEventListener("click", async () => {
    const url = `${location.origin}/shop.html?shop=${encodeURIComponent(id)}`;
    try {
      if (navigator.share) await navigator.share({ title: shop.name || "AI kade", url });
      else { await navigator.clipboard.writeText(url); $("shareShop").setAttribute("aria-label", "Link copied"); }
    } catch { /* customer closed the share sheet */ }
  });

  // ---------- Ask the kade ----------
  const askForm = $("askForm");
  const askInput = $("askInput");
  const askBtn = $("askBtn");
  const answer = $("askAnswer");

  askForm.addEventListener("submit", async e => {
    e.preventDefault();
    const question = askInput.value.trim();
    if (!question) return;
    askBtn.disabled = true;
    answer.classList.remove("d-none", "text-danger");
    answer.textContent = "Checking…";
    try {
      const { reply } = await callApi("ask", { shopId: id, question });
      answer.textContent = reply;
      askInput.value = "";
    } catch (err) {
      answer.classList.add("text-danger");
      answer.textContent = err.message;
    } finally {
      askBtn.disabled = false;
    }
  });
}

function timeAgo(date) {
  const mins = Math.round((Date.now() - date.getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  return date.toLocaleDateString("en-GB");
}
