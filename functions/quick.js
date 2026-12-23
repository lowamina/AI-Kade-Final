// =====================================================
// AI kade - instant understanding for common typed messages
//
// Handles simple, clear messages straight away, with no AI and no waiting:
//   "pan iwarai"                 → Bread out of stock
//   "bithtara 30k awa"           → Eggs +30
//   "sini 300 karanna"           → Sugar price Rs. 300
//   "sunil aiyata 500k naya"     → Sunil aiya took Rs. 500 on credit
//   "nimal mama 250k gewwa"      → Nimal mama paid Rs. 250
//   "pan 5k wikununa"            → Bread −5 (sold)
//   "பால் packet 10 வந்துச்சு"     → Milk packet +10 (Tamil)
//
// If ANY part of the message is unclear, it returns null and the message
// goes to Gemini instead. It never guesses.
// =====================================================

const { ITEM_WORDS, ACTION_WORDS } = require("./words");

// Same as the website's slug(): "Sunil aiya" → "sunil-aiya"
function slug(text) {
  const s = String(text).toLowerCase().trim()
    .replace(/\s+/g, "-")
    .replace(/[^\p{L}\p{M}\p{N}-]/gu, "")
    .slice(0, 60);
  return s || "id-" + Date.now().toString(36);
}

function normalise(text) {
  return " " + String(text).toLowerCase()
    .replace(/[“”"'`’]/g, " ")
    .replace(/(\d)\s*(k|ක්|ක|ak)(?=\s|$)/g, "$1 ")   // "30k" / "30ක්" → "30" (Sinhala suffix, not thousands)
    .replace(/(^|\s)(rupiyal|rupiyala|rupees|rupee|rs|ru|රුපියල්|රු|ரூபாய்|ரூ)(?=\s|$)/gu, " ")   // "rupiyal 500" → "500"
    .replace(/\s+/g, " ")
    .trim() + " ";
}

// Words for "goods / things": a number next to them is a count, not rupees
const GOODS_WORDS = ["badu", "baduth", "badu tika", "බඩු", "saaman", "saamaan", "சாமான்", "items", "goods"];

const has = (clause, phrase) => clause.includes(" " + phrase.toLowerCase() + " ");

function splitClauses(text) {
  return String(text)
    .split(/[,\n;!?،]|(?<!\d)\.(?!\d)|\s+(?:saha|සහ|and|um|மற்றும்)\s+/i)
    .map(s => s.trim())
    .filter(Boolean);
}

function actionsIn(clause) {
  return Object.keys(ACTION_WORDS).filter(type => ACTION_WORDS[type].some(w => has(clause, w)));
}

function numbersIn(clause) {
  return (clause.match(/\d+(?:\.\d+)?/g) || []).map(Number);
}

// Which item is this clause about? Prefers items in the shop's list.
function findItem(clause, items) {
  let best = null;   // { length, item?, newName? }
  const consider = (phrase, result) => {
    if (!phrase || !has(clause, phrase)) return;
    const len = phrase.length;
    if (!best || len > best.length) best = { length: len, ...result, tie: false };
    else if (len === best.length && (best.item?.itemId !== result.item?.itemId || best.newName !== result.newName)) best.tie = true;
  };

  for (const item of items) {
    const known = Object.keys(ITEM_WORDS).find(k => k.toLowerCase() === String(item.name).toLowerCase());
    const phrases = [item.name, item.nameSi, ...(known ? ITEM_WORDS[known] : [])];
    phrases.forEach(p => consider(p, { item }));
  }
  if (!best) {
    for (const [name, words] of Object.entries(ITEM_WORDS)) {
      words.forEach(w => consider(w, { newName: name, nameSi: words.find(x => /[඀-෿]/.test(x)) || "" }));
    }
  }
  if (!best || best.tie) return null;
  return best;
}

// "sunil aiyata 500 naya" → "Sunil aiya"
function customerIn(clause, customers) {
  const beforeNumber = clause.trim().split(/\d/)[0].trim();
  if (!beforeNumber) return null;
  const words = beforeNumber.split(" ").filter(w =>
    !Object.values(ACTION_WORDS).flat().some(a => a.toLowerCase() === w));
  if (!words.length) return null;
  const last = words.length - 1;
  words[last] = words[last].replace(/(ukku|kku|ku|ta|ට|ge|gen|க்கு|கு)$/u, "") || words[last];
  const name = words.join(" ").trim();
  if (!name || name.length > 40) return null;

  const existing = customers.find(c => slug(c) === slug(name));
  if (existing) return existing;
  return /^[a-z]/.test(name) ? name[0].toUpperCase() + name.slice(1) : name;
}

function label(found) {
  return found.item ? (found.item.nameSi || found.item.name) : found.newName;
}

/**
 * Try to understand a typed owner message instantly.
 * @param {string} text       what the owner typed
 * @param {Array}  items      [{ itemId, name, nameSi, inStock, ... }]
 * @param {Array}  customers  ["Sunil aiya", ...]
 * @returns {object|null}     { heard, reply, needsClarification, actions, source } or null
 */
function quickUnderstand(text, items, customers = []) {
  // "Rs. 500" / "රු. 500": drop the short form so its dot doesn't split the sentence
  const clauses = splitClauses(String(text).replace(/(^|\s)(rs|ru|රු|ரூ)\.\s*(?=\d)/giu, "$1"));
  if (!clauses.length || clauses.length > 8) return null;

  const actions = [];
  const said = [];

  for (const raw of clauses) {
    const clause = normalise(raw);
    const types = actionsIn(clause);
    const nums = numbersIn(clause);
    if (types.length !== 1 || nums.length > 1) return null;      // unclear → let Gemini handle it
    const type = types[0];
    const n = nums[0];

    if (type === "credit" || type === "paid") {
      if (!(n > 0)) return null;
      // "Samantha 10k badu nayata" = 10 GOODS on credit, not Rs. 10. The amount is
      // unclear, so let the AI ask. Same if an item is named ("sini 2k nayata").
      if (GOODS_WORDS.some(w => has(clause, w)) || findItem(clause, items)) return null;
      const customer = customerIn(clause, customers);
      if (!customer) return null;
      const amount = Math.round(n);
      actions.push({ type: type === "credit" ? "add_credit" : "add_payment", customer, amount });
      said.push(type === "credit" ? `Naya: ${customer} took Rs. ${amount}` : `Naya: ${customer} paid Rs. ${amount}`);
      continue;
    }

    const found = findItem(clause, items);
    if (!found) return null;

    if (type === "out") {
      if (!found.item || nums.length) return null;
      actions.push({ type: "set_stock", itemId: found.item.itemId, inStock: false });
      said.push(`${label(found)}: out of stock`);
    } else if (type === "came") {
      if (found.item) {
        if (n > 0) {
          actions.push({ type: "add_qty", itemId: found.item.itemId, qty: n });
          said.push(`${label(found)}: +${n}`);
        } else {
          actions.push({ type: "set_stock", itemId: found.item.itemId, inStock: true });
          said.push(`${label(found)}: back in stock`);
        }
      } else {
        actions.push({ type: "add_item", name: found.newName, nameSi: found.nameSi, qty: n > 0 ? n : null, price: null, inStock: true });
        said.push(`New item: ${found.newName}${n > 0 ? " · " + n : ""}`);
      }
    } else if (type === "sold") {
      if (!found.item || !(n > 0)) return null;
      actions.push({ type: "remove_qty", itemId: found.item.itemId, qty: n });
      said.push(`${label(found)}: −${n} (sold)`);
    } else if (type === "price") {
      if (!found.item || !(n > 0)) return null;
      actions.push({ type: "set_price", itemId: found.item.itemId, price: Math.round(n) });
      said.push(`${label(found)}: price Rs. ${Math.round(n)}`);
    } else {
      return null;
    }
  }

  return {
    heard: String(text).trim(),
    reply: said.join(" · ") + ". Save?",
    needsClarification: false,
    actions,
    source: "quick"
  };
}

// ---------- customer questions on the shop page ----------
const QUESTION_WORDS = ["thiyenawada", "tiyenawada", "thiyanawada", "thiyenawa da", "thiyeda", "තියෙනවද", "තියෙනවාද", "තියේද",
  "irukka", "irukkaa", "irukkuma", "இருக்கா", "இருக்கிறதா", "available", "do you have", "have", "in stock"];

function replyLanguage(text) {
  if (/[஀-௿]/.test(text)) return "ta";
  if (/\b(do you have|available|have|in stock)\b/i.test(text) && !/[඀-෿]/.test(text)) return "en";
  return "si";
}

/**
 * Answer "sini thiyenawada?" instantly from the live item list.
 * @returns {object|null} { reply, status, itemName, source } or null (→ Gemini)
 */
function quickAsk(question, items) {
  const clause = normalise(String(question).replace(/[?？]/g, " "));
  if (!QUESTION_WORDS.some(w => has(clause, w)) && !/[?？]/.test(question)) return null;
  const found = findItem(clause, items);
  if (!found) return null;

  const lang = replyLanguage(question);
  const name = found.item ? found.item.name : found.newName;
  // Sinhala customers see the Sinhala name; Tamil and English customers see the English name
  const shown = found.item
    ? (lang === "si" ? (found.item.nameSi || found.item.name) : found.item.name)
    : (lang === "si" && found.nameSi ? found.nameSi : found.newName);
  const price = found.item && found.item.price ? ` (Rs. ${found.item.price})` : "";

  let status;
  if (!found.item) status = "not_sold";
  else status = found.item.inStock === false ? "out_of_stock" : "in_stock";

  const text = {
    si: { in_stock: `ඔව්, ${shown} තියෙනවා${price}.`, out_of_stock: `සමාවෙන්න, ${shown} දැනට ඉවරයි.`, not_sold: `සමාවෙන්න, අපි ${shown} විකුණන්නේ නැහැ.` },
    ta: { in_stock: `ஆம், ${shown} இருக்கு${price}.`, out_of_stock: `மன்னிக்கவும், ${shown} இப்போது இல்லை.`, not_sold: `மன்னிக்கவும், நாங்கள் ${shown} விற்பதில்லை.` },
    en: { in_stock: `Yes, ${shown} is in stock${price}.`, out_of_stock: `Sorry, ${shown} is out of stock right now.`, not_sold: `Sorry, we don't sell ${shown}.` }
  }[lang][status];

  return { reply: text, status, itemName: name, source: "quick" };
}

// ---------- "kade wahanawa" / "kade arinawa": open or close the shop ----------
// Only short messages that are clearly about opening or closing.
const CLOSE_WORDS = [
  "kade wahanawa", "kade wahanna", "kade wahala", "kade wahuwa", "kade wahuva", "kade wahapan", "kade wahanne",
  "kade close", "close kade", "close the shop", "shop close", "shop closed", "closing the shop", "closing now", "kade closed",
  "කඩේ වහනවා", "කඩේ වහන්න", "කඩේ වැහුවා", "කඩේ වහලා", "කඩය වහනවා", "කඩය වැහුවා",
  "kadai moodu", "kadai mooduren", "kadai moodiyachu", "கடை மூடு", "கடை மூடப்பட்டது", "கடையை மூடு", "கடை மூடுகிறேன்"
];
const OPEN_WORDS = [
  "kade arinawa", "kade arinna", "kade arala", "kade aruwa", "kade aruva", "kade aranawa", "kade aerala", "kade ariya",
  "kade open", "open kade", "open the shop", "shop open", "shop is open", "opening the shop", "kade opened", "we are open",
  "කඩේ අරිනවා", "කඩේ අරින්න", "කඩේ ඇරියා", "කඩේ ඇරලා", "කඩේ අරලා", "කඩය අරිනවා", "කඩය ඇරියා",
  "kadai thira", "kadai thiranthachu", "kadai thirakiren", "கடை திற", "கடை திறந்தது", "கடையை திற", "கடை திறக்கிறேன்"
];
function quickOpenClose(text) {
  const t = String(text || "").toLowerCase().replace(/[.!?,।]+/g, " ").replace(/\s+/g, " ").trim();
  if (!t || t.length > 50 || /\d/.test(t)) return null;
  const close = CLOSE_WORDS.some(w => t.includes(w));
  const open = OPEN_WORDS.some(w => t.includes(w));
  if (close === open) return null;          // neither, or both → not clear
  return {
    heard: String(text).trim(),
    reply: open ? "Open the shop? Customers will see “Open now” and can order." : "Close the shop? Customers will see “Closed now” and can't order until you open again.",
    needsClarification: false,
    actions: [{ type: "set_open", open }],
    source: "quick"
  };
}

module.exports = { quickUnderstand, quickAsk, quickOpenClose, slug };
