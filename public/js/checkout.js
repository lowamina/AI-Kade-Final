// =====================================================
// AI kade - checkout (guest, cash on delivery)
// checkout.html?shop=<shopId>
// The server (placeOrder) checks the stock and sets the prices again.
// =====================================================
import { db, doc, collection, onSnapshot, callApi, esc, rs } from "./firebase.js";
import { getCart, setQty, clearCart, cartLines, rememberOrder } from "./cart.js";
import { watchCustomer, currentCustomer, signInCustomer, saveProfile } from "./customer.js";

const $ = id => document.getElementById(id);
const shopId = new URLSearchParams(location.search).get("shop") || "";
const form = $("orderForm");
const errorBox = $("formError");
const placeBtn = $("placeBtn");
let shop = {}, items = [], itemsLoaded = false, placing = false;

const showError = t => { errorBox.textContent = t; errorBox.classList.toggle("d-none", !t); };
const backTo = `shop.html?shop=${encodeURIComponent(shopId)}`;
$("backLink").href = backTo;
$("emptyBack").href = backTo;

// Remember the customer's name and phone on this phone for next time
try {
  const me = JSON.parse(localStorage.getItem("aikade-me") || "{}");
  $("cName").value = me.name || "";
  $("cPhone").value = me.phone || "";
  $("cAddress").value = me.address || "";
  $("cEmail").value = me.email || "";
} catch { /* ignore */ }

if (!shopId) location.href = "shop.html";

// Signed in: fill in the saved details (empty boxes only) and save the order to the account.
// Guest: a small offer to sign in. Ordering works the same either way.
const note = $("acctNote");
let filledFor = null;
watchCustomer((user, profile) => {
  note.classList.remove("d-none");
  if (!user) {
    filledFor = null;
    note.innerHTML = `Ordering as a guest. <button type="button" id="acctSignIn" class="btn btn-link btn-sm p-0 align-baseline">Sign in</button> to keep this order on any phone.`;
    $("acctSignIn").addEventListener("click", async () => {
      try { await signInCustomer(); } catch (err) { showError(err.message); }
    });
    return;
  }
  note.innerHTML = `Signed in as <b>${esc(profile.name || user.displayName || user.email || "you")}</b>. This order is saved to <a href="account.html">your account</a>.`;
  if (filledFor === user.uid) return;
  filledFor = user.uid;
  const fill = (id, v) => { if (v && !$(id).value.trim()) $(id).value = v; };
  fill("cName", profile.name || user.displayName);
  fill("cPhone", profile.phone);
  fill("cAddress", profile.address);
  fill("cEmail", profile.email || user.email);
});

onSnapshot(doc(db, "shops", shopId), snap => {
  shop = snap.data() || {};
  $("shopLine").textContent = [shop.name, shop.area].filter(Boolean).join(" · ");
  document.title = `Your order – ${shop.name || "AI kade"}`;
  const delivers = shop.delivery === true;
  const deliveryInput = form.querySelector('input[value="delivery"]');
  deliveryInput.disabled = !delivers;
  $("deliveryChoice").classList.toggle("disabled", !delivers);
  $("deliveryNote").textContent = delivers ? "To your door" : "This shop doesn't deliver";
  if (!delivers) form.querySelector('input[value="pickup"]').checked = true;
  updateHow();
  render();
});

onSnapshot(collection(db, "shops", shopId, "items"), snap => {
  items = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  itemsLoaded = true;
  render();
});

function render() {
  if (!itemsLoaded || placing) return;
  const { lines, dropped, total } = cartLines(getCart(shopId), items);
  const empty = !lines.length;
  form.classList.toggle("d-none", empty);
  $("emptyCart").classList.toggle("d-none", !empty);

  $("lines").innerHTML = lines.map(({ item: i, qty, total }) => {
    const max = typeof i.qty === "number" ? Math.min(99, i.qty) : 99;
    return `
    <div class="cart-line">
      <span class="flex-grow-1">
        <b>${esc(i.name)}${i.nameSi && i.nameSi !== i.name ? ` · ${esc(i.nameSi)}` : ""}</b>
        <small>${esc(i.unit || "")}${i.unit ? " · " : ""}${rs(i.price)}</small>
      </span>
      <span class="stepper" role="group" aria-label="${esc(i.name)} amount">
        <button type="button" data-step="-1" data-id="${esc(i.id)}" aria-label="${qty === 1 ? "Remove" : "One less"} ${esc(i.name)}">−</button>
        <span>${qty}</span>
        <button type="button" data-step="1" data-id="${esc(i.id)}" ${qty >= max ? "disabled" : ""} aria-label="One more ${esc(i.name)}">+</button>
      </span>
      <span class="line-total">${rs(total)}</span>
    </div>`;
  }).join("");
  $("total").textContent = rs(total);
  $("dropped").textContent = dropped.length ? `Removed (out of stock now): ${dropped.join(", ")}` : "";
  $("dropped").classList.toggle("d-none", !dropped.length);

  const closed = shop.open === false;
  placeBtn.disabled = closed;
  const online = form.querySelector('input[name="pay"]:checked')?.value === "payhere";
  placeBtn.textContent = closed ? "Shop is closed now" : online ? `Pay ${rs(total)} online` : `Place order · ${rs(total)}`;
}

