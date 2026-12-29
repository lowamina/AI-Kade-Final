// Tests for owner phone alerts + "kade wahanawa" (open/close)
const Module = require("module");
const path = require("path");
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`  ${ok ? "✓" : "✗"} ${name}${ok ? "" : "  → " + extra}`); };

// fake Firebase
const db = {};
const deleted = [];
let sentMessages = [];
const fakeAdmin = {
  initializeApp() {},
  auth: () => ({}),
  messaging: () => ({
    sendEachForMulticast: async m => {
      sentMessages.push(m);
      return { successCount: m.tokens.filter(t => t !== "dead").length,
        responses: m.tokens.map(t => t === "dead" ? { success: false, error: { code: "messaging/registration-token-not-registered" } } : { success: true }) };
    }
  }),
  firestore: Object.assign(() => ({
    doc: p => ({ get: async () => ({ exists: !!db[p], data: () => db[p] }) }),
    collection: p => ({
      get: async () => ({ docs: Object.keys(db).filter(k => k.startsWith(p + "/") && k.split("/").length === p.split("/").length + 1)
        .map(k => ({ id: k.split("/").pop(), data: () => db[k], ref: { delete: async () => { deleted.push(k); delete db[k]; } } })) })
    })
  }), { FieldValue: { serverTimestamp: () => null } })
};
const fakes = {
  "firebase-admin": fakeAdmin,
  "firebase-functions/v2/https": { onRequest: (o, fn) => fn },
  "firebase-functions/v2/firestore": { onDocumentCreated: (o, fn) => fn, onDocumentUpdated: (o, fn) => fn, onDocumentWritten: (o, fn) => fn },
  "firebase-functions/params": { defineSecret: n => ({ value: () => n === "ROAR_API_KEY" ? "none" : "K" }), defineString: (n, o) => ({ value: () => o.default }) },
  "firebase-functions/logger": { error() {}, warn() {} }
};
const realLoad = Module._load;
Module._load = (r, p, m) => fakes[r] || realLoad(r, p, m);

const { orderAlert } = require(path.join(__dirname, "../functions/notify.js"));
const { quickOpenClose } = require(path.join(__dirname, "../functions/quick.js"));
const { onNewOrder } = require(path.join(__dirname, "../functions/index.js"));

(async () => {
  console.log("Open / close the shop");
  const yes = (t, open) => { const r = quickOpenClose(t); check(`"${t}" → ${open ? "open" : "close"}`, r && r.actions[0].type === "set_open" && r.actions[0].open === open, JSON.stringify(r)); };
  yes("kade wahanawa", false);
  yes("Kade wahanawa.", false);
  yes("කඩේ වහනවා", false);
  yes("கடை மூடு", false);
  yes("closing the shop", false);
  yes("kade arinawa", true);
  yes("කඩේ ඇරියා", true);
  yes("கடை திறந்தது", true);
  yes("we are open", true);
  check("stock message is not open/close", quickOpenClose("sini iwarai") === null);
  check("with a number → not open/close", quickOpenClose("kade arinawa 8ta") === null);
  check("both words → not clear", quickOpenClose("kade arinawa kade wahanawa") === null);

  console.log("Alert text");
  const order = { code: "A7K2", total: 810, how: "delivery", customer: { name: "Kasun" },
    lines: [{ qty: 2, name: "Potatoes" }, { qty: 1, name: "Bread" }, { qty: 3, name: "Eggs" }], status: "new" };
  const a = orderAlert("s1", "o1", order);
  check("title has code and total", a.title === "New order #A7K2 · Rs. 810", a.title);
  check("body has name, delivery, cash", a.body.startsWith("Kasun · Delivery · Cash on delivery"), a.body);
  check("body lists items, +1 more", a.body.includes("2 × Potatoes, 1 × Bread +1 more"), a.body);
  check("tap opens the Orders tab", a.link === "/owner.html#orders");
  check("paid online label", orderAlert("s1", "o1", { ...order, paid: true }).body.includes("Paid online"));

  console.log("onNewOrder trigger");
  db["shops/s1/devices/phone1"] = { token: "tok-1" };
  db["shops/s1/devices/phone2"] = { token: "dead" };
  await onNewOrder({ data: { data: () => order }, params: { shopId: "s1", orderId: "o1" } });
  check("sent to both saved phones", sentMessages.length === 1 && sentMessages[0].tokens.length === 2, JSON.stringify(sentMessages));
  check("notification title set", sentMessages[0]?.webpush.notification.title === "New order #A7K2 · Rs. 810");
  check("dead phone forgotten", deleted.includes("shops/s1/devices/phone2") && !!db["shops/s1/devices/phone1"]);
  sentMessages = [];
  await onNewOrder({ data: { data: () => ({ ...order, status: "awaiting_payment" }) }, params: { shopId: "s1", orderId: "o2" } });
  check("unpaid online order → no alert yet", sentMessages.length === 0);
  await onNewOrder({ data: { data: () => order }, params: { shopId: "nobody", orderId: "o3" } });
  check("shop with no phones → nothing sent", sentMessages.length === 0);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
