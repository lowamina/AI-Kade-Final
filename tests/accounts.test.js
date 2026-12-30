// Tests for customer accounts (placeOrder with sign-in + myOrders in functions/index.js)
// Fake Firebase, no internet:  node tests/accounts.test.js
const Module = require("module");
const path = require("path");

let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`  ${ok ? "✓" : "✗"} ${name}${ok ? "" : "  → " + extra}`); };

// ---------- fake Firebase ----------
const db = {};
let nextId = 0, clock = 0;
const stamp = () => { const t = ++clock; return { toMillis: () => t, toDate: () => new Date(1798500000000 + t * 1000) }; };
const docRef = p => ({
  get: async () => ({ exists: !!db[p], data: () => db[p] }),
  set: async v => { db[p] = v; },
  update: async v => { if (!db[p]) throw new Error("no doc " + p); db[p] = { ...db[p], ...v }; }
});
const fakes = {
  "firebase-admin": {
    initializeApp() {},
    auth: () => ({ verifyIdToken: async t => { if (t === "tok-kasun") return { uid: "kasun" }; if (t === "tok-nimmi") return { uid: "nimmi" }; throw new Error("bad token"); } }),
    messaging: () => ({}),
    firestore: Object.assign(() => ({
      doc: docRef,
      collection: p => ({
        get: async () => ({ docs: Object.keys(db).filter(k => k.startsWith(p + "/") && k.split("/").length === p.split("/").length + 1).map(k => ({ id: k.split("/").pop(), data: () => db[k] })) }),
        doc: () => { const id = "Ord" + String(++nextId).padStart(17, "x"); return { id, set: async v => { db[`${p}/${id}`] = v; } }; }
      })
    }), { FieldValue: { serverTimestamp: stamp } })
  },
  "firebase-functions/v2/https": { onRequest: (o, fn) => fn },
  "firebase-functions/v2/firestore": { onDocumentCreated: (o, fn) => fn, onDocumentUpdated: (o, fn) => fn },
  "firebase-functions/params": { defineSecret: n => ({ value: () => n === "ROAR_API_KEY" ? "none" : "K" }), defineString: (n, o) => ({ value: () => o.default }) },
  "firebase-functions/logger": { error() {}, warn() {} }
};
const realLoad = Module._load;
Module._load = (r, p, m) => fakes[r] || realLoad(r, p, m);
const { placeOrder, myOrders, getOrder } = require(path.join(__dirname, "../functions/index.js"));

let ipN = 0;
const call = (fn, body, token) => new Promise(resolve => {
  const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); } };
  fn({ method: "POST", body, ip: "10.0.0." + (++ipN), get: h => h === "Authorization" && token ? `Bearer ${token}` : "" }, res);
});

db["shops/s1"] = { name: "Namal ge Kade", delivery: true };
db["shops/s1/items/potatoes"] = { name: "Potatoes", price: 320, qty: 50, inStock: true };
db["shops/s1/items/bread"] = { name: "Bread", price: 170, inStock: true };
db["shops/s2"] = { name: "Siril's" };
db["shops/s2/items/mango"] = { name: "Mango", price: 120, inStock: true };
const good = { name: "Kasun", phone: "0771234567", how: "pickup", payment: "cod", lines: [{ itemId: "potatoes", qty: 2 }, { itemId: "bread", qty: 1 }] };

(async () => {
  console.log("Guest checkout (no account) stays the same");
  let r = await call(placeOrder, { shopId: "s1", ...good });
  check("guest order works", r.code === 200 && r.body.orderId && r.body.saved === false, JSON.stringify(r.body));
  const guestId = r.body.orderId;
  check("guest order has no account", !db[`shops/s1/orders/${guestId}`].customerUid);
  r = await call(placeOrder, { shopId: "s1", ...good }, "tok-broken");
  check("bad sign-in token → still placed as a guest, not refused", r.code === 200 && r.body.saved === false);
  const guest2 = r.body.orderId;

  console.log("Signed-in customer");
  r = await call(placeOrder, { shopId: "s2", ...good, lines: [{ itemId: "mango", qty: 3 }] }, "tok-kasun");
  const mine = r.body.orderId;
  check("order placed and saved to the account", r.code === 200 && r.body.saved === true);
  check("order knows its customer", db[`shops/s2/orders/${mine}`].customerUid === "kasun");
  check("account list has it", db[`customers/kasun/orders/${mine}`]?.shopName === "Siril's" && db[`customers/kasun/orders/${mine}`].total === 360);

  r = await call(myOrders, {}, "tok-kasun");
  check("myOrders lists it with status and lines", r.code === 200 && r.body.orders.length === 1 && r.body.orders[0].status === "new"
    && r.body.orders[0].lines[0].itemId === "mango" && r.body.orders[0].lines[0].qty === 3, JSON.stringify(r.body));
  check("myOrders shows no phone number or other people's data", !JSON.stringify(r.body).includes("0771234567"));

  console.log("Orders made on this phone before signing in");
  r = await call(myOrders, { claim: [{ shopId: "s1", orderId: guestId }] }, "tok-kasun");
  check("guest order added to the account", r.body.claimed === 1 && r.body.orders.length === 2, JSON.stringify(r.body));
  check("newest first", r.body.orders[0].orderId === guestId);
  check("…and marked as theirs", db[`shops/s1/orders/${guestId}`].customerUid === "kasun");
  r = await call(myOrders, { claim: [{ shopId: "s1", orderId: guestId }, { shopId: "s1", orderId: guest2 }] }, "tok-nimmi");
  check("someone else can't take an order that's already in an account", r.body.claimed === 1 && r.body.orders.map(o => o.orderId).join() === guest2, JSON.stringify(r.body));
  check("bad ids in the claim are skipped", (await call(myOrders, { claim: [{ shopId: "../x", orderId: "1" }, null, { shopId: "s1", orderId: "Ordnotarealorderidxx" }] }, "tok-nimmi")).body.claimed === 0);

  console.log("Status follows the shop");
  db[`shops/s2/orders/${mine}`].status = "ready";
  r = await call(myOrders, {}, "tok-kasun");
  check("status updates from the shop's order", r.body.orders.find(o => o.orderId === mine).status === "ready");
  delete db[`shops/s2/orders/${mine}`];
  r = await call(myOrders, {}, "tok-kasun");
  check("order the shop deleted is left out", !r.body.orders.some(o => o.orderId === mine) && r.body.orders.length === 1);

  console.log("Safety");
  check("not signed in → 401", (await call(myOrders, {})).code === 401);
  check("bad token → 401", (await call(myOrders, {}, "tok-broken")).code === 401);
  check("receipt link still works for everyone", (await call(getOrder, { shopId: "s1", orderId: guestId })).code === 200);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