$("lines").addEventListener("click", e => {
  const btn = e.target.closest("[data-step]");
  if (!btn) return;
  const cart = getCart(shopId);
  setQty(shopId, btn.dataset.id, (cart[btn.dataset.id] || 0) + Number(btn.dataset.step));
  render();
});

function updatePay() {
  const online = form.querySelector('input[name="pay"]:checked')?.value === "payhere";
  $("emailNeed").textContent = online ? "(needed for online payment)" : "(optional, for your receipt)";
  $("sandboxNote").classList.toggle("d-none", !online);
  $("placeHint").textContent = online
    ? "Next you'll go to PayHere's secure page to pay. Then you come back to your receipt."
    : "The shop confirms your order. You'll get an order number and a receipt.";
  render();
}

// Send the customer to PayHere's secure page (the server made the hash)
export function goToPayHere({ url, fields }) {
  const f = document.createElement("form");
  f.method = "POST";
  f.action = url;
  for (const [name, value] of Object.entries(fields)) {
    const input = document.createElement("input");
    input.type = "hidden"; input.name = name; input.value = value;
    f.appendChild(input);
  }
  document.body.appendChild(f);
  f.submit();
}

function updateHow() {
  const how = form.querySelector('input[name="how"]:checked')?.value;
  $("addressBox").classList.toggle("d-none", how !== "delivery");
  $("codTitle").textContent = how === "delivery" ? "Cash on delivery" : "Pay at the shop";
  $("codNote").textContent = how === "delivery" ? "Pay when you get your items" : "Pay in cash when you collect";
}
form.addEventListener("change", e => {
  if (e.target.name === "how") updateHow();
  if (e.target.name === "pay") updatePay();
});

form.addEventListener("submit", async e => {
  e.preventDefault();
  showError("");
  const { lines } = cartLines(getCart(shopId), items);
  const how = form.querySelector('input[name="how"]:checked')?.value;
  const body = {
    shopId,
    lines: lines.map(l => ({ itemId: l.item.id, qty: l.qty })),
    name: $("cName").value.trim(),
    phone: $("cPhone").value.trim(),
    note: $("cNote").value.trim(),
    how,
    address: how === "delivery" ? $("cAddress").value.trim() : "",
    email: $("cEmail").value.trim(),
    payment: form.querySelector('input[name="pay"]:checked')?.value === "payhere" ? "payhere" : "cod"
  };
  if (!body.name) return showError("Please enter your name."), $("cName").focus();
  if (!/^(\+?94|0)\d{9}$/.test(body.phone.replace(/[\s\-().]/g, ""))) return showError("Please enter a phone number like 0771234567."), $("cPhone").focus();
  if (how === "delivery" && body.address.length < 5) return showError("Please enter your delivery address."), $("cAddress").focus();
  if (body.email && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(body.email)) return showError("That email doesn't look right."), $("cEmail").focus();
  if (body.payment === "payhere" && !body.email) return showError("Please enter your email for online payment. PayHere sends the payment receipt there."), $("cEmail").focus();

  placing = true;
  placeBtn.disabled = true;
  placeBtn.textContent = body.payment === "payhere" ? "Opening PayHere…" : "Placing your order…";
  try {
    const r = await callApi("placeOrder", body, { withAuth: !!currentCustomer() });
    if (currentCustomer()) saveProfile({ name: body.name, phone: body.phone, email: body.email, ...(body.address ? { address: body.address } : {}) }).catch(() => {});
    try { localStorage.setItem("aikade-me", JSON.stringify({ name: body.name, phone: body.phone, address: body.address, email: body.email })); } catch { /* ignore */ }
    clearCart(shopId);
    rememberOrder({ shopId, orderId: r.orderId, code: r.code, total: r.total, shopName: shop.name || "",
      status: r.payhere ? "awaiting_payment" : "new", paid: false });
    if (r.payhere) return goToPayHere(r.payhere);
    location.href = `order.html?shop=${encodeURIComponent(shopId)}&order=${encodeURIComponent(r.orderId)}&new=1`;
  } catch (err) {
    placing = false;
    showError(err.message);
    render();
  }
});
