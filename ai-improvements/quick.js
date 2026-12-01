// AI Kade — conservative fast path for typed commands.
// Proposes actions only. Uncertain requests return null for Gemini.
const { ITEM_WORDS, ACTION_WORDS } = require('./words');

function slug(text) {
  const s = String(text).toLowerCase().trim()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{M}\p{N}-]/gu, '')
    .slice(0, 60);
  return s || 'id-' + Date.now().toString(36);
}

function normalise(text) {
  return ' ' + String(text).normalize('NFC').toLowerCase()
    .replace(/[“”"'`’]/g, ' ')
    .replace(/(\d)\s*(k|ක්|ක|ak)(?=\s|$)/g, '$1 ')
    .replace(/\s+/g, ' ').trim() + ' ';
}
const phrase = text => normalise(text).trim();
const has = (clause, p) => !!p && clause.includes(' ' + phrase(p) + ' ');
function erase(clause, p) {
  return clause.replace(' ' + phrase(p) + ' ', ' ').replace(/\s+/g, ' ');
}
function splitClauses(text) {
  return String(text).split(/[,\n;!،]|(?<!\d)\.(?!\d)|\s+(?:saha|සහ|and|um|மற்றும்)\s+/i)
    .map(s => s.trim().replace(/\.$/, '')).filter(Boolean);
}
function findItem(clause, items) {
  const matches = [];
  function add(p, result) {
    if (!p || !has(clause, p)) return;
    p = phrase(p);
    let start = clause.indexOf(' ' + p + ' ');
    while (start >= 0) {
      matches.push({ ...result, phrase: p, start: start + 1, end: start + 1 + p.length });
      start = clause.indexOf(' ' + p + ' ', start + 1);
    }
  }
  const canonical = Object.keys(ITEM_WORDS);
  for (const item of items) {
    if (typeof item.itemId !== 'string' || !item.itemId) continue;
    const key = canonical.find(k => phrase(k) === phrase(item.name));
    for (const p of [item.name, item.nameSi, ...(key ? ITEM_WORDS[key] : [])]) add(p, { item });
  }
  for (const [name, words] of Object.entries(ITEM_WORDS)) {
    if (items.some(i => phrase(i.name) === phrase(name))) continue;
    const variants = items.some(i => [i.name, i.nameSi].some(p => p && [name, ...words].some(w => has(normalise(p), w))));
    for (const p of [name, ...words]) add(p, { newName: name, nameSi: words.find(w => /[඀-෿]/.test(w)) || '', variants });
  }
  if (!matches.length) return null;
  matches.sort((a, b) => b.phrase.length - a.phrase.length);
  const best = matches[0];
  const id = m => m.item ? 'existing:' + m.item.itemId : 'new:' + m.newName;
  // Distinct mentions and equal-length competing identities are ambiguous.
  if (matches.some(m => m.start < best.start || m.end > best.end ||
      (m.start === best.start && m.end === best.end && id(m) !== id(best)))) return null;
  if (best.variants) return null;
  return best;
}

const UNITS = {
  kg: ['kg', 'kilo', 'kilos', 'kilogram', 'kilograms', 'කිලෝ', 'கிலோ'],
  g: ['g', 'gram', 'grams', 'ග්‍රෑම්', 'கிராம்'],
  piece: ['piece', 'pieces', 'pcs', 'gedi', 'ගෙඩි'],
  pack: ['pack', 'packs', 'packet', 'packets', 'පැකට්', 'பக்கெட்'],
  bottle: ['bottle', 'bottles', 'bothal', 'බෝතල්'],
  loaf: ['loaf', 'loaves'],
  litre: ['litre', 'litres', 'liter', 'liters', 'l', 'ලීටර්', 'லிட்டர்'],
  ml: ['ml', 'millilitre', 'millilitres'],
  bar: ['bar', 'bars']
};
function unitKey(text) {
  if (!text) return null;
  return Object.keys(UNITS).find(k => UNITS[k].includes(phrase(text))) || null;
}
function takeUnit(rest) {
  const hits = Object.entries(UNITS).flatMap(([key, aliases]) => aliases.filter(p => has(rest, p)).map(p => ({ key, p })));
  if (hits.length > 1) return null;
  if (!hits.length) return { key: null, rest };
  return { key: hits[0].key, rest: erase(rest, hits[0].p) };
}
function actionIn(clause) {
  const hits = Object.entries(ACTION_WORDS).flatMap(([type, words]) => words.filter(w => has(clause, w)).map(w => ({ type, w })));
  hits.sort((a,b) => b.w.length - a.w.length);
  if (!hits.length) return null;
  const best = hits[0];
  // A shorter action word inside a longer action phrase is not a second action.
  const rest = erase(clause, best.w);
  if (Object.values(ACTION_WORDS).flat().some(w => has(rest, w))) return null;
  return { type: best.type, rest };
}
function numberIn(rest) {
  const matches = [...rest.matchAll(/\d+(?:\.\d+)?/g)];
  if (matches.length > 1) return null;
  if (!matches.length) return { n: undefined, raw: '', rest };
  const raw = matches[0][0];
  const n = Number(raw);
  if (!Number.isFinite(n) || n > Number.MAX_SAFE_INTEGER) return null;
  return { n, raw, rest: erase(rest, raw) };
}
function moneyOK(n, raw) {
  return n > 0 && /^\d+(?:\.\d{1,2})?$/.test(raw) && Number.isSafeInteger(Math.round(n * 100));
}
function removeWords(rest, words) {
  for (const w of words) rest = erase(rest, w);
  return rest;
}
function customerIn(rest, customers) {
  const name = rest.trim();
  if (!name || name.length > 40 || !/^[\p{L}\p{M}]+(?:[ -][\p{L}\p{M}]+){0,3}$/u.test(name)) return null;
  // Prefer an exact name before stripping a grammatical suffix.
  const candidates = [name, name.replace(/(ukku|kku|ku|ta|ට|ge|gen|க்கு|கு)$/u, '')];
  const existing = customers.filter(c => candidates.some(n => slug(c) === slug(n)));
  if (existing.length === 1) return existing[0];
  // New or ambiguous customer names need the Gemini path.
  return null;
}
function label(found) { return found.item ? (found.item.nameSi || found.item.name) : found.newName; }
function unsafeText(text) {
  return /[?？]|[-−–]\s*\d|\+\s*\d|\d\s*,\s*\d/.test(text) ||
    ['not','no','never','dont','don’t','do not','epa','එපා','வேண்டாம்','habai','kadila','damaged','broken','expired'].some(w => has(normalise(text), w));
}

function quickUnderstand(text, items, customers = []) {
  if (typeof text !== 'string' || !Array.isArray(items) || !Array.isArray(customers) || unsafeText(text)) return null;
  const clauses = splitClauses(text);
  if (!clauses.length || clauses.length > 8) return null;
  const actions = [], said = [], touched = new Set();
  for (const raw of clauses) {
    let clause = normalise(raw);
    for (const w of ['today','ada','අද']) {
      if (clause.startsWith(' ' + w + ' ')) clause = erase(clause, w);
    }
    const act = actionIn(clause);
    if (!act) return null;
    const type = act.type;
    if (type === 'credit' || type === 'paid') {
      const num = numberIn(act.rest);
      if (!num || !moneyOK(num.n, num.raw)) return null;
      // Only a name followed by a single amount and a recognised action.
      if (!act.rest.trim().endsWith(num.raw)) return null;
      const customer = customerIn(num.rest, customers);
      if (!customer || touched.has('customer:' + slug(customer))) return null;
      touched.add('customer:' + slug(customer));
      actions.push({ type: type === 'credit' ? 'add_credit' : 'add_payment', customer, amount: num.n });
      said.push(`Naya: ${customer} ${type === 'credit' ? 'took' : 'paid'} Rs. ${num.n}`);
      continue;
    }
    let productRest = act.rest;
    if (type === 'out') productRest = removeWords(productRest, ['okkoma','una','badu','wela']);
    if (type === 'came') productRest = removeWords(productRest, ['aluthen']);
    const found = findItem(productRest, items);
    if (!found) return null;
    const key = found.item ? 'item:' + found.item.itemId : 'new:' + found.newName;
    // Leave repeated changes to the same product to the more capable path.
    if (touched.has(key)) return null;
    touched.add(key);
    const num = numberIn(erase(productRest, found.phrase));
    if (!num) return null;
    const n = num.n;
    const unit = takeUnit(num.rest);
    if (!unit || unit.rest.trim()) return null;
    if (found.item && unit.key && unit.key !== unitKey(found.item.unit)) return null;
    if (unit.key && ['piece','pack','bottle','loaf','bar'].includes(unit.key) && n !== undefined && !Number.isInteger(n) && type !== 'price') return null;
    if (type === 'out') {
      if (!found.item || n !== undefined || unit.key) return null;
      actions.push({ type: 'set_stock', itemId: found.item.itemId, inStock: false });
      said.push(`${label(found)}: out of stock`);
    } else if (type === 'came') {
      if (found.item) {
        if (n > 0) {
          if (['piece','pack','bottle','loaf','bar'].includes(unitKey(found.item.unit)) && !Number.isInteger(n)) return null;
          actions.push({ type: 'add_qty', itemId: found.item.itemId, qty: n });
          said.push(`${label(found)}: +${n}`);
        } else if (n === undefined && !unit.key) {
          actions.push({ type: 'set_stock', itemId: found.item.itemId, inStock: true });
          said.push(`${label(found)}: back in stock`);
        } else return null;
      } else {
        // Do not register new products with missing quantities or units.
        if (!(n > 0) || !unit.key) return null;
        actions.push({ type: 'add_item', name: found.newName, nameSi: found.nameSi, unit: unit.key, qty: n, price: null, inStock: true });
        said.push(`New item: ${found.newName} · ${n} ${unit.key}`);
      }
    } else if (type === 'sold') {
      if (!found.item || !(n > 0) || typeof found.item.qty !== 'number' || !Number.isFinite(found.item.qty) || n > found.item.qty || found.item.inStock === false) return null;
      if (['piece','pack','bottle','loaf','bar'].includes(unitKey(found.item.unit)) && !Number.isInteger(n)) return null;
      actions.push({ type: 'remove_qty', itemId: found.item.itemId, qty: n });
      said.push(`${label(found)}: −${n} (sold)`);
    } else if (type === 'price') {
      if (!found.item || !moneyOK(n, num.raw)) return null;
      actions.push({ type: 'set_price', itemId: found.item.itemId, price: n });
      said.push(`${label(found)}: price Rs. ${n}`);
    } else return null;
  }
  return { heard: text.trim(), reply: said.join(' · ') + '. Save?', needsClarification: false, actions, source: 'quick' };
}

const QUESTION_WORDS = ['thiyenawada','tiyenawada','thiyanawada','thiyenawa da','thiyeda','තියෙනවද','තියෙනවාද','තියේද','irukka','irukkaa','irukkuma','இருக்கா','இருக்கிறதா','available','do you have','have','in stock'];
function replyLanguage(text) {
  if (/[஀-௿]/.test(text)) return 'ta';
  if (/\b(do you have|available|have|in stock)\b/i.test(text) && !/[඀-෿]/.test(text)) return 'en';
  return 'si';
}
function quickAsk(question, items) {
  if (typeof question !== 'string' || !Array.isArray(items)) return null;
  const clause = normalise(question.replace(/[?？]/g, ' ').replace(/\.$/, ''));
  const q = QUESTION_WORDS.filter(w => has(clause, w)).sort((a,b) => b.length-a.length)[0];
  if (!q) return null;
  const found = findItem(erase(clause, q), items);
  if (!found || erase(erase(clause, q), found.phrase).trim()) return null;
  if (found.item && typeof found.item.inStock !== 'boolean') return null;
  const lang = replyLanguage(question);
  const name = found.item ? found.item.name : found.newName;
  const shown = lang === 'si' ? (found.item?.nameSi || found.nameSi || name) : name;
  const price = found.item && typeof found.item.price === 'number' && Number.isFinite(found.item.price) && found.item.price > 0 ? ` (Rs. ${found.item.price})` : '';
  const status = !found.item ? 'not_sold' : found.item.inStock ? 'in_stock' : 'out_of_stock';
  const text = {
    si: { in_stock: `ඔව්, ${shown} තියෙනවා${price}.`, out_of_stock: `සමාවෙන්න, ${shown} දැනට ඉවරයි.`, not_sold: `සමාවෙන්න, අපි ${shown} විකුණන්නේ නැහැ.` },
    ta: { in_stock: `ஆம், ${shown} இருக்கு${price}.`, out_of_stock: `மன்னிக்கவும், ${shown} இப்போது இல்லை.`, not_sold: `மன்னிக்கவும், நாங்கள் ${shown} விற்பதில்லை.` },
    en: { in_stock: `Yes, ${shown} is in stock${price}.`, out_of_stock: `Sorry, ${shown} is out of stock right now.`, not_sold: `Sorry, we don't sell ${shown}.` }
  }[lang][status];
  return { reply: text, status, itemName: name, source: 'quick' };
}
module.exports = { quickUnderstand, quickAsk, slug };
