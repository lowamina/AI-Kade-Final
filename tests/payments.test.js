// Tests for PayHere payment, order emails and deleting a shop
// Fake Firebase + fake PayHere + fake Gmail, no internet:  node tests/payments.test.js
const Module = require("module");
const path = require("path");
const crypto = require("crypto");

let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`  ${ok ? "✓" : "✗"} ${name}${ok ? "" : "  → " + extra}`); };
const md5 = s => crypto.createHash("md5").update(s).digest("hex").toUpperCase();

// ---------- fake Firebase ----------
const db = {};
let nextId = 0;
const sentMail = [], pushes = [];
const docRef = p => ({
  path: p,
  get: async () => ({ exists: !!db[p], data: () => db[p], ref: docRef(p) }),
  set: async v => { db[p] = { ...v }; },
  update: async v => { db[p] = { ...db[p], ...v }; },
  delete: async () => { delete db[p]; }
});
const colDocs = p => Object.keys(db).filter(k => k.startsWith(p + "/") && k.split("/").length === p.split("/").length + 1)
  .map(k => ({ id: k.split("/").pop(), data: () => db[k], ref: docRef(k) }));
const fakeAdmin = {
  initializeApp() {},
  auth: () => ({ verifyIdToken: async t => { if (t === "owner-token") return { uid: "s1" }; throw new Error("bad"); } }),
  messaging: () => ({ sendEachForMulticast: async m => { pushes.push(m); return { successCount: m.tokens.length, responses: m.tokens.map(() => ({ success: true })) }; } }),
  firestore: Object.assign(() => ({
    doc: docRef,
    collection: p => ({
      get: async () => ({ docs: colDocs(p) }),
      doc: () => { const id = "PayOrd" + String(++nextId).padStart(14, "0"); return { id, ...docRef(`${p}/${id}`) }; },
      where: (f, op, v) => ({ get: async () => ({ docs: colDocs(p).filter(d => d.data()[f] === v) }) })
    }),
    recursiveDelete: async ref => { for (const k of Object.keys(db)) if (k === ref.path || k.startsWith(ref.path + "/")) delete db[k]; }
  }), { FieldValue: { serverTimestamp: () => ({ toDate: () => new Date("2026-12-23T10:00:00Z") }) } })
};
const SECRET = "test-secret-123";
const params = { PAYHERE_MERCHANT_ID: "1239776", PAYHERE_SANDBOX: "true", SITE_URL: "https://ai-kade.web.app", GMAIL_USER: "aikade.orders@gmail.com" };
const fakes = {
  "firebase-admin": fakeAdmin,
  "firebase-functions/v2/https": { onRequest: (o, fn) => fn },
  "firebase-functions/v2/firestore": { onDocumentCreated: (o, fn) => fn, onDocumentUpdated: (o, fn) => fn, onDocumentWritten: (o, fn) => fn },
  "firebase-functions/params": {
    defineSecret: n => ({ value: () => n === "PAYHERE_MERCHANT_SECRET" ? SECRET : n === "GMAIL_APP_PASSWORD" ? "abcd efgh ijkl mnop" : n === "ROAR_API_KEY" ? "none" : "K" }),
    defineString: (n, o) => ({ value: () => params[n] ?? o.default })
  },
  "firebase-functions/logger": { error() {}, warn() {} },
  nodemailer: { createTransport: opts => ({ sendMail: async m => { sentMail.push({ ...m, auth: opts.auth }); } }) }
};
const realLoad = Module._load;
Module._load = (r, p, m) => fakes[r] || realLoad(r, p, m);

const { checkoutHash, checkNotify, amount2 } = require(path.join(__dirname, "../functions/payhere.js"));
const mail = require(path.join(__dirname, "../functions/mail.js"));
const fn = require(path.join(__dirname, "../functions/index.js"));

const call = (f, body, { ip = "2.2.2.2", auth = "" } = {}) => new Promise(resolve => {
  const res = {
    code: 200, status(c) { this.code = c; return this; },
    json(b) { resolve({ code: this.code, body: b }); }, send(b) { resolve({ code: this.code, body: b }); }
  };
  f({ method: "POST", body, ip, get: h => h === "Authorization" && auth ? `Bearer ${auth}` : "" }, res);
});

// What PayHere would send back
const notify = (orderId, amount, status = 2, secret = SECRET, extra = {}) => {
  const b = { merchant_id: "1239776", order_id: orderId, payment_id: "320025071278", payhere_amount: amount2(amount), payhere_currency: "LKR", status_code: String(status), method: "VISA", ...extra };
  b.md5sig = md5(`${b.merchant_id}${b.order_id}${b.payhere_amount}${b.payhere_currency}${b.status_code}${md5(secret)}`);
  return b;
};

