// =====================================================
// AI kade - backend (Firebase Cloud Functions)
//
// POST /api/agent  (owner only, needs login token)
//   body: { kind: "audio"|"image"|"text", mimeType?, data?, text? }
//   returns: { heard, reply, needsClarification, actions[], source }
//   Clear typed messages are understood instantly (quick.js, no AI).
//   Everything else (voice notes, bill photos, unclear text) goes to Gemini.
//   The agent only SUGGESTS changes. The owner confirms in the app,
//   and the app saves them (Firestore rules allow only the owner).
//
// POST placeOrder  (public, for customers)
//   body: { shopId, lines: [{itemId, qty}], name, phone, how, address?, note?, payment }
//   returns: { orderId, code, total }  - prices come from Firestore, not the browser
//
// POST getOrder    (public, the customer's receipt)
//   body: { shopId, orderId }   orderId is long and random, so it works as a secret link
//   returns: the receipt (items, total, status, shop contact)
//
// POST /api/ask    (public, for customers)
//   body: { shopId, question }
//   returns: { reply, status }
//   Simple questions are answered instantly from the live stock.
//   Logs missed sales (out of stock / not sold) to demandLog.
// =====================================================

const { onRequest } = require("firebase-functions/v2/https");
const { onDocumentCreated, onDocumentUpdated } = require("firebase-functions/v2/firestore");
const { defineSecret, defineString } = require("firebase-functions/params");
const logger = require("firebase-functions/logger");
const admin = require("firebase-admin");
const { AGENT_INSTRUCTIONS, AGENT_SCHEMA, ASK_INSTRUCTIONS, ASK_SCHEMA, REMINDER_INSTRUCTIONS, REMINDER_SCHEMA, SHOPPER_INSTRUCTIONS, SHOPPER_SCHEMA } = require("./prompts");
const { shopSummary, balanceOf } = require("./insights");
const { quickUnderstand, quickAsk, quickOpenClose, slug } = require("./quick");
const { checkOrder, receipt } = require("./orders");
const { orderAlert, sendAlert } = require("./notify");
const { checkoutFields, checkNotify } = require("./payhere");
const mail = require("./mail");
const { photoQuery, findPhoto } = require("./photos");
const { callRoar } = require("./roar");

admin.initializeApp();
const db = admin.firestore();

const GEMINI_API_KEY = defineSecret("GEMINI_API_KEY");

// PayHere (online payment). The secret is set with:
//   firebase functions:secrets:set PAYHERE_MERCHANT_SECRET
const PAYHERE_MERCHANT_SECRET = defineSecret("PAYHERE_MERCHANT_SECRET");
const PAYHERE_MERCHANT_ID = defineString("PAYHERE_MERCHANT_ID", { default: "1239776" });
const PAYHERE_SANDBOX = defineString("PAYHERE_SANDBOX", { default: "true" });     // "false" = real money
const SITE_URL = defineString("SITE_URL", { default: "https://ai-kade.web.app" });

// Emails through the app's Gmail. GMAIL_USER goes in functions/.env,
// the App Password is set with:  firebase functions:secrets:set GMAIL_APP_PASSWORD
// (type "none" there until the Gmail is ready; emails are then skipped)
const GMAIL_USER = defineString("GMAIL_USER", { default: "" });
const GMAIL_APP_PASSWORD = defineSecret("GMAIL_APP_PASSWORD");
const GEMINI_MODEL = defineString("GEMINI_MODEL", { default: "gemini-3-flash-preview" });
// How much the model "thinks" first: minimal (fastest) or low. Some models only accept low.
const GEMINI_THINKING = defineString("GEMINI_THINKING", { default: "minimal" });
// Roar AI: backup AI when Google's Gemini fails (busy, slow, out of credit).
// The key is set with:  firebase functions:secrets:set ROAR_API_KEY   ("none" = backup off)
const ROAR_API_KEY = defineSecret("ROAR_API_KEY");
// ROAR_BASE_URL goes in functions/.env.ai-kade (Roar gives it when the key is made). Empty = backup off.
const ROAR_BASE_URL = defineString("ROAR_BASE_URL", { default: "" });
const ROAR_MODEL = defineString("ROAR_MODEL", { default: "gemini-3.8-flash" });
const ROAR_STT_MODEL = defineString("ROAR_STT_MODEL", { default: "whisper-large-v3-turbo" });

// Backup models, used in this order when the main model is overloaded
const GEMINI_FALLBACK_MODELS = defineString("GEMINI_FALLBACK_MODELS", { default: "gemini-3.6-flash,gemini-3.5-flash-lite" });

const ALLOWED_AUDIO = ["audio/wav", "audio/mp3", "audio/mpeg", "audio/aac", "audio/ogg", "audio/flac", "audio/aiff"];
const ALLOWED_IMAGE = ["image/jpeg", "image/png", "image/webp"];
const MAX_BASE64 = 14 * 1024 * 1024;   // ~10 MB file
const ACTION_TYPES = new Set(AGENT_SCHEMA.properties.actions.items.properties.type.enum);

// ---------- Gemini call (REST, no extra library needed) ----------
// Gemini 3 models "think" before answering by default, which is slow.
// Shop updates are simple, so we ask for little thinking (GEMINI_THINKING in .env).
// If a model doesn't accept that level, we try "low", then no thinking setting.
//
// Backup models: when the main model is overloaded ("high demand" 503) or stuck,
// the same request is sent to the next model in GEMINI_FALLBACK_MODELS.
function modelList() {
  const list = [GEMINI_MODEL.value(), ...String(GEMINI_FALLBACK_MODELS.value() || "").split(",")]
    .map(m => m.trim()).filter(Boolean);
  return [...new Set(list)];
}

async function callGemini({ instructions, parts, schema }, level = null, attempt = 1, models = null, stuck = 0) {
  models = models || modelList();
  level = level || GEMINI_THINKING.value() || "minimal";
  const model = models[0];
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const thinking = model.startsWith("gemini-3") && level !== "off" ? { thinkingConfig: { thinkingLevel: level } } : {};
  const req = { instructions, parts, schema };
  const nextModel = (st = stuck) => callGemini(req, GEMINI_THINKING.value() || "minimal", 1, models.slice(1), st);

  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      signal: AbortSignal.timeout(80000),   // wait up to 80 seconds per try
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": GEMINI_API_KEY.value()
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: instructions }] },
        contents: [{ role: "user", parts }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: "application/json",
          responseSchema: schema,
          ...thinking
        }
      })
    });
  } catch (err) {
    // Stuck in Google's queue: move to the backup model (or try once more).
    // At most 3 tries of 80 s in total, inside the function's 5-minute limit.
    if (err.name === "TimeoutError" || err.name === "AbortError") {
      if (stuck + 1 < 3) {
        return models.length > 1 ? nextModel(stuck + 1) : callGemini(req, level, attempt + 1, models, stuck + 1);
      }
    }
    throw err;
  }

  if (!response.ok) {
    const detail = await response.text();
    if (response.status === 400 && /thinking/i.test(detail) && level !== "off") {
      return callGemini(req, level === "minimal" ? "low" : "off", attempt, models, stuck);
    }
    // 500 / 502 / 503 / 504: Google is overloaded ("high demand"). Wait a few seconds
    // and try again once, then switch to the backup model.
    if (response.status >= 500) {
      if (attempt < 2) {
        await new Promise(r => setTimeout(r, 3000));
        return callGemini(req, level, attempt + 1, models, stuck);
      }
      if (models.length > 1) {
        console.warn(`${model} is overloaded, switching to ${models[1]}`);
        return nextModel();
      }
    }
    throw new Error(`Gemini error ${response.status}: ${detail.slice(0, 500)}`);
  }

  const json = await response.json();
  const text = (json.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("");
  if (!text) throw new Error("Gemini returned an empty answer");
  return JSON.parse(text);
}

