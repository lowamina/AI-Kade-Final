// Tests for the backend (functions/index.js) with a fake Firebase and a fake Gemini.
// No internet, no npm packages and no API key needed:
//   node tests/backend.test.js
const Module = require("module");
const path = require("path");

// ---------- fake Firebase ----------
const db = {};          // path → data, or path → [docs] for collections
const added = [];       // documents written with .add()
const fakeAdmin = {
  initializeApp() {},
  auth: () => ({ verifyIdToken: async t => { if (t === "good-token") return { uid: "owner1" }; throw new Error("bad"); } }),
  firestore: Object.assign(() => ({
    doc: p => ({ get: async () => ({ exists: !!db[p], data: () => db[p] }) }),
    collection: p => ({
      get: async () => ({ docs: (db[p] || []).map(d => ({ id: d.id, data: () => d })) }),
      add: async v => { added.push({ path: p, ...v }); }
    })
  }), { FieldValue: { serverTimestamp: () => "SERVER_TIME" } })
};
const fakeModules = {
  "firebase-admin": fakeAdmin,
  "firebase-functions/v2/https": { onRequest: (opts, fn) => fn },
  "firebase-functions/v2/firestore": { onDocumentCreated: (opts, fn) => fn, onDocumentUpdated: (opts, fn) => fn, onDocumentWritten: (opts, fn) => fn },
  "firebase-functions/params": {
    defineSecret: n => ({ value: () => n === "ROAR_API_KEY" ? "none" : "TEST_KEY" }),
    defineString: (n, o) => ({ value: () => o.default })
  },
  "firebase-functions/logger": { error() {}, warn() {} }
};
const realLoad = Module._load;
Module._load = (request, parent, isMain) => fakeModules[request] || realLoad(request, parent, isMain);

// ---------- fake Gemini ----------
let geminiCalls = [];
let geminiReply;   // function(body) → response, or throws
global.fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  geminiCalls.push({ url, body });
  return geminiReply(body, geminiCalls.length);
};
const geminiOk = obj => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }) });
const geminiErr = (status, message) => ({ ok: false, status, text: async () => JSON.stringify({ error: { code: status, message } }) });
const timeout = () => { const e = new Error("timeout"); e.name = "TimeoutError"; throw e; };

const { agent, ask } = require(path.join(__dirname, "../functions/index.js"));

// ---------- test data ----------
db["shops/owner1"] = { name: "Saman Stores" };
db["shops/owner1/items"] = [
  { id: "bread", name: "Bread", nameSi: "පාන්", price: 180, inStock: true },
  { id: "eggs", name: "Eggs", nameSi: "බිත්තර", price: 45, inStock: true },
  { id: "sugar", name: "Sugar", nameSi: "සීනි", price: 280, inStock: false }
];
db["shops/owner1/naya"] = [{ id: "sunil-aiya", name: "Sunil aiya" }];

const call = async (fn, body, token) => {
  const res = { code: 200, status(c) { res.code = c; return res; }, json(b) { res.body = b; return res; } };
  await fn({ method: "POST", body, get: h => (h === "Authorization" && token ? "Bearer " + token : "") }, res);
  return res;
};

let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`  ${ok ? "✓" : "✗"} ${name}${ok ? "" : "  → " + extra}`); };

