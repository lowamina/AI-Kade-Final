// =====================================================
// AI kade - PayHere online payment (sandbox for the demo)
// Docs: https://support.payhere.lk/api-&-mobile-sdk/checkout-api
//
// 1. checkoutFields(): the form the customer's browser sends to PayHere.
//    The hash is made HERE on the server, so the merchant secret never
//    reaches the browser.
// 2. checkNotify(): PayHere calls our payhereNotify function after the
//    payment. We only trust it when PayHere's md5sig matches, the merchant,
//    amount and currency are ours, and status_code is 2 (success).
// =====================================================
const crypto = require("crypto");

const md5 = s => crypto.createHash("md5").update(String(s)).digest("hex").toUpperCase();
const amount2 = n => (Math.round(Number(n) * 100) / 100).toFixed(2);   // 810 → "810.00"

const CHECKOUT = { sandbox: "https://sandbox.payhere.lk/pay/checkout", live: "https://www.payhere.lk/pay/checkout" };

// hash = UPPER(MD5(merchant_id + order_id + amount + currency + UPPER(MD5(secret))))
function checkoutHash(merchantId, orderId, amount, currency, secret) {
  return md5(`${merchantId}${orderId}${amount2(amount)}${currency}${md5(secret)}`);
}

// cfg: { merchantId, secret, siteUrl, notifyUrl, sandbox }
function checkoutFields(orderId, shopId, order, shop, cfg) {
  const [first, ...rest] = String(order.customer?.name || "Customer").trim().split(/\s+/);
  const back = `${cfg.siteUrl}/order.html?shop=${encodeURIComponent(shopId)}&order=${encodeURIComponent(orderId)}`;
  const items = (order.lines || []).map(l => `${l.qty} x ${l.name || l.nameSi}`).join(", ").slice(0, 200);
  const fields = {
    merchant_id: cfg.merchantId,
    return_url: `${back}&paid=1`,
    cancel_url: `${back}&cancelled=1`,
    notify_url: cfg.notifyUrl,
    order_id: orderId,
    items: `${shop?.name || "AI kade"}: ${items}`,
    currency: "LKR",
    amount: amount2(order.total),
    first_name: first || "Customer",
    last_name: rest.join(" ") || "-",
    email: order.customer?.email || "",
    phone: order.customer?.phone || "",
    address: order.how === "delivery" ? order.address : `Pickup at ${shop?.name || "the shop"}`,
    city: shop?.area || "Colombo",
    country: "Sri Lanka",
    custom_1: shopId,
    custom_2: order.code || ""
  };
  fields.hash = checkoutHash(cfg.merchantId, orderId, order.total, "LKR", cfg.secret);
  return { url: cfg.sandbox ? CHECKOUT.sandbox : CHECKOUT.live, fields };
}

// body: what PayHere POSTed. order: our saved order. Returns what to do.
function checkNotify(body, order, cfg) {
  const b = body || {};
  const sig = md5(`${b.merchant_id}${b.order_id}${b.payhere_amount}${b.payhere_currency}${b.status_code}${md5(cfg.secret)}`);
  if (!b.md5sig || sig !== String(b.md5sig).toUpperCase()) return { ok: false, why: "bad signature" };
  if (String(b.merchant_id) !== String(cfg.merchantId)) return { ok: false, why: "wrong merchant" };
  if (b.payhere_currency !== "LKR") return { ok: false, why: "wrong currency" };
  if (!order) return { ok: false, why: "unknown order" };
  if (amount2(b.payhere_amount) !== amount2(order.total)) return { ok: false, why: "wrong amount" };
  const code = Number(b.status_code);
  const result = code === 2 ? "paid" : code === 0 ? "pending" : code === -1 ? "cancelled" : code === -2 ? "failed" : code === -3 ? "chargedback" : "unknown";
  return { ok: true, result, paymentId: String(b.payment_id || ""), method: String(b.method || "") };
}

module.exports = { checkoutFields, checkoutHash, checkNotify, md5, amount2 };
