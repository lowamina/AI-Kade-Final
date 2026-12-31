// Tests for: Ask your shop (business questions in the owner chat), naya reminders,
// and running-low items (backend functions/insights.js + owner page public/js/lowstock.js)
// Fake Firebase and fake Gemini, no internet:  node tests/insights.test.js
const Module = require("module");
const path = require("path");

let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`  ${ok ? "✓" : "✗"} ${name}${ok ? "" : "  → " + extra}`); };

const DAY = 86400000;
const NOW = Date.now();
const at = daysAgo => ({ toMillis: () => NOW - daysAgo * DAY });

// ---------- fake Firebase ----------
const db = {};
const docRef = p => ({ get: async () => ({ exists: !!db[p], data: () => db[p] }), set: async v => { db[p] = v; } });
const fakes = {
  "firebase-admin": {
    initializeApp() {},
    auth: () => ({ verifyIdToken: async t => { if (t === "owner") return { uid: "s1" }; throw new Error("bad"); } }),
    messaging: () => ({}),
    firestore: Object.assign(() => ({
      doc: docRef,
      collection: p => ({
        get: async () => ({ docs: Object.keys(db).filter(k => k.startsWith(p + "/") && k.split("/").length === p.split("/").length + 1).map(k => ({ id: k.split("/").pop(), data: () => db[k] })) })
      })
    }), { FieldValue: { serverTimestamp: () => null } })
  },
  "firebase-functions/v2/https": { onRequest: (o, fn) => fn },
  "firebase-functions/v2/firestore": { onDocumentCreated: (o, fn) => fn, onDocumentUpdated: (o, fn) => fn },
  "firebase-functions/params": { defineSecret: n => ({ value: () => n === "ROAR_API_KEY" ? "none" : "K" }), defineString: (n, o) => ({ value: () => o.default }) },
  "firebase-functions/logger": { error() {}, warn() {} }
};
const realLoad = Module._load;
Module._load = (r, p, m) => fakes[r] || realLoad(r, p, m);

// ---------- fake Gemini ----------
let geminiReply = null;          // what the fake AI answers next
let geminiCalls = [];
global.fetch = async (url, opts) => {
  const body = JSON.parse(opts.body);
  geminiCalls.push({ system: body.systemInstruction.parts[0].text, text: body.contents[0].parts.map(p => p.text || "").join("\n") });
  const answer = typeof geminiReply === "function" ? geminiReply(geminiCalls.at(-1)) : geminiReply;
  if (answer === "down") return { ok: false, status: 503, text: async () => "busy" };
  return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] }) };
};

const { runningLow, shopSummary, niceAmount } = require(path.join(__dirname, "../functions/insights.js"));
const fn = require(path.join(__dirname, "../functions/index.js"));
const call = (f, body, auth = "owner") => new Promise(resolve => {
  const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); } };
  f({ method: "POST", body, ip: "1.1.1.1", get: h => h === "Authorization" && auth ? `Bearer ${auth}` : "" }, res);
});

// ---------- shop data ----------
db["shops/s1"] = { name: "Namal ge Kade" };
db["shops/s1/items/sugar"] = { name: "Sugar", nameSi: "සීනි", unit: "1 kg", price: 265, qty: 4, inStock: true };
db["shops/s1/items/bread"] = { name: "Bread", price: 170, qty: 40, inStock: true };
db["shops/s1/items/dhal"] = { name: "Dhal", price: 300, qty: 0, inStock: false };
db["shops/s1/items/soap"] = { name: "Soap", price: 120, qty: 2, inStock: true };       // sells too little to warn
const order = (id, days, lines, extra = {}) => {
  db[`shops/s1/orders/${id}`] = { status: "done", createdAt: at(days), lines, total: lines.reduce((s, l) => s + l.price * l.qty, 0), ...extra };
};
order("o1", 0.1, [{ itemId: "sugar", name: "Sugar", price: 265, qty: 3 }, { itemId: "bread", name: "Bread", price: 170, qty: 2 }]);
order("o2", 2, [{ itemId: "sugar", name: "Sugar", price: 265, qty: 4 }]);
order("o3", 5, [{ itemId: "sugar", name: "Sugar", price: 265, qty: 3 }, { itemId: "dhal", name: "Dhal", price: 300, qty: 4 }]);
order("o4", 9, [{ itemId: "bread", name: "Bread", price: 170, qty: 6 }, { itemId: "soap", name: "Soap", price: 120, qty: 1 }]);
order("o5", 1, [{ itemId: "sugar", name: "Sugar", price: 265, qty: 50 }], { status: "cancelled" });   // not a sale
order("o6", 20, [{ itemId: "bread", name: "Bread", price: 170, qty: 10 }]);                            // older than 14 days
db["shops/s1/naya/kamal"] = { name: "Kamal aiya", entries: [{ type: "credit", amount: 1500 }, { type: "payment", amount: 250 }] };
db["shops/s1/naya/nimal"] = { name: "Nimal", entries: [{ type: "credit", amount: 400 }] };
db["shops/s1/naya/sunil"] = { name: "Sunil", entries: [{ type: "credit", amount: 300 }, { type: "payment", amount: 300 }] };