(async () => {
  console.log("PayHere hash");
  const h = checkoutHash("1239776", "Order1", 810, "LKR", SECRET);
  check("hash = MD5(merchant + order + amount(2dp) + LKR + MD5(secret)), upper case",
    h === md5(`1239776Order1810.00LKR${md5(SECRET)}`), h);
  check("amount always 2 decimals", amount2(810) === "810.00" && amount2(99.5) === "99.50");

  console.log("Online order (PayHere)");
  db["shops/s1"] = { name: "Namal ge Kade", area: "Malabe", phone: "0771234567", orderEmail: "namal@gmail.com", ownerUid: "s1" };
  db["shops/s1/items/potatoes"] = { name: "Potatoes", unit: "1 kg", price: 320, qty: 50, inStock: true };
  db["shops/s1/items/bread"] = { name: "Bread", price: 170, inStock: true };
  db["shops/s1/devices/p1"] = { token: "tok-1" };
  const body = { shopId: "s1", name: "Kasun Perera", phone: "0771234567", email: "kasun@example.com", how: "pickup", payment: "payhere",
    lines: [{ itemId: "potatoes", qty: 2 }, { itemId: "bread", qty: 1 }] };
  const r = await call(fn.placeOrder, body);
  check("order saved", r.code === 200 && !!r.body.orderId, JSON.stringify(r.body));
  const id = r.body.orderId;
  const saved = db[`shops/s1/orders/${id}`];
  check("waits for payment, not paid", saved?.status === "awaiting_payment" && saved.paid === false);
  check("shop remembered for PayHere's reply", db[`payments/${id}`]?.shopId === "s1");
  const f = r.body.payhere?.fields || {};
  check("sandbox checkout page", r.body.payhere?.url === "https://sandbox.payhere.lk/pay/checkout");
  check("merchant, amount, currency", f.merchant_id === "1239776" && f.amount === "810.00" && f.currency === "LKR");
  check("hash made on the server", f.hash === checkoutHash("1239776", id, 810, "LKR", SECRET));
  check("merchant secret NOT sent to the browser", !JSON.stringify(r.body).includes(SECRET));
  check("name split for PayHere", f.first_name === "Kasun" && f.last_name === "Perera");
  check("return + cancel go to the receipt", f.return_url.includes(`order.html?shop=s1&order=${id}&paid=1`) && f.cancel_url.includes("cancelled=1"));
  check("notify_url is our function", f.notify_url === "https://us-central1-ai-kade.cloudfunctions.net/payhereNotify", f.notify_url);
  check("online order without email refused", (await call(fn.placeOrder, { ...body, email: "" })).code === 400);

  // onNewOrder must not alert an unpaid order
  pushes.length = 0; sentMail.length = 0;
  await fn.onNewOrder({ data: { data: () => saved }, params: { shopId: "s1", orderId: id } });
  check("no alert or email before payment", pushes.length === 0 && sentMail.length === 0);

  console.log("PayHere notify");
  check("wrong signature refused", (await call(fn.payhereNotify, notify(id, 810, 2, "wrong-secret"))).code === 400);
  check("wrong amount refused", (await call(fn.payhereNotify, notify(id, 10))).code === 400);
  check("wrong merchant refused", (await call(fn.payhereNotify, { ...notify(id, 810), merchant_id: "999" })).code === 400);
  check("unknown order refused", (await call(fn.payhereNotify, notify("Unknownorder12345", 810))).code === 404);
  check("still unpaid after bad notifies", db[`shops/s1/orders/${id}`].status === "awaiting_payment");
  let n = await call(fn.payhereNotify, notify(id, 810, -1));
  check("cancelled payment: order stays unpaid, noted", n.code === 200 && db[`shops/s1/orders/${id}`].status === "awaiting_payment" && db[`shops/s1/orders/${id}`].paymentStatus === "cancelled");
  const retry = await call(fn.payOrder, { shopId: "s1", orderId: id });
  check("customer can try paying again", retry.code === 200 && retry.body.payhere.fields.hash === f.hash);
  const before = { ...db[`shops/s1/orders/${id}`] };
  n = await call(fn.payhereNotify, notify(id, 810, 2));
  const paid = db[`shops/s1/orders/${id}`];
  check("success (status 2) → paid, now a new order", n.code === 200 && paid.paid === true && paid.status === "new" && paid.paymentId === "320025071278");
  check("paying again not allowed after paid", (await call(fn.payOrder, { shopId: "s1", orderId: id })).code === 400);
  await call(fn.payhereNotify, notify(id, 810, -2));
  check("late 'failed' notice doesn't undo a paid order", db[`shops/s1/orders/${id}`].paid === true && db[`shops/s1/orders/${id}`].status === "new");
  const rc = await call(fn.getOrder, { shopId: "s1", orderId: id });
  check("receipt shows paid", rc.body.paid === true && rc.body.status === "new");

  console.log("Alert + emails when payment succeeds");
  pushes.length = 0; sentMail.length = 0; mail.resetTransport();
  await fn.onOrderUpdated({ data: { before: { data: () => before }, after: { data: () => paid } }, params: { shopId: "s1", orderId: id } });
  check("owner phone alert sent", pushes.length === 1 && pushes[0].webpush.notification.title.includes("#" + paid.code));
  const toOwner = sentMail.find(m => m.to === "namal@gmail.com");
  const toCustomer = sentMail.find(m => m.to === "kasun@example.com");
  check("owner email", !!toOwner && toOwner.subject.includes("New order #") && toOwner.subject.includes("Paid online"), JSON.stringify(sentMail.map(m => m.subject)));
  check("customer receipt email", !!toCustomer && /Your order #/.test(toCustomer.subject) && toCustomer.html.includes("Payment received"));
  check("from shows AI kade + the app Gmail", toOwner?.from.name === "AI kade" && toOwner.from.address === "aikade.orders@gmail.com");
  check("customer can reply to the shop", toCustomer?.replyTo === "namal@gmail.com");
  check("app password used without spaces", toOwner?.auth.pass === "abcdefghijklmnop");
  check("email has items, total, receipt link", toCustomer?.text.includes("2 × Potatoes (1 kg)") && toCustomer.text.includes("Rs. 810") && toCustomer.text.includes(`order.html?shop=s1&order=${id}`));
  check("HTML is escaped", !mail.ownerNewOrder({ ...paid, customer: { name: "<b>x</b>" } }, db["shops/s1"], { owner: "x" }).html.includes("<b>x</b>"));

  console.log("Status emails to the customer");
  for (const [status, words] of [["accepted", "accepted"], ["ready", "ready to collect"], ["cancelled", "cancelled"]]) {
    sentMail.length = 0;
    await fn.onOrderUpdated({ data: { before: { data: () => paid }, after: { data: () => ({ ...paid, status }) } }, params: { shopId: "s1", orderId: id } });
    check(`${status} → email "${words}"`, sentMail.length === 1 && sentMail[0].to === "kasun@example.com" && sentMail[0].subject.toLowerCase().includes(words), JSON.stringify(sentMail.map(m => m.subject)));
  }
  sentMail.length = 0;
  await fn.onOrderUpdated({ data: { before: { data: () => paid }, after: { data: () => ({ ...paid, status: "ready", how: "delivery", address: "x" }) } }, params: { shopId: "s1", orderId: id } });
  check("delivery ready → 'on the way'", sentMail[0]?.subject.includes("on the way"));
  sentMail.length = 0;
  await fn.onOrderUpdated({ data: { before: { data: () => paid }, after: { data: () => ({ ...paid, status: "done" }) } }, params: { shopId: "s1", orderId: id } });
  check("done → no email", sentMail.length === 0);
  sentMail.length = 0;
  await fn.onOrderUpdated({ data: { before: { data: () => paid }, after: { data: () => ({ ...paid, status: "accepted", customer: { name: "No mail" } }) } }, params: { shopId: "s1", orderId: id } });
  check("customer without email → no email", sentMail.length === 0);

  console.log("Cash order still works the same");
  const cod = await call(fn.placeOrder, { ...body, payment: "cod", email: "" }, { ip: "3.3.3.3" });
  check("cash order is new straight away", db[`shops/s1/orders/${cod.body.orderId}`]?.status === "new" && !cod.body.payhere);
  check("no payments link for cash", !db[`payments/${cod.body.orderId}`]);
  sentMail.length = 0; pushes.length = 0;
  await fn.onNewOrder({ data: { data: () => db[`shops/s1/orders/${cod.body.orderId}`] }, params: { shopId: "s1", orderId: cod.body.orderId } });
  check("cash order: alert + owner email (no customer email given)", pushes.length === 1 && sentMail.length === 1 && sentMail[0].to === "namal@gmail.com");
  check("hidden shop can't take orders", (await call(fn.placeOrder, { ...body, shopId: "s2" }, { ip: "4.4.4.4" })).code === 404);

  console.log("Emails switched off until Gmail is ready");
  check("password 'none' → skipped", await mail.sendMail({ user: "a@gmail.com", pass: "none" }, "x@y.lk", { subject: "s" }) === false);
  check("no Gmail address → skipped", await mail.sendMail({ user: "", pass: "abc" }, "x@y.lk", { subject: "s" }) === false);

  console.log("Delete shop");
  db["shops/s1/naya/kamal"] = { name: "Kamal" };
  db["shops/other"] = { name: "Other shop" };
  db["payments/otherpay"] = { shopId: "other" };
  check("not signed in → 401", (await call(fn.deleteShop, { confirm: "Namal ge Kade" })).code === 401);
  check("wrong name typed → refused", (await call(fn.deleteShop, { confirm: "Namal" }, { auth: "owner-token" })).code === 400);
  check("nothing deleted yet", !!db["shops/s1"] && !!db["shops/s1/items/bread"]);
  const del = await call(fn.deleteShop, { confirm: "  namal GE kade " }, { auth: "owner-token" });
  check("right name → deleted", del.code === 200 && del.body.deleted === true);
  check("shop + items + orders + naya + phones gone", !Object.keys(db).some(k => k.startsWith("shops/s1")));
  check("its payment links gone", !Object.keys(db).some(k => k.startsWith("payments/") && db[k].shopId === "s1"));
  check("other shops untouched", !!db["shops/other"] && !!db["payments/otherpay"]);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