// ---------- main AI with automatic backup ----------
// Gemini first. If it fails, or hasn't answered in 45 seconds, the same request goes
// to Roar AI. Returns { out, ai } where ai is "gemini" or "roar" (shown in the chat).
// force = true skips Gemini (owner's "test backup" switch).
const GEMINI_WAIT_MS = Number(process.env.AI_KADE_GEMINI_WAIT_MS) || 45000;   // tests use a shorter wait
const roarConfig = () => ({
  baseUrl: ROAR_BASE_URL.value().replace(/\/$/, ""),
  apiKey: String(ROAR_API_KEY.value() || "").trim(),
  model: ROAR_MODEL.value(),
  sttModel: ROAR_STT_MODEL.value()
});
const roarReady = () => { const c = roarConfig(); return !!c.apiKey && c.apiKey !== "none" && /^https:\/\//.test(c.baseUrl); };

function withDeadline(promise, ms) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error("Gemini took too long"), { name: "TimeoutError" })), ms);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

async function callAI(req, { level = null, force = false } = {}) {
  if (!force || !roarReady()) {
    try {
      const gemini = callGemini(req, level);
      return { out: await (roarReady() ? withDeadline(gemini, GEMINI_WAIT_MS) : gemini), ai: "gemini" };
    } catch (err) {
      if (!roarReady()) throw err;
      logger.warn("Gemini failed, using the Roar AI backup", { reason: String(err.message || err).slice(0, 200) });
    }
  }
  try {
    return { out: await callRoar(req, roarConfig()), ai: "roar" };
  } catch (err) {
    logger.error("Roar AI backup failed too", { reason: String(err.message || err).slice(0, 300) });
    throw Object.assign(new Error(`Both AIs failed. ${err.message}`), { name: "BothFailed" });
  }
}
exports.callAI = callAI;

// Turn a technical error into a clear message for the app (never includes the key)
function friendlyError(err) {
  const msg = String(err && err.message || err);
  if (err && err.name === "BothFailed") return "Both AIs (Google Gemini and the Roar AI backup) are busy right now. Please try again in a minute, or type the message for an instant reply.";
  if (err && (err.name === "TimeoutError" || err.name === "AbortError")) {
    return "Google's AI didn't answer within 4 minutes (the free tier is very busy right now). Please send it again, or type it for an instant reply.";
  }
  if (msg.includes("Gemini error 404")) return "AI model not available. Check GEMINI_MODEL in functions/.env (now: " + GEMINI_MODEL.value() + ").";
  if (msg.includes("Gemini error 402")) return "This demo's Gemini AI credit has run out for now, so voice notes and bill photos can't be read. The app itself is fine: typed messages like \"parippu 250 awa\" still work instantly.";
  if (msg.includes("Gemini error 429")) return "This demo has reached its Gemini AI usage limit for now. Please wait a minute and try again. Typed messages like \"parippu 250 awa\" still work instantly.";
  if (msg.includes("Gemini error 403") || msg.includes("API key") || msg.includes("API_KEY")) return "The Gemini API key is missing or not valid. Check the GEMINI_API_KEY secret.";
  if (msg.includes("Gemini error 400")) return "The AI rejected the request: " + msg.replace(/^.*?Gemini error 400:\s*/, "").slice(0, 200);
  if (msg.includes("Gemini error 5")) return "Google's AI is overloaded right now (high demand). It tried the main and backup AI models. Please try again in a few minutes, or type the message for an instant reply.";
  if (msg.includes("JSON")) return "The AI answered in an unexpected format. Please try again.";
  return "Something went wrong: " + msg.slice(0, 200);
}

// ---------- helpers ----------
async function getUidFromRequest(req) {
  const match = (req.get("Authorization") || "").match(/^Bearer (.+)$/);
  if (!match) return null;
  try {
    const decoded = await admin.auth().verifyIdToken(match[1]);
    return decoded.uid;
  } catch {
    return null;
  }
}

async function loadItems(shopId) {
  const snap = await db.collection(`shops/${shopId}/items`).get();
  return snap.docs.map(d => {
    const i = d.data();
    return {
      itemId: d.id,
      name: i.name || "",
      nameSi: i.nameSi || "",
      unit: i.unit || "",
      price: i.price ?? null,
      qty: i.qty ?? null,
      inStock: i.inStock !== false
    };
  });
}

const positive = n => typeof n === "number" && Number.isFinite(n) && n > 0;

// Remove anything unsafe or impossible, and fix common AI slips:
// - "new item: Bread" when Bread already exists → add quantity instead (keeps its price)
// - "sunil aiya" vs "Sunil aiya" → always the same customer
function cleanActions(actions, items, customers = []) {
  const ids = new Set(items.map(i => i.itemId));
  const findExisting = a => items.find(i =>
    i.itemId === slug(a.name) ||
    i.name.toLowerCase() === String(a.name).trim().toLowerCase() ||
    (a.nameSi && i.nameSi && i.nameSi === String(a.nameSi).trim()));
  // "Ravi ki" / "Raviku" / "Sunil aiyata" → the "to" ending is not part of the name
  const cleanName = name => String(name).trim()
    .replace(/\s+(ki|ku|kku|ukku|ta|te|ට|க்கு)$/iu, "").trim();
  const sameCustomer = name => {
    const n = cleanName(name);
    return customers.find(c => slug(c) === slug(n)) || n;
  };

  const out = [];
  for (const a of Array.isArray(actions) ? actions : []) {
    if (!a || !ACTION_TYPES.has(a.type)) continue;
    switch (a.type) {
      case "set_stock":
        if (ids.has(a.itemId) && typeof a.inStock === "boolean") out.push({ type: a.type, itemId: a.itemId, inStock: a.inStock });
        break;
      case "add_qty":
      case "remove_qty":
        if (ids.has(a.itemId) && positive(a.qty)) out.push(withUnit({ type: a.type, itemId: a.itemId, qty: a.qty }, a));
        break;
      case "set_qty":
        if (ids.has(a.itemId) && typeof a.qty === "number" && Number.isFinite(a.qty) && a.qty >= 0) {
          out.push(withUnit({ type: a.type, itemId: a.itemId, qty: Math.round(a.qty) }, a));
        }
        break;
      case "set_open":
        if (typeof a.open === "boolean" && !out.some(x => x.type === "set_open")) out.push({ type: a.type, open: a.open });
        break;
      case "set_price":
        if (ids.has(a.itemId) && positive(a.price)) out.push(withUnit({ type: a.type, itemId: a.itemId, price: Math.round(a.price) }, a));
        break;
      case "add_item": {
        if (typeof a.name !== "string" || !a.name.trim()) break;
        const existing = findExisting(a);
        if (existing) {
          out.push(withUnit(positive(a.qty)
            ? { type: "add_qty", itemId: existing.itemId, qty: a.qty }
            : { type: "set_stock", itemId: existing.itemId, inStock: a.inStock !== false }, a));
        } else {
          out.push({
            type: "add_item",
            name: a.name.trim().slice(0, 60),
            nameSi: typeof a.nameSi === "string" ? a.nameSi.trim().slice(0, 60) : "",
            unit: cleanUnit(a.unit),
            qty: positive(a.qty) ? a.qty : null,
            price: positive(a.price) ? Math.round(a.price) : null,
            inStock: a.inStock !== false
          });
        }
        break;
      }
      case "add_credit":
      case "add_payment":
        if (typeof a.customer === "string" && a.customer.trim() && positive(a.amount)) {
          out.push({ type: a.type, customer: sameCustomer(a.customer).slice(0, 60), amount: Math.round(a.amount),
            ...(typeof a.note === "string" && a.note.trim() ? { note: a.note.trim().slice(0, 100) } : {}) });
        }
        break;
    }
  }
  return out.slice(0, 30);
}

