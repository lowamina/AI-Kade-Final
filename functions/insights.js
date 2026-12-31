// =====================================================
// AI kade - shop insights (no AI here: plain sums the AI then talks about)
//   shopSummary(): sales, best sellers, naya and running-low items, so the owner
//                  can ASK the chat "what sold most this week?" and get real numbers
//   runningLow():  items that will run out soon, from the last 14 days of orders
// The same runningLow rules are in public/js/lowstock.js (owner's Today card);
// tests/insights.test.js checks both give the same answer.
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
function runningLow(items, orders, now = Date.now()) {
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

const balanceOf = c => (c.entries || []).reduce((s, e) => s + (e.type === "credit" ? e.amount : -e.amount), 0);

// Everything the chat needs to answer business questions, in a small object
function shopSummary(items, orders, naya, now = Date.now(), requests = []) {
  const startToday = new Date(now); startToday.setHours(0, 0, 0, 0);
  const t0 = startToday.getTime();
  const period = (from, to = Infinity) => {
    const list = orders.filter(o => COUNTED(o) && ms(o.createdAt) >= from && ms(o.createdAt) < to);
    return { orders: list.length, sales: list.reduce((s, o) => s + (Number(o.total) || 0), 0) };
  };
  const top = days => Object.values(soldByItem(orders, now, days))
    .sort((a, b) => b.qty - a.qty).slice(0, 5)
    .map(r => ({ name: r.name, qty: r.qty, sales: r.sales }));
  const owing = naya.map(c => ({ name: c.name, owes: balanceOf(c) })).filter(c => c.owes > 0)
    .sort((a, b) => b.owes - a.owes);
  return {
    today: period(t0),
    yesterday: period(t0 - DAY, t0),
    last7Days: period(now - 7 * DAY),
    last30Days: period(now - 30 * DAY),
    bestSellers7Days: top(7),
    bestSellers30Days: top(30),
    ordersWaiting: orders.filter(o => o.status === "new").length,
    outOfStock: items.filter(i => i.inStock === false || i.qty === 0).map(i => i.name).slice(0, 15),
    runningLow: runningLow(items, orders, now).map(r => ({ name: r.name, qty: r.qty, unit: r.unit, daysLeft: r.daysLeft, bring: r.bring })),
    naya: { totalOwed: owing.reduce((s, c) => s + c.owes, 0), customersOwing: owing.length, topOwing: owing.slice(0, 10) },
    customersAskingFor: requests.map(r => ({ item: r.local && r.local !== r.name ? `${r.name} (${r.local})` : r.name,
      requests: r.count || 0, last7Days: (r.dates || []).filter(t => t >= now - 7 * DAY).length, weekly: r.weekly || 0 }))
      .sort((a, b) => b.requests - a.requests).slice(0, 8),
    note: "Sales are online orders through AI kade only (not counter sales). Money in Rs."
  };
}

module.exports = { shopSummary, runningLow, soldByItem, balanceOf, niceAmount };
