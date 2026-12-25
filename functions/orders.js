// =====================================================
// AI kade - checking a customer's order (no Firebase here, easy to test)
//
// checkOrder(body, shop, items) →
//   { error: "message for the customer" }   or
//   { order: { ...ready to save... } }
//
// The SERVER sets the prices from the shop's real stock. Whatever price the
// customer's browser sends is ignored, so nobody can change the total.
// =====================================================

const MAX_LINES = 30;
const MAX_QTY = 99;
const STATUSES = ["awaiting_payment", "new", "accepted", "ready", "done", "cancelled"];

const text = (v, max) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "");

// Sri Lankan phone: 0771234567, 077 123 4567, +94771234567, 94771234567
function cleanPhone(v) {
  const p = String(v || "").replace(/[\s\-().]/g, "");
  if (/^0\d{9}$/.test(p)) return p;
  if (/^\+?94\d{9}$/.test(p)) return "0" + p.replace(/^\+?94/, "");
  return "";
}

// Short code the customer and owner say to each other: "A7K2" (no 0/O, 1/I)
const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function orderCode(random = Math.random) {
  let c = "";
  for (let i = 0; i < 4; i++) c += CODE_LETTERS[Math.floor(random() * CODE_LETTERS.length)];
  return c;
}

// shop: shop document data. items: [{ itemId, name, nameSi, unit, price, qty, inStock }]
function checkOrder(body, shop, items) {
  const b = body || {};
  if (!shop || shop.hidden === true) return { error: "This shop is not available right now." };
  if (shop.open === false) return { error: "This shop is closed right now. Please try again when it opens." };

  const name = text(b.name, 60);
  if (!name) return { error: "Please enter your name." };
  const phone = cleanPhone(b.phone);
  if (!phone) return { error: "Please enter a phone number the shop can call (e.g. 0771234567)." };

  const how = b.how === "delivery" ? "delivery" : b.how === "pickup" ? "pickup" : "";
  if (!how) return { error: "Choose pickup or delivery." };
  if (how === "delivery" && shop.delivery !== true) return { error: "This shop doesn't deliver. Please choose pickup." };
  const address = how === "delivery" ? text(b.address, 200) : "";
  if (how === "delivery" && address.length < 5) return { error: "Please enter your delivery address." };

  const payment = b.payment === "cod" ? "cod" : b.payment === "payhere" ? "payhere" : "";
  if (!payment) return { error: "Choose how you will pay." };

  // Email: optional for cash, needed for online payment (PayHere sends the receipt there)
  const email = text(b.email, 120).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(email)) return { error: "That email doesn't look right. Check it, or leave it empty." };
  if (payment === "payhere" && !email) return { error: "Please enter your email for online payment." };

  const note = text(b.note, 200);

  // Lines: [{ itemId, qty }]. Same item twice → added together.
  if (!Array.isArray(b.lines) || !b.lines.length) return { error: "Your cart is empty." };
  if (b.lines.length > MAX_LINES) return { error: `Too many items in one order (up to ${MAX_LINES}).` };
  const wanted = new Map();
  for (const line of b.lines) {
    const id = line && line.itemId;
    const qty = line && line.qty;
    if (typeof id !== "string" || !id || id.length > 150 || id.includes("/")) return { error: "Something in your cart is not valid. Please open the shop again." };
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY) return { error: `Amounts must be 1 to ${MAX_QTY}.` };
    wanted.set(id, (wanted.get(id) || 0) + qty);
  }

  const byId = new Map(items.map(i => [i.itemId, i]));
  const lines = [];
  for (const [itemId, qty] of wanted) {
    const item = byId.get(itemId);
    const label = item ? (item.name || item.nameSi) : "An item";
    if (!item) return { error: "An item in your cart is no longer sold here. Please check your cart." };
    if (item.inStock === false) return { error: `Sorry, ${label} is out of stock now. Please remove it from your cart.` };
    if (typeof item.price !== "number" || !(item.price >= 0)) return { error: `${label} has no price yet. Please ask the shop.` };
    if (typeof item.qty === "number" && qty > item.qty) return { error: `Only ${item.qty} ${label} left. Please change the amount.` };
    if (qty > MAX_QTY) return { error: `Amounts must be 1 to ${MAX_QTY}.` };
    lines.push({
      itemId, name: item.name || "", nameSi: item.nameSi || "", unit: item.unit || "",
      price: item.price, qty, total: Math.round(item.price * qty * 100) / 100
    });
  }

  const total = Math.round(lines.reduce((s, l) => s + l.total, 0) * 100) / 100;
  return {
    order: {
      code: orderCode(),
      customer: { name, phone, note, email },
      how, address, payment,
      lines, total,
      // Online orders wait for PayHere first; the owner sees them only once paid
      status: payment === "payhere" ? "awaiting_payment" : "new",
      paid: false,
      stockTaken: false
    }
  };
}

// What the customer may see on their receipt (no internal fields)
function receipt(orderId, order, shop) {
  return {
    orderId,
    code: order.code,
    status: STATUSES.includes(order.status) ? order.status : "new",
    customer: { name: order.customer?.name || "" },
    how: order.how, address: order.address || "", payment: order.payment,
    paid: order.paid === true,
    paymentStatus: order.paymentStatus || "",
    lines: (order.lines || []).map(l => ({ name: l.name, nameSi: l.nameSi, unit: l.unit, price: l.price, qty: l.qty, total: l.total })),
    total: order.total,
    createdAt: order.createdAt?.toDate ? order.createdAt.toDate().toISOString() : null,
    shop: {
      name: shop?.name || "", area: shop?.area || "",
      phone: shop?.phone || "", whatsapp: shop?.whatsapp || ""
    }
  };
}

module.exports = { checkOrder, receipt, cleanPhone, orderCode, STATUSES };