// The last 30 days of orders (for the business summary)
async function recentOrders(uid) {
  const col = db.collection(`shops/${uid}/orders`);
  const since = new Date(Date.now() - 31 * 86400000);
  const snap = await (col.where ? col.where("createdAt", ">=", since).get() : col.get());
  return snap.docs.map(d => d.data()).slice(-500);
}

// Owner's message looks like a QUESTION (not an update): don't try the instant parser
const QUESTION_WORDS = /\?|\b(mokakda|mokadda|monawada|monawd[ae]|kiyada|keeyada|kiyakda|kawda|kauda|kohomada|kochchara|keeyak|kiyak|what|which|who|how\s+(many|much)|best|top|sales?|income|summary|running\s+low)\b|කීයද|කීයක්|කොච්චර|මොකක්ද|මොනවද|කවුද|කොහොමද|எவ்வளவு|என்ன|யார்|எத்தனை/i;
const looksLikeQuestion = t => QUESTION_WORDS.test(String(t));
// Says a unit ("kilo", "gram", "packet"…)? The instant parser doesn't read units, so use the AI
const UNIT_WORDS = /\b(kilo|kilos|kg|kgs|gram|grams|g|liter|litre|ltr|ml|packet|pakat|pkt|bottle|botal|bothal|bundle|miti|tin|box|dozen|kaali)\b|\d\s*(kg|g|l|ml)\b|කිලෝ|ග්‍රෑම්|ලීටර්|පැකට්|බෝතල්|මිටි|கிலோ|கிராம்|லிட்டர்|பாக்கெட்/i;
const mentionsUnit = t => UNIT_WORDS.test(String(t));

// Same rules as public/js/units.js cleanUnit
const UNIT_MAP = [
  [/^(kilo|kilos|kilogram|kilograms|kgs?|කිලෝ|කිලෝ ග්‍රෑම්|கிலோ)$/i, "kg"], [/^(gram|grams|grm|gm|g|ග්‍රෑම්|கிராம்)$/i, "g"],
  [/^(liter|litre|liters|litres|ltr|l|ලීටර්|லிட்டர்)$/i, "l"], [/^(ml|milliliter|millilitre)$/i, "ml"],
  [/^(packet|packets|pakat|pkt|pack|පැකට්|பாக்கெட்)$/i, "packet"], [/^(bottle|bottles|botal|bothal|බෝතල්|பாட்டில்)$/i, "bottle"],
  [/^(pcs|pc|piece|pieces|each|kaali|කෑලි|ஒன்று)$/i, "pcs"], [/^(bundle|bundles|miti|මිටි)$/i, "bundle"],
  [/^(tin|tins|can|cans|ටින්)$/i, "tin"], [/^(box|boxes|පෙට්ටි)$/i, "box"], [/^(dozen|doz)$/i, "dozen"]
];
function cleanUnit(raw) {
  const s = String(raw ?? "").trim().replace(/\s+/g, " ").slice(0, 20);
  if (!s) return "";
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(.+)$/);
  const num = m ? m[1] : "";
  const word = (m ? m[2] : s).trim();
  for (const [re, unit] of UNIT_MAP) if (re.test(word)) return num ? `${num} ${unit}` : unit;
  return num ? `${num} ${word}` : word;
}
exports.cleanUnit = cleanUnit;
const withUnit = (action, a) => { const u = cleanUnit(a.unit); return u ? { ...action, unit: u } : action; };

// Simple limit so nobody can use up the daily Gemini quota through "Ask the kade"
const askTimes = new Map();
function tooManyAsks(shopId, perMinute = 10) {
  const now = Date.now();
  const recent = (askTimes.get(shopId) || []).filter(t => now - t < 60000);
  recent.push(now);
  askTimes.set(shopId, recent);
  return recent.length > perMinute;
}

