// =====================================================
// AI kade - smart shopping list planner (pure functions, tested in Node)
//
//   planList(wants, shops, itemsByShop, here)
//     wants: [{ name, local, qty, unit }] from the AI ("sugar", 2, "kg")
//     → { best: [shop plans, best first], split: { lines, total, byShop } }
//
// A shop plan: { shop, km, found: [line], missing: [want], total, priced }
// A line:      { want, item, qty, price, total }   (qty = how many to put in the cart)
// =====================================================
import { itemMatches, distanceKm } from "./finder.js";

const available = it => it.inStock !== false && !(typeof it.qty === "number" && it.qty <= 0);

// "1 kg" → { base: 1000, kind: "g" },  "500ml" → { base: 500, kind: "ml" }
function amountOf(text) {
  const m = String(text || "").toLowerCase().match(/(\d+(?:\.\d+)?)\s*(kg|kilo|g|gram|grams|l|litre|liter|ml)\b/);
  if (!m) return null;
  const n = Number(m[1]);
  const u = m[2];
  if (u === "kg" || u === "kilo") return { base: n * 1000, kind: "g" };
  if (u.startsWith("g")) return { base: n, kind: "g" };
  if (u === "l" || u.startsWith("lit")) return { base: n * 1000, kind: "ml" };
  return { base: n, kind: "ml" };
}
const wantAmount = w => {
  if (!(w.qty > 0) || !w.unit || w.unit === "pcs") return null;
  return amountOf(`${w.qty} ${w.unit}`);
};

// How many of this item to buy for what they asked ("2 kg" of a "500 g" pack → 4)
export function packsFor(want, item) {
  const need = wantAmount(want);
  const pack = amountOf(item.unit) || amountOf(item.name);
  if (need && pack && need.kind === pack.kind && pack.base > 0) return Math.min(99, Math.max(1, Math.ceil(need.base / pack.base - 1e-9)));
  // loose items sold per kg ("kg" unit, no number) → the number of kg
  if (need && /^\s*(per\s+)?kg\s*$/i.test(item.unit || "") && need.kind === "g") return Math.min(99, Math.max(1, Math.round(need.base / 1000)));
  return Math.min(99, Math.max(1, Math.round(want.qty > 0 && (!want.unit || want.unit === "pcs") ? want.qty : 1)));
}

// The best item in one shop for one want: matching, available, cheapest known price
function bestItem(want, items) {
  const matches = items.filter(it => available(it) && (itemMatches(it, want.name) || (want.local && itemMatches(it, want.local))));
  if (!matches.length) return null;
  return matches.sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity))[0];
}

function line(want, item) {
  const qty = packsFor(want, item);
  const price = typeof item.price === "number" ? item.price : null;
  return { want, item, qty, price, total: price === null ? null : price * qty };
}

export function planList(wants, shops, itemsByShop, here = null) {
  const list = (wants || []).filter(w => w && w.name);
  const open = shops.filter(s => s.hidden !== true);
  const plans = open.map(shop => {
    const items = itemsByShop[shop.id] || [];
    const found = [], missing = [];
    for (const w of list) {
      const it = bestItem(w, items);
      it ? found.push(line(w, it)) : missing.push(w);
    }
    const priced = found.every(l => l.total !== null);
    return {
      shop, found, missing, priced,
      total: found.reduce((s, l) => s + (l.total || 0), 0),
      km: distanceKm(here, shop)
    };
  }).filter(p => p.found.length);

  // Best single shop: most items, open now, then cheaper, then nearer
  const best = plans.sort((a, b) =>
    b.found.length - a.found.length ||
    (a.shop.open === false) - (b.shop.open === false) ||
    (a.priced && b.priced ? a.total - b.total : 0) ||
    (a.km ?? Infinity) - (b.km ?? Infinity)).slice(0, 3);

  // Cheapest mix: each item from the open shop with the lowest price (nearer on a tie)
  const lines = [];
  for (const w of list) {
    let pick = null;
    for (const shop of open.filter(s => s.open !== false)) {
      const it = bestItem(w, itemsByShop[shop.id] || []);
      if (!it) continue;
      const l = { ...line(w, it), shop, km: distanceKm(here, shop) };
      const cost = l.total ?? Infinity, pickCost = pick ? (pick.total ?? Infinity) : Infinity;
      if (!pick || cost < pickCost || (cost === pickCost && (l.km ?? Infinity) < (pick.km ?? Infinity))) pick = l;
    }
    if (pick) lines.push(pick);
  }
  const byShop = [];
  for (const l of lines) {
    let g = byShop.find(x => x.shop.id === l.shop.id);
    if (!g) byShop.push(g = { shop: l.shop, km: l.km, lines: [], total: 0 });
    g.lines.push(l);
    g.total += l.total || 0;
  }
  const split = { lines, byShop, total: lines.reduce((s, l) => s + (l.total || 0), 0), missing: list.filter(w => !lines.some(l => l.want === w)) };

  // Only worth a second trip when it gets more items, or saves at least Rs. 50 (or 5%)
  const top = best[0];
  split.worthIt = !!top && byShop.length > 1 && (lines.length > top.found.length || (top.priced && split.total <= top.total - Math.max(50, top.total * 0.05)));
  return { wants: list, best, split };
}
