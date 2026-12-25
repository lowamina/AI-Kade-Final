// =====================================================
// AI kade - customer's receipt with live status
// order.html?shop=<shopId>&order=<orderId>
// The long random order id is the secret: only someone with this link sees it.
// =====================================================
import { callApi, esc, rs } from "./firebase.js";
import { telLink, whatsappLink } from "./shopinfo.js";
import { rememberOrder } from "./cart.js";

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const shopId = params.get("shop") || "";
const orderId = params.get("order") || "";
const backFromPayHere = params.get("paid") ? "paid" : params.get("cancelled") ? "cancelled" : "";
const startedAt = Date.now();

const STEPS = [
  ["new", "Sent"], ["accepted", "Accepted"], ["ready", "Ready"], ["done", "Done"]
];
const STATUS_TEXT = {
  new: "Waiting for the shop to accept your order.",
  accepted: "The shop accepted your order and is getting it ready.",
  ready: "Your order is ready.",
  done: "Finished. Thank you for shopping!",
  cancelled: "The shop cancelled this order. Call the shop if you have questions."
};

let order = null, timer = null;

if (params.get("new") || backFromPayHere === "paid") {
  $("placedBanner").classList.remove("d-none");
  history.replaceState(null, "", location.pathname + `?shop=${encodeURIComponent(shopId)}&order=${encodeURIComponent(orderId)}`);
}

async function load() {
  try {
    order = await callApi("getOrder", { shopId, orderId });
    $("loadError").classList.add("d-none");
    render();
    rememberOrder({ shopId, orderId, code: order.code, total: order.total, shopName: order.shop.name, status: order.status, paid: order.paid === true });
  } catch (err) {
    if (!order) { $("loadError").textContent = err.message; $("loadError").classList.remove("d-none"); }
  } finally {
    $("loading").classList.add("d-none");
    // Check again until the order is finished. Just back from PayHere: check
    // every 3 seconds for a while, PayHere tells our server within seconds.
    clearTimeout(timer);
    const confirming = order?.status === "awaiting_payment" && backFromPayHere === "paid" && Date.now() - startedAt < 120000;
    if (!order || !["done", "cancelled"].includes(order.status)) timer = setTimeout(load, confirming ? 3000 : 15000);
  }
}