// ---------- /api/agent : owner voice notes, bill photos, text ----------
exports.agent = onRequest(
  { secrets: [GEMINI_API_KEY, ROAR_API_KEY], memory: "512MiB", timeoutSeconds: 300, cors: true },
  async (req, res) => {
    if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });

    const uid = await getUidFromRequest(req);
    if (!uid) return res.status(401).json({ error: "Please sign in again." });

    const { kind, mimeType, data, text, forceBackup } = req.body || {};
    if (!["audio", "image", "text"].includes(kind)) {
      return res.status(400).json({ error: "kind must be audio, image or text." });
    }
    if (kind === "text" && (typeof text !== "string" || !text.trim() || text.length > 1000)) {
      return res.status(400).json({ error: "Text must be 1 to 1000 characters." });
    }
    if (kind !== "text") {
      const allowed = kind === "audio" ? ALLOWED_AUDIO : ALLOWED_IMAGE;
      if (!allowed.includes(mimeType)) return res.status(400).json({ error: `Unsupported file type: ${mimeType}` });
      if (typeof data !== "string" || !data || data.length > MAX_BASE64) {
        return res.status(400).json({ error: "File is missing or too large." });
      }
    }

    try {
      const shop = await db.doc(`shops/${uid}`).get();
      if (!shop.exists) return res.status(404).json({ error: "Create your shop first." });

      const items = await loadItems(uid);
      const nayaSnap = await db.collection(`shops/${uid}/naya`).get();
      // Every name a customer is known by (main name + other spellings), so Gemini reuses them
      const customers = [...new Set(nayaSnap.docs.flatMap(d => [d.data().name, ...(d.data().aliases || [])]))].filter(Boolean);
      // Sales, best sellers, naya, running low: so the owner can ASK about the shop
      let summary = null;
      try {
        const reqSnap = await db.collection(`shops/${uid}/requests`).get().catch(() => ({ docs: [] }));
        summary = shopSummary(items, await recentOrders(uid), nayaSnap.docs.map(d => d.data()), Date.now(), reqSnap.docs.map(d => d.data()));
      }
      catch (err) { logger.warn("summary failed", { reason: String(err.message || err) }); }

      // 1. Clear typed messages: understood instantly, no AI needed
      if (kind === "text" && !looksLikeQuestion(text) && !mentionsUnit(text)) {
        const openClose = quickOpenClose(text);
        if (openClose) return res.json(openClose);
        const quick = quickUnderstand(text, items, customers);
        if (quick) return res.json({ ...quick, actions: cleanActions(quick.actions, items, customers) });
      }

      // 2. Everything else: ask Gemini
      const parts = [{
        text: `Shop items:\n${JSON.stringify(items)}\n\nCustomers with credit: ${JSON.stringify(customers)}\n\n` +
          `Business summary:\n${summary ? JSON.stringify(summary) : "not available right now"}\n\nInput type: ${kind}`
      }];
      if (kind === "text") parts.push({ text: `Owner says: ${text.trim()}` });
      else parts.push({ inlineData: { mimeType, data } });

      const first = await callAI({ instructions: AGENT_INSTRUCTIONS, parts, schema: AGENT_SCHEMA }, { force: forceBackup === true });
      const result = first.out;
      let ai = first.ai;
      const heard = String(result.heard || "");
      let actions = cleanActions(result.actions, items, customers);
      let reply = String(result.reply || "");
      let needsClarification = Boolean(result.needsClarification);
      const question = result.question === true && !actions.length;
      if (question) return res.json({ heard, reply, needsClarification: false, actions: [], source: "ai", ai, question: true });

      // Sometimes the AI says "shall I add it?" but forgets to send the change, so the
      // owner gets no Save button. When it is NOT asking for missing information:
      //   1. if what it heard is a clear instruction, prepare it here (instant, free);
      //   2. otherwise ask the AI once more, using its own transcript.
      // A real question (needsClarification true) is always kept: we never guess.
      if (!actions.length && !needsClarification && heard) {
        const quick = quickUnderstand(heard, items, customers);
        const fixed = quick ? cleanActions(quick.actions, items, customers) : [];
        if (fixed.length) {
          actions = fixed;
          reply = quick.reply;
        } else {
          const second = await callAI({
            instructions: AGENT_INSTRUCTIONS,
            parts: [
              parts[0],
              { text: `Owner says: ${heard}\n\nYour last answer asked the owner to confirm but had NO actions, so the owner had no Save button. Return the actions now. If information is really missing, set needsClarification to true and ask.` }
            ],
            schema: AGENT_SCHEMA
          }, { force: ai === "roar" });
          const again = second.out;
          ai = second.ai;
          actions = cleanActions(again.actions, items, customers);
          needsClarification = Boolean(again.needsClarification);
          reply = String(again.reply || reply);
        }
      }

      return res.json({ heard, reply, needsClarification, actions, source: "ai", ai });
    } catch (err) {
      logger.error("agent failed", err);
      return res.status(500).json({ error: friendlyError(err) });
    }
  }
);

// ---------- /api/nayaReminder : AI writes a polite WhatsApp reminder ----------
// body: { customerId, lang: "si" | "ta" | "en" }  → { message, owes, ai }
const LANGS = ["si", "ta", "en"];
const money = n => "Rs. " + Math.round(n).toLocaleString("en-US");
function reminderTemplate(lang, name, owes, shopName) {
  if (lang === "ta") return `வணக்கம் ${name}, ${shopName} கடையில் உங்கள் கடன் ${money(owes)} இன்னும் உள்ளது. அடுத்த முறை வரும்போது செலுத்த முடிந்தால் நன்றி 🙏 - ${shopName}`;
  if (lang === "en") return `Hello ${name}, a friendly reminder that ${money(owes)} is still due on your account at ${shopName}. Please settle it on your next visit. Thank you 🙏 - ${shopName}`;
  return `ආයුබෝවන් ${name}, ${shopName} කඩේ ඔයාගේ නය ${money(owes)}ක් තවම ඉතුරුයි. ඊළඟ පාර එනකොට ගෙවන්න පුළුවන් නම් ගොඩක් ස්තූතියි 🙏 - ${shopName}`;
}
exports.nayaReminder = onRequest(
  { secrets: [GEMINI_API_KEY, ROAR_API_KEY], memory: "256MiB", timeoutSeconds: 120, cors: true },
  async (req, res) => {
    if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });
    const uid = await getUidFromRequest(req);
    if (!uid) return res.status(401).json({ error: "Please sign in again." });
    const { customerId } = req.body || {};
    const lang = LANGS.includes(req.body?.lang) ? req.body.lang : "si";
    if (typeof customerId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(customerId)) {
      return res.status(400).json({ error: "Unknown customer." });
    }
    try {
      const [shop, cust] = await Promise.all([db.doc(`shops/${uid}`).get(), db.doc(`shops/${uid}/naya/${customerId}`).get()]);
      if (!shop.exists) return res.status(404).json({ error: "Create your shop first." });
      if (!cust.exists) return res.status(404).json({ error: "Unknown customer." });
      const c = cust.data();
      const owes = balanceOf(c);
      if (!(owes > 0)) return res.status(400).json({ error: `${c.name} doesn't owe anything.` });
      const shopName = String(shop.data().name || "our shop").slice(0, 60);
      const name = String(c.name || "").slice(0, 60);
      if (tooManyAsks("rem:" + uid, 8)) return res.json({ message: reminderTemplate(lang, name, owes, shopName), owes, ai: null });

      let message = "", ai = null;
      try {
        const r = await callAI({
          instructions: REMINDER_INSTRUCTIONS,
          parts: [{ text: `Language: ${lang}\nCustomer name: ${name}\nAmount owed: ${money(owes)}\nShop name: ${shopName}` }],
          schema: REMINDER_SCHEMA
        }, { level: "low" });
        message = String(r.out?.message || "").trim().slice(0, 600);
        ai = r.ai;
      } catch (err) {
        logger.warn("reminder AI failed, using the template", { reason: String(err.message || err).slice(0, 200) });
      }
      // Safety: the message must show the right amount and nothing odd (links)
      const amountOk = message.replace(/[,\s]/g, "").includes(String(Math.round(owes)));
      if (!message || !amountOk || /https?:|www\./i.test(message)) { message = reminderTemplate(lang, name, owes, shopName); ai = null; }
      return res.json({ message, owes, ai });
    } catch (err) {
      logger.error("nayaReminder failed", err);
      return res.status(500).json({ error: "Could not write the reminder. Please try again." });
    }
  }
);

