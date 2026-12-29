// Tests for customer orders (functions/orders.js + placeOrder/getOrder in functions/index.js)
// Fake Firebase, no internet:  node tests/orders.test.js
const Module = require("module");
const path = require("path");

let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`  ${ok ? "✓" : "✗"} ${name}${ok ? "" : "  → " + extra}`); };

// ---------- fake Firebase ----------
const db = {};
let nextId = 0;
const fakeAdmin = {
  initializeApp() {},
  auth: () => ({ verifyIdToken: async () => { throw new Error("bad"); } }),
  firestore: Object.assign(() => ({
    doc: p => ({ get: async () => ({ exists: !!db[p], data: () => db[p] }), set: async v => { db[p] = v; } }),
    collection: p => ({
      get: async () => ({ docs: Object.keys(db).filter(k => k.startsWith(p + "/") && k.split("/").length === p.split("/").length + 1).map(k => ({ id: k.split("/").pop(), data: () => db[k] })) }),
      add: async v => { const id = "Ord" + String(++nextId).padStart(17, "x"); db[`${p}/${id}`] = v; return { id }; },
      doc: () => { const id = "Ord" + String(++nextId).padStart(17, "x"); return { id, set: async v => { db[`${p}/${id}`] = v; } }; }
    })
  }), { FieldValue: { serverTimestamp: () => ({ toDate: () => new Date("2026-12-23T10:00:00Z") }) } })
};
const fakes = {
  "firebase-admin": fakeAdmin,
  "firebase-functions/v2/https": { onRequest: (opts, fn) => fn },
  "firebase-functions/v2/firestore": { onDocumentCreated: (opts, fn) => fn, onDocumentUpdated: (opts, fn) => fn, onDocumentWritten: (opts, fn) => fn },
  "firebase-functions/params": { defineSecret: n => ({ value: () => n === "ROAR_API_KEY" ? "none" : "K" }), defineString: (n, o) => ({ value: () => o.default }) },
  "firebase-functions/logger": { error() {}, warn() {} }
};
const realLoad = Module._load;
Module._load = (r, p, m) => fakes[r] || realLoad(r, p, m);

const { checkOrder, receipt, cleanPhone, orderCode } = require(path.join(__dirname, "../functions/orders.js"));
const { placeOrder, getOrder } = require(path.join(__dirname, "../functions/index.js"));

const call = (fn, body, ip = "1.1.1.1") => new Promise(resolve => {
  const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); } };
  fn({ method: "POST", body, ip, get: () => "" }, res);
});

const items = [
  { itemId: "potatoes", name: "Potatoes", nameSi: "අල", unit: "1 kg", price: 320, qty: 50, inStock: true },
  { itemId: "bread", name: "Bread", nameSi: "පාන්", unit: "1 loaf", price: 170, qty: null, inStock: true },
  { itemId: "dhal", name: "Red dhal", price: 380, inStock: false },
  { itemId: "eggs", name: "Eggs", price: null, inStock: true },
  { itemId: "sugar", name: "Sugar", price: 265, qty: 2, inStock: true }
];
const shop = { name: "Namal ge Kade", phone: "0771234567", delivery: true };
const good = { name: " Kasun ", phone: "077 123 4567", how: "pickup", payment: "cod", lines: [{ itemId: "potatoes", qty: 2 }, { itemId: "bread", qty: 1 }] };

