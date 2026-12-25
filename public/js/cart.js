// =====================================================
// AI kade - guest cart (no customer account)
// Kept in this browser only: { itemId: qty } per shop.
// Receipts the customer made are remembered here too.
// =====================================================
const KEY = shopId => `aikade-cart-${shopId}`;
const ORDERS_KEY = "aikade-orders";

function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode: cart lasts until the page closes */ }
}

const memory = {};   // used when the browser won't keep anything

export function getCart(shopId) {
  const c = read(KEY(shopId), null) ?? memory[shopId] ?? {};
  return c && typeof c === "object" ? c : {};
}

export function setQty(shopId, itemId, qty) {
  const cart = getCart(shopId);
  if (qty > 0) cart[itemId] = Math.min(99, Math.floor(qty)); else delete cart[itemId];
  memory[shopId] = cart;
  write(KEY(shopId), cart);
  return cart;
}

export function clearCart(shopId) {
  memory[shopId] = {};
  try { localStorage.removeItem(KEY(shopId)); } catch { /* ignore */ }
}

// Cart lines with today's prices. Items that disappeared or ran out are dropped.
export function cartLines(cart, items) {
  const byId = new Map(items.map(i => [i.id, i]));
  const lines = [], dropped = [];
  for (const [id, qty] of Object.entries(cart)) {
    const i = byId.get(id);
    if (!i || i.inStock === false || typeof i.price !== "number") { dropped.push(i?.name || id); continue; }
    const max = typeof i.qty === "number" ? Math.min(99, i.qty) : 99;
    const q = Math.min(qty, max);
    if (q > 0) lines.push({ item: i, qty: q, total: i.price * q });
    else dropped.push(i.name);
  }
  return { lines, dropped, count: lines.reduce((s, l) => s + l.qty, 0), total: lines.reduce((s, l) => s + l.total, 0) };
}

// Add an order, or update one we have (keeps its place and date)
export function rememberOrder(o) {
  const list = read(ORDERS_KEY, []);
  const safe = Array.isArray(list) ? list : [];
  const i = safe.findIndex(x => x.orderId === o.orderId);
  if (i >= 0) safe[i] = { ...safe[i], ...o };
  else safe.unshift({ ...o, at: Date.now() });
  write(ORDERS_KEY, safe.slice(0, 10));
}
export function forgetOrders() {
  try { localStorage.removeItem(ORDERS_KEY); } catch { /* ignore */ }
}
export const myOrders = () => {
  const list = read(ORDERS_KEY, []);
  return Array.isArray(list) ? list.filter(o => Date.now() - o.at < 7 * 864e5) : [];
};