// ---------- /api/shopper : customer voice search + smart shopping list ----------
// body: { kind: "text" | "audio", text?, mimeType?, data? }
//   → { heard, query, items: [{ name, local, qty, unit }], ai }
// Public (customers don't sign in), so: short input, small voice notes, and a limit per person.
const MAX_SHOPPER_AUDIO = 2 * 1024 * 1024;     // base64 of about 45 s of 16 kHz speech
const UNITS = ["kg", "g", "l", "ml", "pcs"];
function cleanShopper(r) {
  const items = (Array.isArray(r?.items) ? r.items : []).slice(0, 20).map(i => ({
    name: String(i?.name || "").trim().toLowerCase().slice(0, 40),
    local: typeof i?.local === "string" && i.local.trim() ? i.local.trim().slice(0, 40) : null,
    qty: Number(i?.qty) > 0 && Number(i.qty) <= 1000 ? Math.round(Number(i.qty) * 100) / 100 : null,
    unit: UNITS.includes(i?.unit) ? i.unit : null
  })).filter(i => i.name);
  return { heard: String(r?.heard || "").slice(0, 300), query: String(r?.query || items[0]?.name || "").trim().slice(0, 40), items };
}
// Typed list without AI (backup): "sini 2kg, pan 1, parippu 500g"
function splitList(text) {
  const items = String(text).split(/[,\n;]+| and | saha | ha /i).map(p => p.trim()).filter(Boolean).slice(0, 20).map(p => {
    const m = p.match(/(\d+(?:\.\d+)?)\s*(kg|kilo|g|gram|l|litre|liter|ml|pcs)?/i);
    const unit = m && m[2] ? ({ kilo: "kg", gram: "g", litre: "l", liter: "l" }[m[2].toLowerCase()] || m[2].toLowerCase()) : null;
    const name = p.replace(/(\d+(?:\.\d+)?)\s*(kg|kilo|g|gram|l|litre|liter|ml|pcs)?/i, " ").replace(/\s+/g, " ").trim().toLowerCase();
    return { name: name.slice(0, 40), local: name.slice(0, 40) || null, qty: m ? Number(m[1]) : null, unit: UNITS.includes(unit) ? unit : null };
  }).filter(i => i.name);
  return { heard: String(text).slice(0, 300), query: items[0]?.name || "", items };
}
exports.shopper = onRequest(
  { secrets: [GEMINI_API_KEY, ROAR_API_KEY], memory: "256MiB", timeoutSeconds: 120, cors: true },
  async (req, res) => {
    if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });
    const { kind, text, mimeType, data } = req.body || {};
    if (kind === "text") {
      if (typeof text !== "string" || !text.trim() || text.length > 400) return res.status(400).json({ error: "Type your list (up to 400 characters)." });
    } else if (kind === "audio") {
      if (!ALLOWED_AUDIO.includes(mimeType)) return res.status(400).json({ error: `Unsupported file type: ${mimeType}` });
      if (typeof data !== "string" || !data || data.length > MAX_SHOPPER_AUDIO) return res.status(400).json({ error: "The voice note is too long. Please keep it under 30 seconds." });
    } else {
      return res.status(400).json({ error: "kind must be text or audio." });
    }
    const who = String(req.ip || req.get?.("x-forwarded-for") || "anon").split(",")[0];
    if (tooManyAsks("shopper:" + who, 8)) {
      if (kind === "text") return res.json({ ...splitList(text), ai: null });
      return res.status(429).json({ error: "Too many voice searches right now. Please try again in a minute." });
    }
    try {
      const parts = kind === "text" ? [{ text: `Customer typed: ${text.trim()}` }] : [{ text: "Customer voice note:" }, { inlineData: { mimeType, data } }];
      const r = await callAI({ instructions: SHOPPER_INSTRUCTIONS, parts, schema: SHOPPER_SCHEMA }, { level: "low" });
      const out = cleanShopper(r.out);
      if (kind === "text" && !out.items.length) return res.json({ ...splitList(text), ai: null });
      return res.json({ ...out, ai: r.ai });
    } catch (err) {
      logger.warn("shopper AI failed", { reason: String(err.message || err).slice(0, 200) });
      if (kind === "text") return res.json({ ...splitList(text), ai: null });   // typed lists still work
      return res.status(500).json({ error: friendlyError(err) });
    }
  }
);

// ---------- /api/requestItem : customers ask shops to stock an item ----------
// body: { shopIds: [up to 5], item: "kiri piti", how: "once" | "weekly" | "monthly" | null }
// → { item, sent, shops }. Stored as counts only, in shops/{id}/requests/{key}:
//   { name, local, count, once, weekly, monthly, dates: [ms], who: [hash], firstAt, lastAt }
// "who" holds one-way hashes (person + day), so the same person isn't counted twice a day.
const crypto = require("crypto");
const HOW = ["once", "weekly", "monthly"];
const reqKey = name => name.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "item";
exports.requestItem = onRequest(
  { secrets: [GEMINI_API_KEY, ROAR_API_KEY], memory: "256MiB", timeoutSeconds: 60, cors: true },
  async (req, res) => {
    if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });
    const { shopIds, item } = req.body || {};
    const how = HOW.includes(req.body?.how) ? req.body.how : "once";
    if (typeof item !== "string" || item.trim().length < 2 || item.length > 60) return res.status(400).json({ error: "Type the item you want (2 to 60 letters)." });
    if (!Array.isArray(shopIds) || !shopIds.length || shopIds.length > 5 || !shopIds.every(validShopId)) return res.status(400).json({ error: "Choose up to 5 shops." });
    const who = String(req.ip || req.get?.("x-forwarded-for") || "anon").split(",")[0];
    if (tooManyAsks("req:" + who, 5)) return res.status(429).json({ error: "You've sent a lot of requests. Please try again in a minute." });

    try {
      // Same item, any language → one name ("kiri piti", "කිරි පිටි" → "milk powder")
      let name = item.trim().toLowerCase(), local = item.trim();
      try {
        const r = await callAI({ instructions: SHOPPER_INSTRUCTIONS, parts: [{ text: `Customer typed: ${item.trim()}` }], schema: SHOPPER_SCHEMA }, { level: "low" });
        const first = cleanShopper(r.out).items[0];
        if (first?.name) { name = first.name; local = first.local || item.trim(); }
      } catch (err) {
        logger.warn("requestItem: AI name failed, using the typed words", { reason: String(err.message || err).slice(0, 200) });
      }
      const key = reqKey(name);
      const day = new Date().toISOString().slice(0, 10);
      const now = Date.now();
      const sentTo = [];
      for (const shopId of [...new Set(shopIds)]) {
        const shop = await db.doc(`shops/${shopId}`).get();
        if (!shop.exists || shop.data().hidden) continue;
        const ref = db.doc(`shops/${shopId}/requests/${key}`);
        const snap = await ref.get();
        const old = snap.exists ? snap.data() : { name, local, count: 0, once: 0, weekly: 0, monthly: 0, dates: [], who: [], firstAt: now };
        const hash = crypto.createHash("sha256").update(`${who}|${day}|${shopId}|${key}`).digest("hex").slice(0, 16);
        if (!(old.who || []).includes(hash)) {
          await ref.set({
            ...old, name: old.name || name, local: old.local || local,
            count: (old.count || 0) + 1, [how]: (old[how] || 0) + 1,
            dates: [...(old.dates || []), now].slice(-60), who: [...(old.who || []), hash].slice(-200),
            lastAt: now
          });
        }
        sentTo.push(shop.data().name || "a shop");    // a repeat today still says "sent"
      }
      if (!sentTo.length) return res.status(404).json({ error: "Those shops aren't on AI kade any more." });
      return res.json({ item: local && local.toLowerCase() !== name ? `${name} (${local})` : name, sent: sentTo.length, shops: sentTo });
    } catch (err) {
      logger.error("requestItem failed", err);
      return res.status(500).json({ error: "Could not send your request. Please try again." });
    }
  }
);

