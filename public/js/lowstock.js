// =====================================================
// AI kade - running-low items for the owner's Today card
// Same rules as functions/insights.js (tests/insights.test.js checks they match):
// sold at least 3 in the last 14 days, and the stock lasts 3 days or less.
// =====================================================
const DAY = 86400000;
const COUNTED = o => !["cancelled", "awaiting_payment"].includes(o.status);   // real sales only
const ms = t => (t && typeof t.toMillis === "function" ? t.toMillis()
  : t && typeof t.toDate === "function" ? t.toDate().getTime()
  : typeof t === "number" ? t : t ? Date.parse(t) || 0 : 0);

// Sold per item over the last `days` days: { itemId: { name, qty } }
function soldByItem(orders, now, days) {
  const from = now - days * DAY;
  const out = {};
  for (const o of orders) {
    if (!COUNTED(o) || ms(o.createdAt) < from) continue;
    for (const l of o.lines || []) {
      if (!l.itemId || !(l.qty > 0)) continue;
      const row = out[l.itemId] || (out[l.itemId] = { name: l.name || l.itemId, qty: 0, sales: 0 });
      row.qty += l.qty;
      row.sales += (Number(l.price) || 0) * l.qty;
    }
  }
  return out;
}

// A sensible amount to bring: a week's sales, rounded up to a round number
function niceAmount(n) {
  if (n <= 10) return Math.ceil(n);
  if (n <= 50) return Math.ceil(n / 5) * 5;
  return Math.ceil(n / 10) * 10;
}

// Items running low: sold at least 3 in 14 days, and stock lasts ≤ 3 days (or is 0)
const WINDOW_DAYS = 14, WARN_DAYS = 3, MIN_SOLD = 3;
export function runningLow(items, orders, now = Date.now()) {
  const sold = soldByItem(orders, now, WINDOW_DAYS);
  const out = [];
  for (const it of items) {
    const s = sold[it.itemId];
    if (!s || s.qty < MIN_SOLD || typeof it.qty !== "number" || it.inStock === false && it.qty > 0) continue;
    const perDay = s.qty / WINDOW_DAYS;
    const daysLeft = it.qty <= 0 ? 0 : it.qty / perDay;
    if (daysLeft > WARN_DAYS) continue;
    out.push({
      itemId: it.itemId, name: it.name, nameSi: it.nameSi || null, unit: it.unit || null, qty: it.qty,
      perDay: Math.round(perDay * 10) / 10, daysLeft: Math.floor(daysLeft),
      bring: niceAmount(Math.max(perDay * 7 - Math.max(it.qty, 0), 1))
    });
  }
  return out.sort((a, b) => a.daysLeft - b.daysLeft || b.perDay - a.perDay).slice(0, 8);
}

