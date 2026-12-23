// =====================================================
// AI kade - find items across shops + distance
// Pure functions (no Firebase), so they can be tested in Node.
//
//   itemMatches(item, query)  → does this item fit what the customer typed?
//   distanceKm(a, b)          → straight-line km between two {lat, lng}
//   findShops(shops, items, query, here) → shop cards for the customer home
// =====================================================
import { nameKey } from "./names.js";

// What people type → English words in item names.
// Singlish, Sinhala (as Latin letters) and Tamil (as Latin letters).
const WORDS = {
  ala: "potato", alla: "potato", urulaikilangu: "potato", kilangu: "potato",
  sini: "sugar", seeni: "sugar", sinii: "sugar",
  pan: "bread", paan: "bread", roti: "bread",
  biththara: "egg", bittara: "egg", bithtara: "egg", muttai: "egg", muttay: "egg",
  parippu: "dhal dal lentil", paruppu: "dhal dal lentil",
  lunu: "onion salt", "rathu lunu": "onion", "loku lunu": "onion", vengayam: "onion",
  sudulunu: "garlic", "sudu lunu": "garlic", poondu: "garlic",
  hal: "rice", haal: "rice", sahal: "rice", arisi: "rice",
  kiri: "milk", paal: "milk", "kiri piti": "milk powder",
  pol: "coconut", thengai: "coconut", "pol thel": "coconut oil",
  thel: "oil", ennai: "oil",
  thea: "tea", te: "tea", thee: "tea", kopi: "coffee",
  kehel: "banana", kesel: "banana", valaippalam: "banana",
  thakkali: "tomato", takkali: "tomato",
  karat: "carrot", gova: "cabbage", bonchi: "beans",
  miris: "chilli chili pepper", "amu miris": "chilli", milagai: "chilli",
  "lunu kudu": "salt", uppu: "salt",
  piti: "flour", "thiringu piti": "flour", maavu: "flour",
  sabbuwa: "soap", "saban": "soap", sabun: "soap",
  mas: "fish meat", malu: "fish", meen: "fish", kukulmas: "chicken", kukul: "chicken", koli: "chicken",
  noodles: "noodle", nudals: "noodle",
  bisket: "biscuit", biskat: "biscuit"
};

// Keys compared the same way as names ("thakkali" and "takali" are the same)
const WORD_INDEX = new Map(Object.entries(WORDS).map(([k, v]) => [nameKey(k), v.split(" ")]));

// "Potatoes" → "potato", "eggs" → "egg"
const singular = w => w.length > 4 && w.endsWith("oes") ? w.slice(0, -2)
  : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w;

const words = text => nameKey(text).split(" ").filter(Boolean).map(singular);

// Every way this item could be called, as compared words
function itemWords(item) {
  const raw = [item.name, item.nameSi, item.nameTa, ...(item.aliases || [])].filter(Boolean).join(" ");
  return words(raw);
}

export function itemMatches(item, query) {
  const q = String(query || "").trim();
  if (!q) return true;
  const have = itemWords(item);
  if (!have.length) return false;
  const qKey = nameKey(q);
  const qWords = words(q);

  // 1. a word of the item starts with what was typed ("pota" → Potatoes, "අල" → අල)
  const starts = w => have.some(h => h.startsWith(w) && (w.length >= 2 || h === w));
  if (qWords.length && qWords.every(starts)) return true;

  // 2. a known Singlish / Tamil word ("ala" → potato, "sini" → sugar)
  const english = WORD_INDEX.get(qKey) || (qWords.length === 1 ? WORD_INDEX.get(qWords[0]) : null);
  if (english && english.some(e => have.some(h => h.startsWith(singular(nameKey(e)))))) return true;

  return false;
}

// Straight-line distance in km (good enough to sort nearby shops)
export function distanceKm(a, b) {
  if (!hasPoint(a) || !hasPoint(b)) return null;
  const rad = x => x * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

export const hasPoint = p => p && typeof p.lat === "number" && typeof p.lng === "number";

// 0.38 → "0.4 km", 12.3 → "12 km", 0.05 → "50 m"
export function formatKm(km) {
  if (km == null) return "";
  if (km < 0.1) return `${Math.max(10, Math.round(km * 100) * 10)} m`;
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
}

// About 12 minutes per km on foot
export function walkTime(km) {
  if (km == null || km > 3) return "";
  return `${Math.max(1, Math.round(km * 12))} min walk`;
}

// shops: [{id, name, area, type, lat, lng, ...}]
// itemsByShop: { shopId: [items] }
// here: {lat, lng} or null
// Returns [{ shop, km, matches, outOfStock, nameMatch }], nearest first.
// With no query: every shop (the type filter still applies).
export function findShops(shops, itemsByShop, query, here, type = "") {
  const q = String(query || "").trim();
  const qKey = nameKey(q);
  const results = [];
  const soldOutAt = [];

  for (const shop of shops) {
    if (type && (shop.type || "Other") !== type) continue;
    const km = distanceKm(here, shop);
    if (!q) { results.push({ shop, km, matches: [], nameMatch: false }); continue; }

    const items = itemsByShop[shop.id] || [];
    const found = items.filter(i => itemMatches(i, q));
    const inStock = found.filter(i => i.inStock !== false);
    const nameMatch = qKey.length >= 2 && nameKey(shop.name || "").includes(qKey);

    if (inStock.length || nameMatch) results.push({ shop, km, matches: inStock, nameMatch });
    else if (found.length) soldOutAt.push(shop);
  }

  // Shops with the item first, then nearest; shops without a location go last
  results.sort((a, b) =>
    (b.matches.length > 0) - (a.matches.length > 0) ||
    (a.km ?? Infinity) - (b.km ?? Infinity) ||
    (a.shop.name || "").localeCompare(b.shop.name || ""));
  return { results, soldOutAt };
}