// ---------- /api/ask : customer questions on the shop page ----------
exports.ask = onRequest(
  { secrets: [GEMINI_API_KEY, ROAR_API_KEY], memory: "256MiB", timeoutSeconds: 300, cors: true },
  async (req, res) => {
    if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });

    const { shopId, question } = req.body || {};
    if (typeof shopId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(shopId)) {
      return res.status(400).json({ error: "Unknown shop." });
    }
    if (typeof question !== "string" || !question.trim() || question.length > 300) {
      return res.status(400).json({ error: "Ask a short question (up to 300 characters)." });
    }

    try {
      const shop = await db.doc(`shops/${shopId}`).get();
      if (!shop.exists) return res.status(404).json({ error: "Unknown shop." });

      const items = await loadItems(shopId);

      // Simple questions are answered instantly from the stock list (no AI)
      let result = quickAsk(question, items);
      if (!result) {
        if (tooManyAsks(shopId)) {
          return res.status(429).json({ error: "Too many questions right now. Please try again in a minute." });
        }
        result = (await callAI({
          instructions: ASK_INSTRUCTIONS,
          parts: [{ text: `Shop items:\n${JSON.stringify(items)}\n\nCustomer asks: ${question.trim()}` }],
          schema: ASK_SCHEMA
        })).out;
      }

      // Missed sale: log it so the owner gets a restock tip
      if ((result.status === "out_of_stock" || result.status === "not_sold") && result.itemName) {
        await db.collection(`shops/${shopId}/demandLog`).add({
          item: String(result.itemName).slice(0, 80),
          status: result.status,
          question: question.trim().slice(0, 300),
          askedAt: admin.firestore.FieldValue.serverTimestamp()
        });
      }

      return res.json({ reply: String(result.reply || ""), status: result.status });
    } catch (err) {
      logger.error("ask failed", err);
      return res.status(500).json({ error: friendlyError(err) });
    }
  }
);

// ---------- placeOrder : customer checkout (cash on delivery) ----------
// Limit per phone network address, so one person can't flood a shop with orders
const orderTimes = new Map();
function tooManyOrders(ip, max = 6, minutes = 10) {
  const now = Date.now();
  const recent = (orderTimes.get(ip) || []).filter(t => now - t < minutes * 60000);
  recent.push(now);
  orderTimes.set(ip, recent);
  return recent.length > max;
}

const validShopId = id => typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id);
const validOrderId = id => typeof id === "string" && /^[A-Za-z0-9]{15,40}$/.test(id);

// Signed-in customer (optional). Returns the user id, or null for a guest / bad token.
async function customerUid(req) {
  const m = String((req.get && req.get("Authorization")) || "").match(/^Bearer (.+)$/);
  if (!m) return null;
  try { return (await admin.auth().verifyIdToken(m[1])).uid; } catch { return null; }
}

// The customer's own list of orders: customers/{uid}/orders/{orderId} (backend writes only)
function saveToAccount(uid, shopId, orderId, order, shop) {
  return db.doc(`customers/${uid}/orders/${orderId}`).set({
    shopId, orderId, code: order.code, total: order.total, shopName: shop.name || "",
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });
}

exports.placeOrder = onRequest(
  { secrets: [PAYHERE_MERCHANT_SECRET], memory: "256MiB", timeoutSeconds: 60, cors: true },
  async (req, res) => {
    if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });
    const body = req.body || {};
    if (!validShopId(body.shopId)) return res.status(400).json({ error: "Unknown shop." });
    if (tooManyOrders(req.ip || "unknown")) {
      return res.status(429).json({ error: "Too many orders from this phone. Please wait a few minutes or call the shop." });
    }
    try {
      const shopSnap = await db.doc(`shops/${body.shopId}`).get();
      if (!shopSnap.exists) return res.status(404).json({ error: "This shop does not exist." });
      const shop = shopSnap.data();
      const items = await loadItems(body.shopId);
      const result = checkOrder(body, shop, items);
      if (result.error) return res.status(400).json({ error: result.error });

      const now = admin.firestore.FieldValue.serverTimestamp();
      const ref = db.collection(`shops/${body.shopId}/orders`).doc();
      const order = { ...result.order, createdAt: now, updatedAt: now };
      const uid = await customerUid(req);          // signed in → keep it in their account too
      if (uid) order.customerUid = uid;
      if (order.payment === "payhere") {
        // PayHere only sends back the order id, so remember which shop it belongs to
        await db.doc(`payments/${ref.id}`).set({ shopId: body.shopId, createdAt: now });
      }
      await ref.set(order);
      if (uid) await saveToAccount(uid, body.shopId, ref.id, order, shop).catch(err => logger.error("saveToAccount failed", err));

      const answer = { orderId: ref.id, code: order.code, total: order.total, saved: !!uid };
      if (order.payment === "payhere") answer.payhere = checkoutFields(ref.id, body.shopId, order, shop, payhereConfig());
      return res.json(answer);
    } catch (err) {
      logger.error("placeOrder failed", err);
      return res.status(500).json({ error: "Could not place the order. Please try again." });
    }
  }
);

function payhereConfig() {
  return {
    merchantId: PAYHERE_MERCHANT_ID.value(),
    secret: PAYHERE_MERCHANT_SECRET.value(),
    sandbox: PAYHERE_SANDBOX.value() !== "false",
    siteUrl: SITE_URL.value().replace(/\/$/, ""),
    notifyUrl: `https://us-central1-${process.env.GCLOUD_PROJECT || "ai-kade"}.cloudfunctions.net/payhereNotify`
  };
}

// ---------- payOrder : try paying an online order again ----------
exports.payOrder = onRequest(
  { secrets: [PAYHERE_MERCHANT_SECRET], memory: "256MiB", timeoutSeconds: 30, cors: true },
  async (req, res) => {
    if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });
    const { shopId, orderId } = req.body || {};
    if (!validShopId(shopId) || typeof orderId !== "string" || !/^[A-Za-z0-9]{15,40}$/.test(orderId)) {
      return res.status(400).json({ error: "This order link is not valid." });
    }
    try {
      const [orderSnap, shopSnap] = await Promise.all([db.doc(`shops/${shopId}/orders/${orderId}`).get(), db.doc(`shops/${shopId}`).get()]);
      if (!orderSnap.exists) return res.status(404).json({ error: "Order not found." });
      const order = orderSnap.data();
      if (order.payment !== "payhere" || order.status !== "awaiting_payment") return res.status(400).json({ error: "This order doesn't need payment." });
      return res.json({ payhere: checkoutFields(orderId, shopId, order, shopSnap.data() || {}, payhereConfig()) });
    } catch (err) {
      logger.error("payOrder failed", err);
      return res.status(500).json({ error: "Could not start the payment. Please try again." });
    }
  }
);

