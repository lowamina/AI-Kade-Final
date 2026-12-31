// Tests for units: "sini kilo 50k awa" keeps the "kg" (functions/index.js + public/js/units.js)
// Fake Firebase and fake Gemini, no internet:  node tests/units.test.js
const Module = require("module");
const path = require("path");

let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`  ${ok ? "✓" : "✗"} ${name}${ok ? "" : "  → " + extra}`); };

const db = {};
const docRef = p => ({ get: async () => ({ exists: !!db[p], data: () => db[p] }), set: async v => { db[p] = v; } });
const fakes = {
  "firebase-admin": {
    initializeApp() {}, auth: () => ({ verifyIdToken: async t => { if (t === "owner") return { uid: "s1" }; throw new Error("bad"); } }), messaging: () => ({}),
    firestore: Object.assign(() => ({
      doc: docRef,
      collection: p => ({ get: async () => ({ docs: Object.keys(db).filter(k => k.startsWith(p + "/") && k.split("/").length === p.split("/").length + 1).map(k => ({ id: k.split("/").pop(), data: () => db[k] })) }) })
    }), { FieldValue: { serverTimestamp: () => null } })
  },
  "firebase-functions/v2/https": { onRequest: (o, fn) => fn },
  "firebase-functions/v2/firestore": { onDocumentCreated: (o, fn) => fn, onDocumentUpdated: (o, fn) => fn },
  "firebase-functions/params": { defineSecret: n => ({ value: () => n === "ROAR_API_KEY" ? "none" : "K" }), defineString: (n, o) => ({ value: () => o.default }) },
  "firebase-functions/logger": { error() {}, warn() {} }
};
const realLoad = Module._load;
Module._load = (r, p, m) => fakes[r] || realLoad(r, p, m);

let ai = null, calls = 0, lastPrompt = "";
global.fetch = async (url, opts) => {
  calls++;
  lastPrompt = JSON.parse(opts.body).systemInstruction.parts[0].text;
  return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(ai) }] } }] }) };
};
const fn = require(path.join(__dirname, "../functions/index.js"));
const call = body => new Promise(resolve => {
  const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); } };
  fn.agent({ method: "POST", body, ip: "1.1.1.1", get: h => h === "Authorization" ? "Bearer owner" : "" }, res);
});

db["shops/s1"] = { name: "Namal ge Kade" };
db["shops/s1/items/sugar"] = { name: "Sugar", nameSi: "සීනි", unit: "", price: 500, qty: null, inStock: true };
db["shops/s1/items/bread"] = { name: "Bread", nameSi: "පාන්", unit: "pcs", price: 170, qty: 20, inStock: true };

(async () => {
  const web = await import(path.join(__dirname, "../public/js/units.js"));

  console.log("Unit words");
  const cases = [["Kilo", "kg"], ["kg", "kg"], ["500g", "500 g"], ["1 kilo", "1 kg"], ["කිලෝ", "kg"], ["கிலோ", "kg"], ["pakat", "packet"],
    ["botal", "bottle"], ["Litre", "l"], ["400 grams", "400 g"], ["each", "pcs"], ["", ""], ["sack", "sack"]];
  check("owner's words → short units", cases.every(([a, b]) => web.cleanUnit(a) === b), cases.map(([a]) => `${a}→${web.cleanUnit(a)}`).join(" "));
  check("backend uses the same rules", cases.every(([a]) => fn.cleanUnit(a) === web.cleanUnit(a)), cases.map(([a]) => `${a}:${fn.cleanUnit(a)}/${web.cleanUnit(a)}`).join(" "));
  check("quantities read with their unit", web.qtyText(50, "kg") === "50 kg" && web.qtyText(20, "500 g") === "20 × 500 g" && web.qtyText(12, "packet") === "12 packets" && web.qtyText(1, "bottle") === "1 bottle" && web.qtyText(7, "") === "7");
  check("price per unit", web.perUnit("kilo") === "/ kg" && web.perUnit("") === "");
  check("a priced item without a unit is flagged", web.needsUnit({ price: 500, unit: "" }) && !web.needsUnit({ price: 500, unit: "kg" }) && !web.needsUnit({ price: null }));

  console.log("Voice / typed updates keep the unit");
  ai = { heard: "sini kilo 50k awa", reply: "සීනි කිලෝ 50ක් එකතු කරන්නද?", needsClarification: false,
    actions: [{ type: "add_qty", itemId: "sugar", qty: 50, unit: "Kilo" }] };
  calls = 0;
  let r = await call({ kind: "text", text: "sini kilo 50k awa" });
  check("typed text with a unit word goes to the AI (the instant parser can't read units)", calls === 1 && r.body.source === "ai", JSON.stringify(r.body));
  check("add_qty keeps the unit, cleaned to kg", r.body.actions[0].unit === "kg", JSON.stringify(r.body.actions));
  check("the AI was told about units", lastPrompt.includes("UNITS (important") && lastPrompt.includes('"sini kilo 50k" = qty 50, unit "kg"'));
  ai = { heard: "x", reply: "ok", needsClarification: false, actions: [{ type: "set_price", itemId: "sugar", price: 265, unit: "kg" }] };
  r = await call({ kind: "text", text: "sini kilo ekak 265" });
  check("set_price keeps the unit", r.body.actions[0].price === 265 && r.body.actions[0].unit === "kg");
  ai = { heard: "x", reply: "ok", needsClarification: false, actions: [{ type: "add_item", name: "Dhal", nameSi: "පරිප්පු", qty: 25, unit: "kilo", price: 300 }] };
  r = await call({ kind: "audio", mimeType: "audio/ogg", data: "AAAA" });
  check("new item from a voice note gets qty AND unit", r.body.actions[0].type === "add_item" && r.body.actions[0].qty === 25 && r.body.actions[0].unit === "kg", JSON.stringify(r.body.actions));
  ai = { heard: "x", reply: "ok", needsClarification: false, actions: [{ type: "add_qty", itemId: "bread", qty: 5, unit: null }] };
  r = await call({ kind: "audio", mimeType: "audio/ogg", data: "AAAA" });
  check("no unit said → nothing added (bread keeps pcs)", !("unit" in r.body.actions[0]), JSON.stringify(r.body.actions));
  calls = 0;
  r = await call({ kind: "text", text: "pan 5k wikununa" });
  check("typed text without units still uses the instant parser", r.body.source === "quick" && calls === 0, JSON.stringify(r.body));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
