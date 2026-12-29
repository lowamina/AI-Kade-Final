// Tests for the Roar AI backup (functions/roar.js + callAI / agent / ask in functions/index.js)
// Fake Gemini, fake Roar AI, no internet:  node tests/roar.test.js
const Module = require("module");
const path = require("path");
process.env.AI_KADE_GEMINI_WAIT_MS = "300";       // "Gemini is slow" after 0.3 s in these tests

let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`  ${ok ? "✓" : "✗"} ${name}${ok ? "" : "  → " + extra}`); };

// ---------- fake Firebase ----------
const db = {
  "shops/s1": { name: "Namal ge Kade" },
  "shops/s1/items/sugar": { name: "Sugar", nameSi: "සීනි", unit: "1 kg", price: 265, qty: 20, inStock: true }
};
const docRef = p => ({ get: async () => ({ exists: !!db[p], data: () => db[p] }), set: async v => { db[p] = v; } });
let roarKey = "roar_live_test";
const fakes = {
  "firebase-admin": {
    initializeApp() {},
    auth: () => ({ verifyIdToken: async t => { if (t === "owner") return { uid: "s1" }; throw new Error("bad"); } }),
    messaging: () => ({}),
    firestore: Object.assign(() => ({
      doc: docRef,
      collection: p => ({
        get: async () => ({ docs: Object.keys(db).filter(k => k.startsWith(p + "/") && k.split("/").length === p.split("/").length + 1).map(k => ({ id: k.split("/").pop(), data: () => db[k] })) }),
        add: async v => { db[`${p}/x${Math.random()}`] = v; }
      })
    }), { FieldValue: { serverTimestamp: () => null } })
  },
  "firebase-functions/v2/https": { onRequest: (o, fn) => fn },
  "firebase-functions/v2/firestore": { onDocumentCreated: (o, fn) => fn, onDocumentUpdated: (o, fn) => fn },
  "firebase-functions/params": {
    defineSecret: n => ({ value: () => n === "ROAR_API_KEY" ? roarKey : "K" }),
    defineString: (n, o) => ({ value: () => n === "ROAR_BASE_URL" ? "https://roar.test/v1" : o.default })
  },
  "firebase-functions/logger": { error() {}, warn() {} }
};
const realLoad = Module._load;
Module._load = (r, p, m) => fakes[r] || realLoad(r, p, m);

// ---------- fake Gemini + fake Roar AI ----------
let gemini = "ok";            // "ok" | "busy" | "slow"
let roar = "ok";              // "ok" | "fenced" | "down"
const log = [];
global.fetch = async (url, opts = {}) => {
  url = String(url);
  if (url.includes("generativelanguage")) {
    log.push("gemini");
    if (gemini === "busy") return { ok: false, status: 503, text: async () => "high demand" };
    if (gemini === "slow") await new Promise(r => setTimeout(r, 1500));
    const ask = JSON.parse(opts.body).systemInstruction.parts[0].text.includes("answering customers");
    const answer = ask ? { reply: "Ow, sini thiyenawa (Gemini).", itemName: "Sugar", status: "in_stock" }
      : { heard: "sini 10k awa", reply: "Add 10 sugar? (Gemini)", needsClarification: false, actions: [{ type: "add_qty", itemId: "sugar", qty: 10 }] };
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] }) };
  }
  if (url.endsWith("/audio/transcriptions")) {
    log.push("roar-stt");
    check("speech-to-text gets the voice file and model", opts.body.get("model") === "whisper-large-v3-turbo" && opts.body.get("file") instanceof Blob);
    return { ok: true, json: async () => ({ text: "sini dahayak awa" }) };
  }
  if (url.endsWith("/chat/completions")) {
    const body = JSON.parse(opts.body);
    log.push("roar:" + body.model);
    lastRoar = { body, headers: opts.headers };
    if (roar === "down") return { ok: false, status: 503, text: async () => "busy" };
    const sys = body.messages[0].content;
    const ask = sys.includes("answering customers");
    const answer = ask ? { reply: "Ow, sini thiyenawa (Roar).", itemName: "Sugar", status: "in_stock" }
      : { heard: "sini 10k awa", reply: "Add 10 sugar? (Roar)", needsClarification: false, actions: [{ type: "add_qty", itemId: "sugar", qty: 10 }] };
    const text = roar === "fenced" ? "Here you go:\n```json\n" + JSON.stringify(answer) + "\n```" : JSON.stringify(answer);
    return { ok: true, json: async () => ({ choices: [{ message: { content: text } }] }) };
  }
  throw new Error("unexpected url " + url);
};
let lastRoar = null;

const { schemaHint, parseJson } = require(path.join(__dirname, "../functions/roar.js"));
const fn = require(path.join(__dirname, "../functions/index.js"));
const call = (f, body, auth) => new Promise(resolve => {
  const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); } };
  f({ method: "POST", body, ip: Math.random().toString(), get: h => h === "Authorization" && auth ? `Bearer ${auth}` : "" }, res);
});
const reset = (g, r = "ok") => { gemini = g; roar = r; log.length = 0; lastRoar = null; };