// ---------- payhereNotify : PayHere tells us the payment result ----------
// Server to server. Only a correct md5sig with status 2 marks the order paid.
exports.payhereNotify = onRequest(
  { secrets: [PAYHERE_MERCHANT_SECRET], memory: "256MiB", timeoutSeconds: 30 },
  async (req, res) => {
    if (req.method !== "POST") return res.status(405).send("POST only");
    const b = req.body || {};
    try {
      if (typeof b.order_id !== "string" || !/^[A-Za-z0-9]{15,40}$/.test(b.order_id)) return res.status(400).send("bad order");
      const link = await db.doc(`payments/${b.order_id}`).get();
      if (!link.exists) return res.status(404).send("unknown order");
      const ref = db.doc(`shops/${link.data().shopId}/orders/${b.order_id}`);
      const snap = await ref.get();
      const check = checkNotify(b, snap.exists ? snap.data() : null, payhereConfig());
      if (!check.ok) {
        logger.warn("PayHere notify refused", { why: check.why, orderId: b.order_id });
        return res.status(400).send(check.why);
      }
      const order = snap.data();
      const now = admin.firestore.FieldValue.serverTimestamp();
      if (check.result === "paid") {
        if (order.status === "awaiting_payment") {
          await ref.update({ paid: true, status: "new", paymentStatus: "paid", paymentId: check.paymentId, paymentMethod: check.method, paidAt: now, updatedAt: now });
        }
      } else if (order.status === "awaiting_payment") {
        await ref.update({ paymentStatus: check.result, updatedAt: now });
      }
      return res.status(200).send("ok");
    } catch (err) {
      logger.error("payhereNotify failed", err);
      return res.status(500).send("error");
    }
  }
);

// ---------- getOrder : the customer's receipt + live status ----------
exports.getOrder = onRequest(
  { memory: "256MiB", timeoutSeconds: 30, cors: true },
  async (req, res) => {
    if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });
    const { shopId, orderId } = req.body || {};
    if (!validShopId(shopId) || typeof orderId !== "string" || !/^[A-Za-z0-9]{15,40}$/.test(orderId)) {
      return res.status(400).json({ error: "This receipt link is not valid." });
    }
    try {
      const [orderSnap, shopSnap] = await Promise.all([
        db.doc(`shops/${shopId}/orders/${orderId}`).get(),
        db.doc(`shops/${shopId}`).get()
      ]);
      if (!orderSnap.exists) return res.status(404).json({ error: "Order not found. Check the link." });
      return res.json(receipt(orderId, orderSnap.data(), shopSnap.exists ? shopSnap.data() : {}));
    } catch (err) {
      logger.error("getOrder failed", err);
      return res.status(500).json({ error: "Could not load the order. Please try again." });
    }
  }
);

// ---------- myOrders : a signed-in customer's orders, on any phone ----------
// body.claim: orders made on this phone before signing in [{ shopId, orderId }].
// Each is added to the account if it isn't in someone else's account already.
const MAX_CLAIM = 20, MAX_LIST = 30;
exports.myOrders = onRequest(
  { memory: "256MiB", timeoutSeconds: 30, cors: true },
  async (req, res) => {
    if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });
    const uid = await customerUid(req);
    if (!uid) return res.status(401).json({ error: "Please sign in again." });
    try {
      const claim = Array.isArray(req.body?.claim) ? req.body.claim.slice(0, MAX_CLAIM) : [];
      let claimed = 0;
      for (const c of claim) {
        if (!c || !validShopId(c.shopId) || !validOrderId(c.orderId)) continue;
        const ref = db.doc(`shops/${c.shopId}/orders/${c.orderId}`);
        const snap = await ref.get();
        if (!snap.exists) continue;
        const order = snap.data();
        if (order.customerUid && order.customerUid !== uid) continue;   // someone else's
        if (!order.customerUid) await ref.update({ customerUid: uid });
        const shop = (await db.doc(`shops/${c.shopId}`).get()).data() || {};
        await saveToAccount(uid, c.shopId, c.orderId, order, shop);
        claimed++;
      }

      const list = (await db.collection(`customers/${uid}/orders`).get()).docs.map(d => d.data())
        .sort((a, b) => millis(b.createdAt) - millis(a.createdAt)).slice(0, MAX_LIST);
      const orders = (await Promise.all(list.map(async o => {
        const snap = await db.doc(`shops/${o.shopId}/orders/${o.orderId}`).get();
        if (!snap.exists) return null;                                  // shop deleted it
        const order = snap.data();
        if (order.customerUid !== uid) return null;
        const r = receipt(o.orderId, order, { name: o.shopName });
        return { shopId: o.shopId, orderId: o.orderId, code: r.code, shopName: o.shopName, status: r.status,
          paid: r.paid, total: r.total, createdAt: r.createdAt,
          lines: (order.lines || []).map(l => ({ itemId: l.itemId, name: l.name, qty: l.qty })) };
      }))).filter(Boolean);
      return res.json({ orders, claimed });
    } catch (err) {
      logger.error("myOrders failed", err);
      return res.status(500).json({ error: "Could not load your orders. Please try again." });
    }
  }
);
const millis = t => (t && t.toMillis ? t.toMillis() : t && t.toDate ? t.toDate().getTime() : 0);

// ---------- onNewOrder : phone alert to the owner ----------
// Runs by itself when placeOrder saves an order. Online (PayHere) orders that
// are still waiting for payment are skipped; they alert when payment succeeds.
async function alertOwner(shopId, orderId, order) {
  const devices = await db.collection(`shops/${shopId}/devices`).get();
  const tokens = devices.docs.map(d => d.data().token).filter(t => typeof t === "string" && t);
  if (!tokens.length) return 0;
  const { sent, dead } = await sendAlert(admin.messaging(), tokens, orderAlert(shopId, orderId, order));
  // forget phones that uninstalled or turned alerts off
  await Promise.all(devices.docs.filter(d => dead.includes(d.data().token)).map(d => d.ref.delete()));
  return sent;
}
exports.alertOwner = alertOwner;

// Firestore triggers must run in the same place as the database (asia-south1, Mumbai)
const FIRESTORE_REGION = "asia-south1";

const links = (shopId, orderId) => {
  const site = SITE_URL.value().replace(/\/$/, "");
  return { owner: `${site}/owner.html#orders`, receipt: `${site}/order.html?shop=${encodeURIComponent(shopId)}&order=${encodeURIComponent(orderId)}` };
};
const mailConfig = () => ({ user: GMAIL_USER.value(), pass: GMAIL_APP_PASSWORD.value() });