(async () => {
  console.log("Security");
  let r = await call(agent, { kind: "text", text: "pan iwarai" });
  check("no login → 401", r.code === 401, JSON.stringify(r.body));
  r = await call(agent, { kind: "text", text: "pan iwarai" }, "fake-token");
  check("bad login → 401", r.code === 401, JSON.stringify(r.body));
  r = await call(agent, { kind: "audio", mimeType: "audio/webm", data: "AAAA" }, "good-token");
  check("WebM audio rejected (Gemini can't read it)", r.code === 400, JSON.stringify(r.body));
  r = await call(agent, { kind: "text", text: "x".repeat(1001) }, "good-token");
  check("very long text rejected", r.code === 400);

  console.log("Instant understanding (no AI used)");
  geminiCalls = []; geminiReply = () => { throw new Error("Gemini should not be called"); };
  r = await call(agent, { kind: "text", text: "pan iwarai, bithtara 30k awa" }, "good-token");
  check("typed Singlish answered instantly", r.code === 200 && r.body.source === "quick" && geminiCalls.length === 0, JSON.stringify(r.body));
  check("…with the right changes", JSON.stringify(r.body.actions) === JSON.stringify([
    { type: "set_stock", itemId: "bread", inStock: false }, { type: "add_qty", itemId: "eggs", qty: 30 }]), JSON.stringify(r.body.actions));
  r = await call(agent, { kind: "text", text: "sunil aiyata 500k naya" }, "good-token");
  check("naya typed → instant", r.body.source === "quick" && r.body.actions[0].type === "add_credit" && r.body.actions[0].amount === 500, JSON.stringify(r.body));

  console.log("AI path (voice notes, photos, unclear text)");
  geminiCalls = [];
  geminiReply = () => geminiOk({
    heard: "pan 5k awa, sunil aiya 200 gewwa", reply: "OK?", needsClarification: false, actions: [
      { type: "add_item", name: "bread", qty: 5 },           // already exists → must become add_qty
      { type: "add_payment", customer: "SUNIL AIYA", amount: 200 },  // must reuse "Sunil aiya"
      { type: "add_qty", itemId: "ghost", qty: 3 },          // unknown item → removed
      { type: "set_price", itemId: "sugar", price: -5 },     // impossible → removed
      { type: "delete_everything" },                         // not allowed → removed
      { type: "remove_qty", itemId: "eggs", qty: 4 },        // sold → kept
      { type: "set_qty", itemId: "sugar", qty: 0 },          // set total 0 → kept
      { type: "set_qty", itemId: "sugar", qty: -3 }          // negative total → removed
    ]
  });
  r = await call(agent, { kind: "audio", mimeType: "audio/wav", data: "UklGRg==" }, "good-token");
  const sent = geminiCalls[0]?.body;
  check("voice note goes to Gemini as WAV", sent?.contents[0].parts[1].inlineData.mimeType === "audio/wav");
  check("Gemini gets the shop's items and the word list", sent?.contents[0].parts[0].text.includes("bread") && sent?.systemInstruction.parts[0].text.includes("Coconut"));
  check("asks for minimal thinking (fast)", sent?.generationConfig.thinkingConfig?.thinkingLevel === "minimal");
  check("existing item is NOT re-added (price kept)", JSON.stringify(r.body.actions[0]) === JSON.stringify({ type: "add_qty", itemId: "bread", qty: 5 }), JSON.stringify(r.body.actions));
  check("customer name matched (no duplicate)", r.body.actions[1]?.customer === "Sunil aiya", JSON.stringify(r.body.actions[1]));
  check("unknown / impossible / unsafe actions removed", r.body.actions.length === 4, JSON.stringify(r.body.actions));
  check("'sold' and 'set total' actions kept", JSON.stringify(r.body.actions.slice(2)) === JSON.stringify([
    { type: "remove_qty", itemId: "eggs", qty: 4 }, { type: "set_qty", itemId: "sugar", qty: 0 }]), JSON.stringify(r.body.actions.slice(2)));
  check("team instructions sent to Gemini", sent?.systemInstruction.parts[0].text.includes("Never confuse low stock with out of stock"));
  check("rule against inventing words from silent audio is sent", sent?.systemInstruction.parts[0].text.includes("Never treat them as what the owner said"));
  check("marked as AI answer", r.body.source === "ai");

  r = await call(agent, { kind: "text", text: "eka ivarai" }, "good-token");
  check("unclear typed text goes to Gemini", geminiCalls.length === 2 && r.body.source === "ai");

  geminiReply = () => geminiOk({ heard: "Sunil aiya rupiyal 500k nayai.", reply: "සුනිල් අයියාගේ නය පොතට රු. 500ක් එකතු කරන්නද?", needsClarification: false, actions: [] });
  r = await call(agent, { kind: "audio", mimeType: "audio/wav", data: "UklGRg==" }, "good-token");
  check("AI asks to confirm but forgets the change → change prepared anyway", JSON.stringify(r.body.actions) === JSON.stringify([{ type: "add_credit", customer: "Sunil aiya", amount: 500 }]), JSON.stringify(r.body));
  geminiReply = () => geminiOk({ heard: "kilo ekak wikuna", reply: "මොන භාණ්ඩයද?", needsClarification: true, actions: [] });
  r = await call(agent, { kind: "audio", mimeType: "audio/wav", data: "UklGRg==" }, "good-token");
  check("AI's real question (no item named) is kept, nothing guessed", r.body.actions.length === 0 && r.body.needsClarification === true, JSON.stringify(r.body));
  check("rule 'never choose an item the owner did not name' is sent", geminiCalls.at(-1).body.systemInstruction.parts[0].text.includes("Never choose an item the owner did not name"));
  geminiCalls = [];
  geminiReply = () => geminiOk({ heard: "Samantha 10k badu nayata gaththa", reply: "කීයක වටිනා බඩුද?", needsClarification: true, actions: [] });
  r = await call(agent, { kind: "audio", mimeType: "audio/wav", data: "UklGRg==" }, "good-token");
  check("'10k badu naya' (goods, no rupees) → AI's question kept, no Rs. 10 entry", r.body.actions.length === 0 && r.body.needsClarification === true && geminiCalls.length === 1, JSON.stringify(r.body));
  geminiCalls = [];
  geminiReply = (b, n) => n === 1
    ? geminiOk({ heard: "coca cola bothal pahak aluthen awa", reply: "කොකාකෝලා බෝතල් 5ක් එකතු කරන්නද?", needsClarification: false, actions: [] })
    : geminiOk({ heard: "coca cola bothal pahak aluthen awa", reply: "කොකාකෝලා 5ක් එකතු කරන්නද?", needsClarification: false, actions: [{ type: "add_item", name: "Coca Cola 1L", qty: 5, inStock: true }] });
  r = await call(agent, { kind: "audio", mimeType: "audio/wav", data: "UklGRg==" }, "good-token");
  check("AI forgets the change for a new item → asks once more → Save button", geminiCalls.length === 2 && r.body.actions[0]?.type === "add_item", `${geminiCalls.length} ${JSON.stringify(r.body)}`);

  geminiReply = () => geminiOk({ heard: "Ravi ki 500 rupiyai kadan", reply: "ok", needsClarification: false, actions: [{ type: "add_credit", customer: "Ravi ki", amount: 500 }] });
  r = await call(agent, { kind: "audio", mimeType: "audio/wav", data: "UklGRg==" }, "good-token");
  check("Tamil 'Ravi ki' (= to Ravi) → customer 'Ravi'", r.body.actions[0]?.customer === "Ravi", JSON.stringify(r.body.actions));
  geminiReply = () => geminiOk({ heard: "seeni mudinjuthu", reply: "ok", needsClarification: false, actions: [{ type: "add_item", name: "Sugar", inStock: false }] });
  r = await call(agent, { kind: "audio", mimeType: "audio/wav", data: "UklGRg==" }, "good-token");
  check("'sugar finished' sent as add_item for an existing item → out of stock, not in stock", r.body.actions[0]?.type === "set_stock" && r.body.actions[0]?.inStock === false, JSON.stringify(r.body.actions));

  console.log("When Gemini has problems");
  geminiCalls = []; geminiReply = (b, n) => n === 1 ? timeout() : geminiOk({ heard: "", reply: "ok", needsClarification: false, actions: [] });
  r = await call(agent, { kind: "audio", mimeType: "audio/wav", data: "UklGRg==" }, "good-token");
  check("stuck once → tries again automatically and works", r.code === 200 && geminiCalls.length === 2, `${r.code} calls=${geminiCalls.length}`);
  geminiCalls = []; geminiReply = () => timeout();
  r = await call(agent, { kind: "audio", mimeType: "audio/wav", data: "UklGRg==" }, "good-token");
  check("stuck 3 times → clear message", r.code === 500 && /didn.t answer/.test(r.body.error) && geminiCalls.length === 3, `${r.body.error} calls=${geminiCalls.length}`);

  // Google "high demand" (503): wait and retry. Skip the real waiting in tests.
  const realSetTimeout = global.setTimeout;
  global.setTimeout = (fn) => realSetTimeout(fn, 0);
  geminiCalls = []; geminiReply = (b, n) => n === 1 ? geminiErr(503, "This model is currently experiencing high demand.")
    : geminiOk({ heard: "", reply: "ok", needsClarification: false, actions: [] });
  r = await call(agent, { kind: "audio", mimeType: "audio/wav", data: "UklGRg==" }, "good-token");
  check("Google 'high demand' once → retries and works", r.code === 200 && geminiCalls.length === 2, `${r.code} calls=${geminiCalls.length}`);
  geminiCalls = []; geminiReply = () => geminiErr(503, "This model is currently experiencing high demand.");
  r = await call(agent, { kind: "audio", mimeType: "audio/wav", data: "UklGRg==" }, "good-token");
  check("Google 'high demand' on every model → clear 'overloaded' message", r.code === 500 && /overloaded/.test(r.body.error) && geminiCalls.length === 6, `${r.body.error} calls=${geminiCalls.length}`);
  geminiCalls = []; geminiReply = (b, n) => n <= 2 ? geminiErr(503, "This model is currently experiencing high demand.")
    : geminiOk({ heard: "", reply: "ok", needsClarification: false, actions: [] });
  r = await call(agent, { kind: "audio", mimeType: "audio/wav", data: "UklGRg==" }, "good-token");
  check("main model overloaded → backup model answers", r.code === 200 && geminiCalls.length === 3 && geminiCalls[2].url.includes("gemini-3.6-flash"), `${r.code} ${geminiCalls.map(c => c.url.split("/models/")[1]).join(" ")}`);
  geminiCalls = []; geminiReply = (b, n) => n === 1 ? geminiErr(400, "Thinking level LOW is not supported for this model.")
    : geminiOk({ heard: "", reply: "ok", needsClarification: false, actions: [] });
  r = await call(agent, { kind: "audio", mimeType: "audio/wav", data: "UklGRg==" }, "good-token");
  check("thinking level not supported → tries without it", r.code === 200 && geminiCalls.length >= 2, `${r.code} calls=${geminiCalls.length}`);
  global.setTimeout = realSetTimeout;
  geminiReply = () => geminiErr(429, "Resource exhausted");
  r = await call(agent, { kind: "audio", mimeType: "audio/wav", data: "UklGRg==" }, "good-token");
  check("limit reached → clear message", /usage limit/.test(r.body.error), r.body.error);
  geminiReply = () => geminiErr(404, "model not found");
  r = await call(agent, { kind: "audio", mimeType: "audio/wav", data: "UklGRg==" }, "good-token");
  check("wrong model → clear message with the model name", /model not available.*gemini-3-flash-preview/.test(r.body.error), r.body.error);
  geminiReply = () => geminiErr(400, "API key not valid");
  r = await call(agent, { kind: "audio", mimeType: "audio/wav", data: "UklGRg==" }, "good-token");
  check("bad key → clear message", /API key/.test(r.body.error), r.body.error);
  geminiCalls = []; geminiReply = (b) => b.generationConfig.thinkingConfig.thinkingLevel === "minimal"
    ? geminiErr(400, "Invalid thinking level") : geminiOk({ heard: "", reply: "ok", needsClarification: false, actions: [] });
  r = await call(agent, { kind: "audio", mimeType: "audio/wav", data: "UklGRg==" }, "good-token");
  check("'minimal' not accepted → falls back to 'low'", r.code === 200 && geminiCalls[1]?.body.generationConfig.thinkingConfig.thinkingLevel === "low");

  console.log("Ask the kade (customers)");
  geminiCalls = []; added.length = 0; geminiReply = () => { throw new Error("should not be called"); };
  r = await call(ask, { shopId: "owner1", question: "bithtara thiyenawada?" });
  check("simple question answered instantly", r.code === 200 && r.body.status === "in_stock" && geminiCalls.length === 0, JSON.stringify(r.body));
  r = await call(ask, { shopId: "owner1", question: "lunu thiyenawada?" });
  check("not sold → logged as missed sale", r.body.status === "not_sold" && added.length === 1 && added[0].item === "Salt", JSON.stringify(added));
  r = await call(ask, { shopId: "owner1", question: "சீனி இருக்கா?" });
  check("Tamil question → Tamil answer, missed sale logged", /மன்னிக்கவும்/.test(r.body.reply) && added.length === 2, r.body.reply);
  r = await call(ask, { shopId: "../hack", question: "x" });
  check("bad shop id rejected", r.code === 400);
  geminiReply = () => geminiOk({ reply: "We have it.", itemName: "Bread", status: "in_stock" });
  let limited = false;
  for (let i = 0; i < 12; i++) { r = await call(ask, { shopId: "owner1", question: "what do you sell today friend" }); if (r.code === 429) limited = true; }
  check("too many AI questions → limited (protects the quota)", limited);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
