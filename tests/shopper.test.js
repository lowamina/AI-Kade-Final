// Tests for: customer voice search + smart shopping list (functions/index.js "shopper",
// public/js/shoplist.js) and talk back text rules (public/js/talkback.js)
// Fake Firebase and fake Gemini, no internet:  node tests/shopper.test.js
const Module = require("module");
const path = require("path");

let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`  ${ok ? "✓" : "✗"} ${name}${ok ? "" : "  → " + extra}`); };

const fakes = {
  "firebase-admin": {
    initializeApp() {}, auth: () => ({ verifyIdToken: async () => { throw new Error("no"); } }), messaging: () => ({}),
    firestore: Object.assign(() => ({ doc: () => ({ get: async () => ({ exists: false }) }), collection: () => ({ get: async () => ({ docs: [] }) }) }), { FieldValue: { serverTimestamp: () => null } })
  },
  "firebase-functions/v2/https": { onRequest: (o, fn) => fn },
  "firebase-functions/v2/firestore": { onDocumentCreated: (o, fn) => fn, onDocumentUpdated: (o, fn) => fn },
  "firebase-functions/params": { defineSecret: n => ({ value: () => n === "ROAR_API_KEY" ? "none" : "K" }), defineString: (n, o) => ({ value: () => o.default }) },
  "firebase-functions/logger": { error() {}, warn() {} }
};
const realLoad = Module._load;
Module._load = (r, p, m) => fakes[r] || realLoad(r, p, m);

let geminiReply = null, calls = [];
global.fetch = async (url, opts) => {
  const body = JSON.parse(opts.body);
  calls.push(body);
  if (geminiReply === "down") return { ok: false, status: 503, text: async () => "busy" };
  return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(geminiReply) }] } }] }) };
};
const fn = require(path.join(__dirname, "../functions/index.js"));
let ipN = 0;
const call = (body, ip) => new Promise(resolve => {
  const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); } };
  fn.shopper({ method: "POST", body, ip: ip || "10.9.0." + (++ipN), get: () => "" }, res);
});

