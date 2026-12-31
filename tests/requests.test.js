// Tests for: customers asking shops to stock an item (functions/index.js "requestItem")
// and those requests in the "Ask your shop" summary (functions/insights.js)
// Fake Firebase and fake Gemini, no internet:  node tests/requests.test.js
const Module = require("module");
const path = require("path");

let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`  ${ok ? "✓" : "✗"} ${name}${ok ? "" : "  → " + extra}`); };

const db = {};
const docRef = p => ({ get: async () => ({ exists: !!db[p], data: () => db[p] }), set: async v => { db[p] = JSON.parse(JSON.stringify(v)); } });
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

let ai = null, calls = [];
global.fetch = async (url, opts) => {
  const body = JSON.parse(opts.body);
  calls.push(body);
  const answer = typeof ai === "function" ? ai(body) : ai;
  if (answer === "down") return { ok: false, status: 503, text: async () => "busy" };
  return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] }) };
};
const fn = require(path.join(__dirname, "../functions/index.js"));
const { shopSummary } = require(path.join(__dirname, "../functions/insights.js"));
const call = (f, body, ip = "1.1.1.1", auth = null) => new Promise(resolve => {
  const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); } };
  f({ method: "POST", body, ip, get: h => h === "Authorization" && auth ? `Bearer ${auth}` : "" }, res);
});

db["shops/s1"] = { name: "Namal ge Kade" };
db["shops/s2"] = { name: "Bena Shop" };
db["shops/gone"] = { name: "Hidden Kade", hidden: true };
const milk = { heard: "kiri piti", query: "milk powder", items: [{ name: "milk powder", local: "kiri piti", qty: null, unit: null }] };

(async () => {
  console.log("Customers ask shops to stock an item");
  ai = milk;
  let r = await call(fn.requestItem, { shopIds: ["s1", "s2"], item: "kiri piti", how: "weekly" }, "10.0.0.1");
  check("sent to both shops", r.code === 200 && r.body.sent === 2 && r.body.shops.join() === "Namal ge Kade,Bena Shop", JSON.stringify(r.body));
  check("AI turned the words into one name", r.body.item === "milk powder (kiri piti)" && !!db["shops/s1/requests/milk-powder"]);
  let doc1 = db["shops/s1/requests/milk-powder"];
  check("counted once, as weekly, with no name or phone stored", doc1.count === 1 && doc1.weekly === 1 && doc1.name === "milk powder" && !JSON.stringify(doc1).includes("10.0.0.1"), JSON.stringify(doc1));
  r = await call(fn.requestItem, { shopIds: ["s1"], item: "kiri piti", how: "weekly" }, "10.0.0.1");
  check("same person, same day → not counted twice (still says sent)", r.code === 200 && db["shops/s1/requests/milk-powder"].count === 1);
  ai = { heard: "කිරි පිටි", query: "milk powder", items: [{ name: "Milk Powder", local: "කිරි පිටි" }] };
  r = await call(fn.requestItem, { shopIds: ["s1"], item: "කිරි පිටි" }, "10.0.0.2");
  doc1 = db["shops/s1/requests/milk-powder"];
  check("another person in Sinhala → same item, count 2", doc1.count === 2 && doc1.once === 1 && doc1.weekly === 1 && doc1.dates.length === 2, JSON.stringify(doc1));
  check("first words kept as the local name", doc1.local === "kiri piti");
  ai = "down";
  r = await call(fn.requestItem, { shopIds: ["s2"], item: "Kottu Mee" }, "10.0.0.3");
  check("AI down → still sent with the typed words", r.code === 200 && !!db["shops/s2/requests/kottu-mee"], JSON.stringify(Object.keys(db)));
  ai = milk;
  r = await call(fn.requestItem, { shopIds: ["gone"], item: "kiri piti" }, "10.0.0.4");
  check("hidden shop → not sent", r.code === 404 && !db["shops/gone/requests/milk-powder"]);
  check("no item / too long → 400", (await call(fn.requestItem, { shopIds: ["s1"], item: "x" }, "10.0.0.5")).code === 400 && (await call(fn.requestItem, { shopIds: ["s1"], item: "x".repeat(61) }, "10.0.0.5")).code === 400);
  check("more than 5 shops, or bad ids → 400", (await call(fn.requestItem, { shopIds: ["a", "b", "c", "d", "e", "f"], item: "sugar" }, "10.0.0.6")).code === 400
    && (await call(fn.requestItem, { shopIds: ["../x"], item: "sugar" }, "10.0.0.6")).code === 400);
  let last;
  ai = { heard: "x", query: "", items: [] };
  for (let i = 0; i < 7; i++) last = await call(fn.requestItem, { shopIds: ["s1"], item: "sugar " + i }, "10.0.0.9");
  check("one person can't flood shops (limit per minute)", last.code === 429, last.code);
  check("only the backend writes requests (database rules)", /match \/requests\/\{reqId\}[\s\S]*?allow create, update: if false;/.test(require("fs").readFileSync(path.join(__dirname, "../firestore.rules"), "utf8")));

  console.log("Requests in 'Ask your shop'");
  const sum = shopSummary([], [], [], Date.now(), Object.entries(db).filter(([k]) => k.startsWith("shops/s1/requests/")).map(([, v]) => v));
  check("summary lists what customers are asking for", sum.customersAskingFor[0].item === "milk powder (kiri piti)" && sum.customersAskingFor[0].requests === 2 && sum.customersAskingFor[0].last7Days === 2 && sum.customersAskingFor[0].weekly === 1, JSON.stringify(sum.customersAskingFor));
  calls = [];
  ai = { heard: "customers mokakda illanne", reply: "Milk powder: 2 people asked.", needsClarification: false, actions: [], question: true };
  db["shops/s1/items/sugar"] = { name: "Sugar", price: 265, inStock: true };
  r = await call(fn.agent, { kind: "text", text: "customers mokakda illanne?" }, "2.2.2.2", "owner");
  check("owner asks → AI got the requests in its summary", r.body.question === true && calls.at(-1).contents[0].parts[0].text.includes("customersAskingFor") && calls.at(-1).contents[0].parts[0].text.includes("milk powder"), JSON.stringify(r.body));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