(async () => {
  console.log("Order checks (server sets the price)");
  let r = checkOrder(good, shop, items);
  check("good order accepted", !!r.order, JSON.stringify(r));
  check("total worked out on the server: 2×320 + 170 = 810", r.order?.total === 810, r.order?.total);
  check("name tidied", r.order?.customer.name === "Kasun");
  check("phone tidied", r.order?.customer.phone === "0771234567");
  check("starts as new, stock not taken yet", r.order?.status === "new" && r.order?.stockTaken === false);
  check("4-letter code", /^[A-Z2-9]{4}$/.test(r.order?.code || ""));
  r = checkOrder({ ...good, lines: [{ itemId: "potatoes", qty: 2, price: 1 }], total: 2 }, shop, items);
  check("price sent by the browser is ignored", r.order?.total === 640, JSON.stringify(r));
  r = checkOrder({ ...good, lines: [{ itemId: "potatoes", qty: 1 }, { itemId: "potatoes", qty: 2 }] }, shop, items);
  check("same item twice → added together", r.order?.lines.length === 1 && r.order.lines[0].qty === 3);
  check("out of stock refused", /out of stock/.test(checkOrder({ ...good, lines: [{ itemId: "dhal", qty: 1 }] }, shop, items).error));
  check("item with no price refused", /no price/.test(checkOrder({ ...good, lines: [{ itemId: "eggs", qty: 1 }] }, shop, items).error));
  check("more than the shop has refused", /Only 2/.test(checkOrder({ ...good, lines: [{ itemId: "sugar", qty: 3 }] }, shop, items).error));
  check("unknown item refused", !!checkOrder({ ...good, lines: [{ itemId: "gold", qty: 1 }] }, shop, items).error);
  check("qty 0 refused", !!checkOrder({ ...good, lines: [{ itemId: "bread", qty: 0 }] }, shop, items).error);
  check("qty 2.5 refused", !!checkOrder({ ...good, lines: [{ itemId: "bread", qty: 2.5 }] }, shop, items).error);
  check("qty 500 refused", !!checkOrder({ ...good, lines: [{ itemId: "bread", qty: 500 }] }, shop, items).error);
  check("empty cart refused", /empty/.test(checkOrder({ ...good, lines: [] }, shop, items).error));
  check("no name refused", /name/.test(checkOrder({ ...good, name: "  " }, shop, items).error));
  check("bad phone refused", /phone/.test(checkOrder({ ...good, phone: "12345" }, shop, items).error));
  check("delivery needs an address", /address/.test(checkOrder({ ...good, how: "delivery" }, shop, items).error));
  check("delivery with address ok", !!checkOrder({ ...good, how: "delivery", address: "12, Temple Rd, Malabe" }, shop, items).order);
  check("delivery refused if the shop doesn't deliver", /doesn't deliver/.test(checkOrder({ ...good, how: "delivery", address: "12, Temple Rd" }, { ...shop, delivery: false }, items).error));
  check("closed shop refused", /closed/.test(checkOrder(good, { ...shop, open: false }, items).error));
  check("online payment needs an email", /email/.test(checkOrder({ ...good, payment: "payhere" }, shop, items).error));
  check("online payment waits for PayHere", checkOrder({ ...good, payment: "payhere", email: "k@x.lk" }, shop, items).order?.status === "awaiting_payment");
  check("bad email refused", /email/.test(checkOrder({ ...good, email: "kasun@" }, shop, items).error));
  check("hidden shop refused", /not available/.test(checkOrder(good, { ...shop, hidden: true }, items).error));
  check("phone +94 → 0", cleanPhone("+94 77 123 4567") === "0771234567");
  check("code has no 0, O, 1, I", !/[0O1I]/.test(Array.from({ length: 200 }, () => orderCode()).join("")));

  const rc = receipt("abc", { ...checkOrder(good, shop, items).order, customer: { name: "Kasun", phone: "0771234567", note: "x" } }, { ...shop, ownerUid: "secret" });
  check("receipt hides the customer's phone and note", !JSON.stringify(rc).includes("0771234567x") && rc.customer.phone === undefined && rc.customer.note === undefined);
  check("receipt shows the shop's phone", rc.shop.phone === "0771234567");

  console.log("placeOrder / getOrder endpoints");
  db["shops/s1"] = shop;
  for (const i of items) db[`shops/s1/items/${i.itemId}`] = i;
  r = await call(placeOrder, { shopId: "s1", ...good });
  check("order saved", r.code === 200 && !!r.body.orderId && r.body.total === 810, JSON.stringify(r.body));
  const saved = db[`shops/s1/orders/${r.body.orderId}`];
  check("saved with items, status new, time", saved?.status === "new" && saved.lines.length === 2 && !!saved.createdAt);
  const rec = await call(getOrder, { shopId: "s1", orderId: r.body.orderId });
  check("receipt loads", rec.code === 200 && rec.body.code === r.body.code && rec.body.total === 810 && rec.body.shop.name === "Namal ge Kade", JSON.stringify(rec.body));
  check("wrong receipt id → 404", (await call(getOrder, { shopId: "s1", orderId: "Ordnotarealorderid1" })).code === 404);
  check("bad receipt id → 400", (await call(getOrder, { shopId: "s1", orderId: "../x" })).code === 400);
  check("unknown shop → 404", (await call(placeOrder, { shopId: "nope", ...good })).code === 404);
  check("bad shop id → 400", (await call(placeOrder, { shopId: "../x", ...good })).code === 400);
  check("bad order → 400 with message", (await call(placeOrder, { shopId: "s1", ...good, phone: "1" })).code === 400);
  let limited = false;
  for (let i = 0; i < 8; i++) if ((await call(placeOrder, { shopId: "s1", ...good }, "9.9.9.9")).code === 429) limited = true;
  check("too many orders from one address → limited", limited);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