(async () => {
  console.log("Backend: shopper (voice search + list)");
  geminiReply = { heard: "sini kilo 2i pan 1i", query: "sugar", items: [
    { name: "Sugar", local: "sini", qty: 2, unit: "kg" }, { name: "bread", local: "pan", qty: 1, unit: "pcs" },
    { name: "milk", local: null, qty: -5, unit: "gallon" }, { name: "" }] };
  let r = await call({ kind: "text", text: "sini kilo 2i pan 1i" });
  check("list read by the AI, cleaned", r.code === 200 && r.body.items.length === 3 && r.body.items[0].name === "sugar" && r.body.items[0].qty === 2, JSON.stringify(r.body));
  check("bad qty and unknown unit dropped, not invented", r.body.items[2].qty === null && r.body.items[2].unit === null);
  check("AI told to use the customer prompt", calls.at(-1).systemInstruction.parts[0].text.includes("CUSTOMERS of small Sri Lankan shops"));
  geminiReply = { heard: "ala kilo ekak", query: "potato", items: [{ name: "potato", local: "ala", qty: 1, unit: "kg" }] };
  r = await call({ kind: "audio", mimeType: "audio/wav", data: "UklGRg==" });
  check("voice search: query comes back", r.body.query === "potato" && r.body.heard === "ala kilo ekak", JSON.stringify(r.body));
  check("…the voice note was sent to the AI", !!calls.at(-1).contents[0].parts.find(p => p.inlineData));
  geminiReply = "down";
  r = await call({ kind: "text", text: "sini 2kg, pan 1, parippu 500g" });
  check("AI down → typed list still split by commas", r.code === 200 && r.body.ai === null && r.body.items.length === 3 && r.body.items[0].unit === "kg" && r.body.items[2].qty === 500 && r.body.items[2].unit === "g", JSON.stringify(r.body));
  r = await call({ kind: "audio", mimeType: "audio/wav", data: "UklGRg==" });
  check("AI down → voice gives a clear error", r.code === 500 && r.body.error);
  check("voice note too long → 400", (await call({ kind: "audio", mimeType: "audio/wav", data: "A".repeat(2 * 1024 * 1024 + 10) })).code === 400);
  check("wrong file type → 400", (await call({ kind: "audio", mimeType: "video/mp4", data: "AAAA" })).code === 400);
  check("empty or huge text → 400", (await call({ kind: "text", text: " " })).code === 400 && (await call({ kind: "text", text: "x".repeat(401) })).code === 400);
  geminiReply = { heard: "x", query: "x", items: [{ name: "x" }] };
  let last;
  for (let i = 0; i < 10; i++) last = await call({ kind: "audio", mimeType: "audio/wav", data: "UklGRg==" }, "9.9.9.9");
  check("one person can't flood the AI (limit per minute)", last.code === 429, last.code);
  r = await call({ kind: "text", text: "sini 1, pan 2" }, "9.9.9.9");
  check("…typed lists still work then (no AI)", r.code === 200 && r.body.ai === null && r.body.items.length === 2);

  console.log("Planner: best shop and cheapest mix");
  const { planList, packsFor } = await import(path.join(__dirname, "../public/js/shoplist.js"));
  const shops = [
    { id: "near", name: "Near Kade", lat: 6.90, lng: 79.97, open: true },
    { id: "big", name: "Big Kade", lat: 6.95, lng: 79.99, open: true },
    { id: "cheap", name: "Cheap Kade", lat: 6.99, lng: 80.05, open: true },
    { id: "shut", name: "Shut Kade", lat: 6.90, lng: 79.97, open: false }
  ];
  const itemsByShop = {
    near: [{ id: "s", name: "Sugar", nameSi: "සීනි", unit: "1 kg", price: 280, inStock: true }, { id: "b", name: "Bread", price: 170, inStock: true }],
    big: [{ id: "s", name: "Sugar", unit: "500 g", price: 135, inStock: true }, { id: "b", name: "Bread", price: 180, inStock: true },
      { id: "d", name: "Red Dhal", unit: "1 kg", price: 330, inStock: true }, { id: "m", name: "Milk Powder", price: 1100, inStock: false }],
    cheap: [{ id: "s", name: "Sugar", unit: "1 kg", price: 250, inStock: true }, { id: "b", name: "Bread", price: 160, qty: 0, inStock: true }],
    shut: [{ id: "s", name: "Sugar", unit: "1 kg", price: 100, inStock: true }, { id: "b", name: "Bread", price: 100, inStock: true }, { id: "d", name: "Dhal", price: 100, inStock: true }]
  };
  const wants = [{ name: "sugar", local: "sini", qty: 2, unit: "kg" }, { name: "bread", local: "pan", qty: 1, unit: "pcs" },
    { name: "dhal", local: "parippu", qty: 1, unit: "kg" }, { name: "milk powder", local: "kiri piti", qty: null, unit: null }];
  const here = { lat: 6.90, lng: 79.97 };
  const plan = planList(wants, shops, itemsByShop, here);
  check("open shop with the most items is best (Big: 3 of 4)", plan.best[0].shop.id === "big" && plan.best[0].found.length === 3, plan.best.map(p => p.shop.id + ":" + p.found.length).join());
  check("closed shop ranks after open ones with the same count", plan.best[0].shop.id !== "shut");
  check("2 kg of sugar in 500 g packs → 4 packs", plan.best[0].found.find(l => l.item.id === "s").qty === 4);
  check("out-of-stock milk powder listed as missing", plan.best[0].missing.some(w => w.name === "milk powder"));
  check("total adds up", plan.best[0].total === 4 * 135 + 180 + 330, plan.best[0].total);
  const sugarMix = plan.split.lines.find(l => l.want.name === "sugar");
  check("cheapest mix skips closed shops", !plan.split.lines.some(l => l.shop.id === "shut"));
  check("cheapest sugar for 2 kg: Big (4×135=540) vs Cheap (2×250=500) → Cheap", sugarMix.shop.id === "cheap" && sugarMix.total === 500, sugarMix.shop.id + " " + sugarMix.total);
  check("bread with 0 left isn't picked (Cheap has none)", plan.split.lines.find(l => l.want.name === "bread").shop.id !== "cheap");
  check("mix is shown only when it saves money or gets more", plan.split.worthIt === (plan.split.total <= plan.best[0].total - Math.max(50, plan.best[0].total * 0.05) || plan.split.lines.length > plan.best[0].found.length));
  const tiny = planList(wants.slice(0, 3), shops, { ...itemsByShop, cheap: [] }, here);
  check("saving only a few rupees → no second-shop suggestion", tiny.split.worthIt === false || tiny.split.total <= tiny.best[0].total - 50, tiny.split.total + " vs " + tiny.best[0].total);
  check("Sinhala word finds the item too", planList([{ name: "xyz", local: "සීනි", qty: 1, unit: "kg" }], shops, itemsByShop, here).best.some(p => p.shop.id === "near"));
  check("nothing found → empty plan", planList([{ name: "laptop" }], shops, itemsByShop, here).best.length === 0);
  check("packs: 1 kg of a '1 kg' pack → 1, 3 loaves → 3, 500 g of a '1 kg' pack → 1",
    packsFor({ qty: 1, unit: "kg" }, { unit: "1 kg" }) === 1 && packsFor({ qty: 3, unit: "pcs" }, { unit: "" }) === 3 && packsFor({ qty: 500, unit: "g" }, { unit: "1 kg" }) === 1);

  console.log("Talk back text rules");
  const tb = await import(path.join(__dirname, "../public/js/talkback.js"));
  check("Sinhala, Tamil and English replies spotted", tb.langOf("අද විකුණුම්") === "si" && tb.langOf("இன்று") === "ta" && tb.langOf("Today") === "en");
  check("prices read as rupees", tb.speakable("අද Rs. 1,250ක්") === "අද රුපියල් 1250ක්" && tb.speakable("Sales Rs. 1,135") === "Sales rupees 1135");
  check("emojis and bullets aren't read out", tb.speakable("✅ Saved • 🙏") === "Saved");
  check("talk back is off until the owner turns it on", tb.talkbackOn() === false);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