function render() {
  const o = order;
  $("receipt").classList.remove("d-none");
  document.title = `Order #${o.code} – ${o.shop.name}`;
  $("rCode").textContent = `#${o.code}`;

  const cancelled = o.status === "cancelled";
  renderPayment(o);
  const at = STEPS.findIndex(s => s[0] === o.status);
  $("rStatus").textContent = cancelled ? "Cancelled" : o.status === "awaiting_payment" ? "Not paid yet" : STEPS[at]?.[1] || "Sent";
  $("rStatus").className = `status-pill s-${o.status}`;
  $("rSteps").classList.toggle("d-none", cancelled);
  $("rSteps").innerHTML = STEPS.map(([key, label], i) =>
    `<li class="${i <= at ? "done" : ""} ${i === at ? "now" : ""}" ${i === at ? 'aria-current="step"' : ""}>${label}</li>`).join("");
  $("rStatusText").textContent = o.status === "ready"
    ? (o.how === "delivery" ? "Your order is on the way." : "Your order is ready to collect.")
    : STATUS_TEXT[o.status] || "";

  $("rShop").textContent = o.shop.name;
  $("rShopArea").textContent = o.shop.area;
  $("rLines").innerHTML = o.lines.map(l => `
    <div class="receipt-line">
      <span>${l.qty} × ${esc(l.name || l.nameSi)}${l.unit ? ` <small>(${esc(l.unit)})</small>` : ""}</span>
      <span>${rs(l.total)}</span>
    </div>`).join("");
  $("rTotal").textContent = rs(o.total);

  const when = o.createdAt ? new Date(o.createdAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "";
  $("rMeta").innerHTML = [
    `<span>For</span><b>${esc(o.customer.name)}</b>`,
    `<span>${o.how === "delivery" ? "Delivery to" : "Pickup"}</span><b>${o.how === "delivery" ? esc(o.address) : "At the shop"}</b>`,
    `<span>Payment</span><b>${esc(payLabel(o))}</b>`,
    when && `<span>Placed</span><b>${esc(when)}</b>`
  ].filter(Boolean).map(x => `<div>${x}</div>`).join("");

  const wa = whatsappLink(o.shop.whatsapp || o.shop.phone);
  $("waShop").classList.toggle("d-none", !wa || o.status === "awaiting_payment");
  if (wa) $("waShop").href = `${wa}?text=${encodeURIComponent(receiptText())}`;
  const call = telLink(o.shop.phone);
  $("callShop").classList.toggle("d-none", !call);
  if (call) $("callShop").href = call;
}

function payLabel(o) {
  if (o.paid) return "Paid online ✓ (PayHere)";
  if (o.payment === "payhere") return "Online payment (not paid yet)";
  return o.how === "delivery" ? "Cash on delivery" : "Pay at the shop";
}

// Online order that isn't paid yet: confirming, or "pay now"
function renderPayment(o) {
  const box = $("payBox");
  const waiting = o.status === "awaiting_payment";
  const show = waiting || (o.paid && backFromPayHere === "paid");
  box.className = `pay-box${o.paid ? " is-paid" : ""}${show ? "" : " d-none"}`;
  const stopped = ["cancelled", "failed"].includes(o.paymentStatus) || backFromPayHere === "cancelled";
  const stillChecking = waiting && backFromPayHere === "paid" && !stopped && Date.now() - startedAt < 120000;
  if (o.paid) {
    $("payTitle").textContent = "Payment received ✓";
    $("payText").textContent = "PayHere confirmed your payment. The shop got your order.";
  } else if (stillChecking) {
    $("payTitle").textContent = "Confirming your payment…";
    $("payText").textContent = "PayHere is telling the shop. This takes a few seconds.";
  } else {
    $("payTitle").textContent = stopped ? "Payment not finished" : "Waiting for payment";
    $("payText").textContent = "The shop gets your order after you pay. You can try again now.";
  }
  $("payNow").classList.toggle("d-none", o.paid || stillChecking);
  $("payNow").textContent = `Pay ${rs(o.total)} now`;
}

$("payNow").addEventListener("click", async () => {
  const btn = $("payNow");
  btn.disabled = true;
  btn.textContent = "Opening PayHere…";
  $("payError").classList.add("d-none");
  try {
    const { payhere } = await callApi("payOrder", { shopId, orderId });
    const f = document.createElement("form");
    f.method = "POST"; f.action = payhere.url;
    for (const [name, value] of Object.entries(payhere.fields)) {
      const i = document.createElement("input");
      i.type = "hidden"; i.name = name; i.value = value; f.appendChild(i);
    }
    document.body.appendChild(f);
    f.submit();
  } catch (err) {
    btn.disabled = false;
    btn.textContent = `Pay ${rs(order.total)} now`;
    $("payError").textContent = err.message;
    $("payError").classList.remove("d-none");
  }
});

function receiptText() {
  const o = order;
  return [
    `AI kade order #${o.code} – ${o.shop.name}`,
    ...o.lines.map(l => `${l.qty} × ${l.name || l.nameSi}${l.unit ? ` (${l.unit})` : ""} – ${rs(l.total)}`),
    `Total: ${rs(o.total)}`,
    `${o.how === "delivery" ? `Delivery to: ${o.address}` : "Pickup at the shop"} · ${payLabel(o)}`,
    `Name: ${o.customer.name}`,
    `Receipt: ${location.href}`
  ].join("\n");
}

$("shareBtn").addEventListener("click", async () => {
  if (!order) return;
  const msg = $("shareMsg");
  try {
    if (navigator.share) await navigator.share({ title: `Order #${order.code}`, text: receiptText() });
    else { await navigator.clipboard.writeText(receiptText()); msg.textContent = "Receipt copied. Paste it anywhere to keep it."; msg.classList.remove("d-none"); }
  } catch { /* closed the share sheet */ }
});

document.addEventListener("visibilitychange", () => { if (!document.hidden && order) load(); });

if (!shopId || !orderId) {
  $("loading").classList.add("d-none");
  $("loadError").textContent = "This receipt link is not complete.";
  $("loadError").classList.remove("d-none");
} else {
  load();
}