// New order the owner should act on: phone alert + email to owner + receipt to customer
async function announceOrder(shopId, orderId, order) {
  const shop = (await db.doc(`shops/${shopId}`).get()).data() || {};
  const l = links(shopId, orderId);
  const jobs = [
    alertOwner(shopId, orderId, order),
    mail.sendMail(mailConfig(), shop.orderEmail, mail.ownerNewOrder(order, shop, l), order.customer?.email),
    mail.sendMail(mailConfig(), order.customer?.email, mail.customerReceipt(order, shop, l), shop.orderEmail)
  ];
  const results = await Promise.allSettled(jobs);
  results.forEach(r => r.status === "rejected" && logger.error("order message failed", r.reason));
}
exports.announceOrder = announceOrder;

exports.onNewOrder = onDocumentCreated(
  { document: "shops/{shopId}/orders/{orderId}", region: FIRESTORE_REGION, memory: "256MiB", secrets: [GMAIL_APP_PASSWORD] },
  async event => {
    const order = event.data?.data();
    if (!order || order.status !== "new") return;      // online orders wait for payment
    await announceOrder(event.params.shopId, event.params.orderId, order);
  }
);

// Paid online → announce. Accepted / ready / cancelled → email the customer.
exports.onOrderUpdated = onDocumentUpdated(
  { document: "shops/{shopId}/orders/{orderId}", region: FIRESTORE_REGION, memory: "256MiB", secrets: [GMAIL_APP_PASSWORD] },
  async event => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!before || !after || before.status === after.status) return;
    const { shopId, orderId } = event.params;
    if (before.status === "awaiting_payment" && after.status === "new") return announceOrder(shopId, orderId, after);
    if (!["accepted", "ready", "cancelled"].includes(after.status)) return;
    try {
      const shop = (await db.doc(`shops/${shopId}`).get()).data() || {};
      await mail.sendMail(mailConfig(), after.customer?.email, mail.customerStatus(after, shop, links(shopId, orderId)), shop.orderEmail);
    } catch (err) {
      logger.error("status email failed", err);
    }
  }
);

// ---------- deleteShop : the owner removes their shop for good ----------
// The owner must type the shop name. Deletes the shop and everything under it.
exports.deleteShop = onRequest(
  { memory: "256MiB", timeoutSeconds: 120, cors: true },
  async (req, res) => {
    if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });
    const uid = await getUidFromRequest(req);
    if (!uid) return res.status(401).json({ error: "Please sign in again." });
    try {
      const ref = db.doc(`shops/${uid}`);
      const snap = await ref.get();
      if (!snap.exists) return res.status(404).json({ error: "You have no shop to delete." });
      const name = String(snap.data().name || "").trim().toLowerCase();
      const typed = String((req.body || {}).confirm || "").trim().toLowerCase();
      if (!typed || typed !== name) return res.status(400).json({ error: "The shop name you typed doesn't match." });
      await db.recursiveDelete(ref);                       // shop + items, naya, orders, devices, demandLog
      const pays = await db.collection("payments").where("shopId", "==", uid).get();
      await Promise.all(pays.docs.map(d => d.ref.delete()));
      return res.json({ deleted: true });
    } catch (err) {
      logger.error("deleteShop failed", err);
      return res.status(500).json({ error: "Could not delete the shop. Please try again." });
    }
  }
);

// ---------- item photos: Open Food Facts + Wikimedia Commons, Gemini picks ----------
// Only when the owner asks (Find photo / Another photo / Find photos for all).
// Saving an item never adds a photo by itself. The same search ("samba rice")
// is shared by every shop through photoCache, so Gemini checks each kind once.
const photoKeyId = q => q.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "x";
const geminiPick = async req => (await callAI(req, { level: "low" })).out;

async function autoPhoto(item, q, skip = []) {
  const cacheRef = db.doc(`photoCache/${photoKeyId(q)}`);
  if (!skip.length) {
    const cached = await cacheRef.get();
    if (cached.exists) {
      const c = cached.data();
      const fresh = c.at?.toDate ? Date.now() - c.at.toDate().getTime() < 7 * 864e5 : true;
      if (c.photo || fresh) return c.photo || null;     // known photo, or recently found nothing
    }
  }
  const { photo } = await findPhoto(item, { pick: geminiPick, skip });
  if (!skip.length) await cacheRef.set({ q, photo: photo || null, at: admin.firestore.FieldValue.serverTimestamp() });
  return photo || null;
}
exports.autoPhoto = autoPhoto;

// Owner buttons in the Stock tab:
//   { action: "another", itemId }  another photo for this item
//   { action: "find", itemId }     look again (after removing, or none found)
//   { action: "all" }              find photos for every item that has none
exports.itemPhoto = onRequest(
  { secrets: [GEMINI_API_KEY, ROAR_API_KEY], memory: "256MiB", timeoutSeconds: 300, cors: true },
  async (req, res) => {
    if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });
    const uid = await getUidFromRequest(req);
    if (!uid) return res.status(401).json({ error: "Please sign in again." });
    const { action, itemId } = req.body || {};
    try {
      if (action === "all") {
        const snap = await db.collection(`shops/${uid}/items`).get();
        const todo = snap.docs.filter(d => !d.data().photo && d.data().photoBy !== "owner").slice(0, 40);
        const started = Date.now();
        let found = 0, done = 0;
        for (const d of todo) {
          if (Date.now() - started > 240000) break;          // stay inside the time limit
          const item = d.data();
          const q = photoQuery(item);
          if (!q) continue;
          const photo = await autoPhoto(item, q).catch(() => null);
          await d.ref.update({ photo, photoKey: q, photoBy: photo ? "auto" : "none" });
          done++; if (photo) found++;
        }
        return res.json({ done, found, left: todo.length - done });
      }
      if (typeof itemId !== "string" || !itemId || itemId.includes("/") || itemId.length > 150) return res.status(400).json({ error: "Unknown item." });
      const ref = db.doc(`shops/${uid}/items/${itemId}`);
      const snap = await ref.get();
      if (!snap.exists) return res.status(404).json({ error: "Item not found." });
      const item = snap.data();
      const q = photoQuery(item);
      if (!q) return res.status(400).json({ error: "This item needs an English name to find a photo." });
      if (action === "another" || action === "find") {
        const skip = action === "another" ? [item.photo?.url, ...(item.photoSkip || [])].filter(Boolean).slice(-10) : [];
        const photo = action === "another" ? await autoPhoto(item, q, skip.length ? skip : ["-"]) : await autoPhoto(item, q, ["-"]);
        if (!photo) return res.json({ found: false });
        await ref.update({ photo, photoKey: q, photoBy: "auto", photoSkip: skip });
        return res.json({ found: true, photo });
      }
      return res.status(400).json({ error: "Unknown action." });
    } catch (err) {
      logger.error("itemPhoto failed", err);
      return res.status(500).json({ error: "Could not find a photo right now. Please try again." });
    }
  }
);
