// =====================================================
// AI kade - units ("kg", "500 g", "packet", "bottle"…) and how quantities read
//   cleanUnit("Kilo")        → "kg"
//   qtyText(50, "kg")        → "50 kg"
//   qtyText(20, "500 g")     → "20 × 500 g"
//   qtyText(12, "packet")    → "12 packets"
//   perUnit("1 kg")          → "/ 1 kg"
// The same cleanUnit rules are in functions/index.js (tests check they match).
// =====================================================
const WORDS = [
  [/^(kilo|kilos|kilogram|kilograms|kgs?|කිලෝ|කිලෝ ග්‍රෑම්|கிலோ)$/i, "kg"],
  [/^(gram|grams|grm|gm|g|ග්‍රෑම්|கிராம்)$/i, "g"],
  [/^(liter|litre|liters|litres|ltr|l|ලීටර්|லிட்டர்)$/i, "l"],
  [/^(ml|milliliter|millilitre)$/i, "ml"],
  [/^(packet|packets|pakat|pkt|pack|පැකට්|பாக்கெட்)$/i, "packet"],
  [/^(bottle|bottles|botal|bothal|බෝතල්|பாட்டில்)$/i, "bottle"],
  [/^(pcs|pc|piece|pieces|each|kaali|කෑලි|ஒன்று)$/i, "pcs"],
  [/^(bundle|bundles|miti|මිටි)$/i, "bundle"],
  [/^(tin|tins|can|cans|ටින්)$/i, "tin"],
  [/^(box|boxes|පෙට්ටි)$/i, "box"],
  [/^(dozen|doz)$/i, "dozen"]
];

export function cleanUnit(raw) {
  let s = String(raw ?? "").trim().replace(/\s+/g, " ").slice(0, 20);
  if (!s) return "";
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(.+)$/);           // "500g" → "500 g"
  const num = m ? m[1] : "";
  const word = (m ? m[2] : s).trim();
  for (const [re, unit] of WORDS) if (re.test(word)) return num ? `${num} ${unit}` : unit;
  return num ? `${num} ${word}` : word;
}

const PLURAL = { packet: "packets", bottle: "bottles", bundle: "bundles", tin: "tins", box: "boxes", dozen: "dozen", pcs: "pcs" };

// How a stock quantity reads with its unit
export function qtyText(qty, unit) {
  if (qty === null || qty === undefined || qty === "") return "";
  const u = cleanUnit(unit);
  if (!u) return String(qty);
  if (/^\d/.test(u)) return `${qty} × ${u}`;                 // packs of a size
  if (["kg", "g", "l", "ml"].includes(u)) return `${qty} ${u}`;
  if (PLURAL[u]) return `${qty} ${qty === 1 ? u : PLURAL[u]}`;
  return `${qty} ${u}`;
}

// After a price: "Rs. 265 / kg"
export const perUnit = unit => (cleanUnit(unit) ? `/ ${cleanUnit(unit)}` : "");

// Sold by weight or volume? (a price needs a unit then)
export const needsUnit = item => typeof item?.price === "number" && !cleanUnit(item?.unit);