(async () => {
  console.log("Helpers");
  check("Gemini schema → plain shape for other models",
    schemaHint({ type: "OBJECT", properties: { reply: { type: "STRING" }, status: { type: "STRING", enum: ["a", "b"] }, n: { type: "INTEGER", nullable: true } }, required: ["reply"] })
      === '{ "reply": string, "status"?: "a" | "b", "n"?: integer or null }');
  check("JSON inside ``` fences is read", parseJson("ok\n```json\n{\"a\":1}\n```").a === 1);

  console.log("Agent (owner chat)");
  reset("ok");
  let r = await call(fn.agent, { kind: "text", text: "meka gana mokada kiyanne" }, "owner");
  check("Gemini works → Gemini answers, no Roar call", r.body.ai === "gemini" && !log.some(x => x.startsWith("roar")), JSON.stringify(r.body) + log);
  reset("busy");
  r = await call(fn.agent, { kind: "text", text: "meka gana mokada kiyanne" }, "owner");
  check("Gemini busy (503) → Roar AI answers", r.code === 200 && r.body.ai === "roar" && r.body.reply.includes("Roar"), JSON.stringify(r.body));
  check("…with Gemini 3.8 Flash on Roar", log.includes("roar:gemini-3.8-flash"));
  check("…and the same safety checks on the actions", r.body.actions.length === 1 && r.body.actions[0].itemId === "sugar");
  check("Roar key sent as Bearer, never in the answer", lastRoar.headers.Authorization === "Bearer roar_live_test" && !JSON.stringify(r.body).includes("roar_live"));
  check("Roar told to answer in JSON", lastRoar.body.response_format.type === "json_object" && lastRoar.body.messages[0].content.includes("ANSWER FORMAT"));
  reset("slow");
  const t0 = Date.now();
  r = await call(fn.agent, { kind: "text", text: "meka gana mokada kiyanne" }, "owner");
  check("Gemini slow → Roar answers without waiting for Gemini", r.body.ai === "roar" && Date.now() - t0 < 1400, `${Date.now() - t0} ms ${r.body.ai}`);
  reset("ok");
  r = await call(fn.agent, { kind: "text", text: "meka gana mokada kiyanne", forceBackup: true }, "owner");
  check("owner's 'test backup' switch → straight to Roar", r.body.ai === "roar" && !log.includes("gemini"), log.join(","));
  reset("busy", "fenced");
  r = await call(fn.agent, { kind: "text", text: "meka gana mokada kiyanne" }, "owner");
  check("Roar answer wrapped in ``` still works", r.body.ai === "roar" && r.body.actions.length === 1);
  reset("busy");
  r = await call(fn.agent, { kind: "image", mimeType: "image/jpeg", data: Buffer.from("JPEG").toString("base64") }, "owner");
  const img = lastRoar.body.messages[1].content.find(c => c.type === "image_url");
  check("bill photo → sent to Roar as an image", r.body.ai === "roar" && img?.image_url.url.startsWith("data:image/jpeg;base64,"));
  reset("busy");
  r = await call(fn.agent, { kind: "audio", mimeType: "audio/wav", data: Buffer.from("RIFFxxxx").toString("base64") }, "owner");
  const said = lastRoar.body.messages[1].content.find(c => c.type === "text" && c.text.includes("Voice note"));
  check("voice note → Roar speech-to-text, then the words to the AI", r.body.ai === "roar" && log.indexOf("roar-stt") < log.findIndex(x => x.startsWith("roar:")) && said?.text.includes("sini dahayak awa"), log.join(","));
  reset("busy", "down");
  r = await call(fn.agent, { kind: "text", text: "meka gana mokada kiyanne" }, "owner");
  check("both down → one clear message", r.code === 500 && /Both AIs/.test(r.body.error), JSON.stringify(r.body));
  check("typed shop commands still need no AI", (await call(fn.agent, { kind: "text", text: "kade wahanawa" }, "owner")).body.source === "quick");
  check("not signed in → 401 (test switch can't be used by strangers)", (await call(fn.agent, { kind: "text", text: "x", forceBackup: true })).code === 401);

  console.log("Ask the kade (customers)");
  reset("busy");
  r = await call(fn.ask, { shopId: "s1", question: "meka hondai da? oya mokakda karanne" });
  check("Gemini busy → customer still gets an answer from Roar", r.code === 200 && r.body.reply.includes("Roar"), JSON.stringify(r.body));
  reset("ok");
  r = await call(fn.ask, { shopId: "s1", question: "meka hondai da? oya mokakda karanne", forceBackup: true });
  check("customers can't force the backup", !log.some(x => x.startsWith("roar")));

  console.log("Backup switched off");
  roarKey = "none";
  reset("busy");
  r = await call(fn.agent, { kind: "text", text: "meka gana mokada kiyanne" }, "owner");
  check("ROAR_API_KEY 'none' → old behaviour, no Roar call", r.code === 500 && !log.some(x => x.startsWith("roar")) && /overloaded/i.test(r.body.error), JSON.stringify(r.body));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