(async () => {
  const items = Object.entries(db).filter(([k]) => /^shops\/s1\/items\//.test(k)).map(([k, v]) => ({ itemId: k.split("/").pop(), ...v }));
  const orders = Object.entries(db).filter(([k]) => /^shops\/s1\/orders\//.test(k)).map(([, v]) => v);
  const naya = Object.entries(db).filter(([k]) => /^shops\/s1\/naya\//.test(k)).map(([, v]) => v);

  console.log("Running low (14 days of orders)");
  const low = runningLow(items, orders, NOW);
  const sugar = low.find(l => l.itemId === "sugar");
  check("sugar: 10 sold in 14 days, 4 left → runs out in ~5 days? no: 0.7/day → 5 days, so NOT low", !sugar, JSON.stringify(low));
  const items2 = items.map(i => i.itemId === "sugar" ? { ...i, qty: 2 } : i);
  const s2 = runningLow(items2, orders, NOW).find(l => l.itemId === "sugar");
  check("sugar with 2 left → low, 2 days left", s2 && s2.daysLeft === 2, JSON.stringify(s2));
  check("…bring about a week's sales, rounded", s2 && s2.bring === 3, JSON.stringify(s2));
  check("dhal is out (0 left) and selling → shown first with 0 days", low[0]?.itemId === "dhal" && low[0].daysLeft === 0, JSON.stringify(low));
  check("cancelled orders don't count", !runningLow(items.map(i => i.itemId === "sugar" ? { ...i, qty: 3 } : i), orders, NOW).some(l => l.itemId === "sugar" && l.perDay > 2));
  check("an item that hardly sells isn't flagged (soap)", !low.some(l => l.itemId === "soap"));
  check("items with plenty left aren't flagged (bread)", !low.some(l => l.itemId === "bread"));
  check("round numbers to bring", niceAmount(3.2) === 4 && niceAmount(23) === 25 && niceAmount(57) === 60);

  console.log("Business summary");
  const sum = shopSummary(items, orders, naya, NOW);
  check("today's sales", sum.today.orders === 1 && sum.today.sales === 3 * 265 + 2 * 170, JSON.stringify(sum.today));
  check("last 7 days (cancelled left out)", sum.last7Days.orders === 3, JSON.stringify(sum.last7Days));
  check("best seller this week is sugar", sum.bestSellers7Days[0].name === "Sugar" && sum.bestSellers7Days[0].qty === 10, JSON.stringify(sum.bestSellers7Days));
  check("naya: who owes most, settled people left out", sum.naya.topOwing[0].name === "Kamal aiya" && sum.naya.topOwing[0].owes === 1250 && sum.naya.customersOwing === 2 && sum.naya.totalOwed === 1650, JSON.stringify(sum.naya));
  check("out of stock list", sum.outOfStock.includes("Dhal"));

  console.log("Ask your shop (owner chat)");
  geminiCalls = [];
  geminiReply = { heard: "අද විකුණුම් කීයද?", reply: "අද ඇණවුම් 1යි, Rs. 1,135ක විකුණුම්.", needsClarification: false, actions: [], question: true };
  let r = await call(fn.agent, { kind: "text", text: "අද විකුණුම් කීයද?" });
  check("question answered, marked as a question", r.code === 200 && r.body.question === true && r.body.actions.length === 0 && r.body.reply.includes("1,135"), JSON.stringify(r.body));
  check("only ONE AI call (no 'forgot the Save button' retry)", geminiCalls.length === 1, geminiCalls.length);
  check("the AI got the business summary with real numbers", geminiCalls[0].text.includes("Business summary") && geminiCalls[0].text.includes('"totalOwed":1650'));
  check("the AI was told how to answer questions", geminiCalls[0].system.includes("QUESTIONS ABOUT THE SHOP"));
  geminiCalls = [];
  geminiReply = { heard: "sini kiyada wikunune", reply: "Last 7 days: 10 sugar.", needsClarification: false, actions: [], question: true };
  r = await call(fn.agent, { kind: "text", text: "sini kiyada wikunune?" });
  check("Singlish question with an item name goes to the AI, not the instant parser", r.body.source === "ai" && r.body.question === true && geminiCalls.length === 1, JSON.stringify(r.body));
  r = await call(fn.agent, { kind: "text", text: "kade wahanawa" });
  check("normal instant commands still work", r.body.source === "quick");
  geminiCalls = [];
  geminiReply = { heard: "pan 5k wikununa", reply: "පාන් 5ක් අඩු කරන්නද?", needsClarification: false, actions: [{ type: "remove_qty", itemId: "bread", qty: 5 }], question: true };
  r = await call(fn.agent, { kind: "audio", mimeType: "audio/ogg", data: "AAAA" });
  check("an update with actions is never treated as a question", !r.body.question && (r.body.actions || []).length === 1, JSON.stringify(r.body));

  console.log("Naya reminder");
  geminiCalls = [];
  geminiReply = { message: "ආයුබෝවන් Kamal අයියේ, Rs. 1,250ක් ඉතුරුයි. ඊළඟ පාර එනකොට ගෙවන්න 🙏 - Namal ge Kade" };
  r = await call(fn.nayaReminder, { customerId: "kamal", lang: "si" });
  check("AI writes it, with the right amount", r.code === 200 && r.body.message.includes("1,250") && r.body.owes === 1250 && r.body.ai === "gemini", JSON.stringify(r.body));
  check("AI got name, amount and shop only", geminiCalls[0].text.includes("Kamal aiya") && geminiCalls[0].text.includes("Rs. 1,250") && geminiCalls[0].text.includes("Namal ge Kade") && !geminiCalls[0].text.includes("Nimal"));
  geminiReply = { message: "Please pay Rs. 9,999 now!" };
  r = await call(fn.nayaReminder, { customerId: "kamal", lang: "en" });
  check("AI gets the amount wrong → safe template with the real amount", r.body.ai === null && r.body.message.includes("Rs. 1,250") && !r.body.message.includes("9,999"), JSON.stringify(r.body));
  geminiReply = { message: "Pay Rs. 1,250 here: https://bad.example" };
  r = await call(fn.nayaReminder, { customerId: "kamal", lang: "en" });
  check("a link in the message → template instead", !r.body.message.includes("http"), r.body.message);
  geminiReply = "down";
  r = await call(fn.nayaReminder, { customerId: "nimal", lang: "ta" });
  check("AI down → Tamil template still works", r.code === 200 && r.body.message.includes("Rs. 400") && /[\u0B80-\u0BFF]/.test(r.body.message), JSON.stringify(r.body));
  check("someone who owes nothing → clear message", (await call(fn.nayaReminder, { customerId: "sunil" })).code === 400);
  check("unknown customer → 404", (await call(fn.nayaReminder, { customerId: "nobody" })).code === 404);
  check("bad id → 400", (await call(fn.nayaReminder, { customerId: "../x" })).code === 400);
  check("not signed in → 401", (await call(fn.nayaReminder, { customerId: "kamal" }, null)).code === 401);

  console.log("Owner page uses the same running-low rules");
  const web = await import(path.join(__dirname, "../public/js/lowstock.js"));
  const sameAs = (a, b) => JSON.stringify(a.map(x => [x.itemId, x.daysLeft, x.bring])) === JSON.stringify(b.map(x => [x.itemId, x.daysLeft, x.bring]));
  check("same answer as the backend", sameAs(web.runningLow(items2, orders, NOW), runningLow(items2, orders, NOW)), JSON.stringify(web.runningLow(items2, orders, NOW)));
  check("same answer with no orders", web.runningLow(items, [], NOW).length === 0 && runningLow(items, [], NOW).length === 0);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
