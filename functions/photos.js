// =====================================================
// AI kade - find a product photo for an item, for free
//
// 1. photoQuery(): "Samba Haal 5kg" → "samba rice" (Singlish words → English,
//    amounts and units removed)
// 2. Search two open libraries whose photos may be reused with a credit:
//      Open Food Facts   (food packets: milk powder, noodles, biscuits, tea)
//      Wikimedia Commons (everyday things: rice, potatoes, onions, coconuts)
// 3. Gemini looks at the candidate photos and picks the one that really
//    shows the item (or none). That check costs a tiny amount of tokens.
//
// No photo is copied: we keep the library's own small thumbnail link plus
// the credit, and show "Photo: … / Wikimedia Commons" under it.
// =====================================================

const UA = "AIKade/1.0 (https://ai-kade.web.app; DevFest Sri Lanka 2026 hackathon)";

// Singlish / Sinhala-in-Latin / Tamil-in-Latin → English, for searching
const WORDS = {
  haal: "rice", hal: "rice", sahal: "rice", arisi: "rice",
  ala: "potato", alla: "potato", urulaikilangu: "potato",
  sini: "sugar", seeni: "sugar",
  paan: "bread", pan: "bread",
  biththara: "egg", bittara: "egg", muttai: "egg",
  parippu: "lentils", paruppu: "lentils", dhal: "lentils", dal: "lentils",
  rathu: "red", sudu: "white", kalu: "black",
  lunu: "onion", "loku lunu": "big onion", "rathu lunu": "red onion", sudulunu: "garlic", "sudu lunu": "garlic", vengayam: "onion",
  kiri: "milk", "kiri piti": "milk powder", paal: "milk",
  piti: "flour", "thiringu piti": "wheat flour", "kurakkan piti": "finger millet flour",
  miris: "chilli", "miris kudu": "chilli powder", kudu: "powder", "amu miris": "dried chilli",
  kaha: "turmeric", "kaha kudu": "turmeric powder", "thuna paha": "curry powder",
  pol: "coconut", "pol thel": "coconut oil", thel: "oil", ennai: "oil", thengai: "coconut",
  thea: "tea", thee: "tea", "thee kola": "tea leaves", "tea kola": "tea leaves", kola: "leaves", kopi: "coffee",
  kehel: "banana", kesel: "banana", "kehel gedi": "banana",
  thakkali: "tomato", karat: "carrot", gova: "cabbage", bonchi: "green beans", vambatu: "brinjal", "bandakka": "okra",
  karapincha: "curry leaves", rampe: "pandan leaves", "lunu dehi": "lime pickle", dehi: "lime",
  malu: "fish", "karawala": "dried fish", "kukul mas": "chicken", kukul: "chicken", mas: "meat",
  saban: "soap", sabun: "soap", kalaya: "bar", "saban kalaya": "soap bar",
  lunuwa: "salt", uppu: "salt", "kudu lunu": "table salt",
  noodles: "instant noodles", biskat: "biscuits", bisket: "biscuits",
  samba: "samba", nadu: "nadu", "kekulu": "kekulu"
};

const UNIT_WORDS = /\b(\d+([.,]\d+)?\s*(kg|g|gm|gms|grams?|ml|l|ltr|litres?|liters?|pk|pcs?|pieces?|pack(et)?s?|bottles?|tins?|cans?|bags?|sacks?|pek|x)?|kg|g|ml|ltr|kilo|packet|piece|pek|bottle|sachet)\b/gi;

// "Samba Haal 5kg" → "samba rice"; "Kiri Piti 400g" → "milk powder"
function photoQuery(item) {
  const raw = String(item?.name || item?.nameSi || "")
    .toLowerCase()
    .replace(/\(.*?\)/g, " ")
    .replace(/[-–/]/g, " ")
    .replace(UNIT_WORDS, " ")
    .replace(/[^a-z\s'-]/g, " ")
    .replace(/\s+/g, " ").trim();
  if (!raw) return "";
  const words = raw.split(" ").filter(w => w.length > 1 || w === "x" ? !/^x$/.test(w) : false);
  const out = [];
  for (let i = 0; i < words.length; i++) {
    const two = words[i + 1] ? `${words[i]} ${words[i + 1]}` : "";
    if (two && WORDS[two]) { out.push(WORDS[two]); i++; continue; }
    out.push(WORDS[words[i]] || words[i]);
  }
  return [...new Set(out.join(" ").split(" "))].join(" ").slice(0, 60).trim();
}

const stripHtml = s => String(s || "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();

async function getJson(fetchFn, url) {
  const res = await fetchFn(url, { headers: { "User-Agent": UA, "Api-User-Agent": UA }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// Food packets with a front photo
async function searchOpenFoodFacts(q, fetchFn, max = 4) {
  const url = "https://world.openfoodfacts.org/cgi/search.pl?" + new URLSearchParams({
    search_terms: q, search_simple: "1", action: "process", json: "1", page_size: "12",
    fields: "code,product_name,brands,image_front_small_url,image_front_url"
  });
  const data = await getJson(fetchFn, url);
  return (data.products || [])
    .filter(p => p.image_front_small_url || p.image_front_url)
    .slice(0, max)
    .map(p => ({
      url: p.image_front_small_url || p.image_front_url,
      title: [p.brands, p.product_name].filter(Boolean).join(" – ").slice(0, 100),
      page: `https://world.openfoodfacts.org/product/${encodeURIComponent(p.code || "")}`,
      source: "Open Food Facts",
      credit: "Photo: Open Food Facts (CC BY-SA)"
    }));
}

// Everyday things (photos only, not drawings or maps)
async function searchCommons(q, fetchFn, max = 4) {
  const url = "https://commons.wikimedia.org/w/api.php?" + new URLSearchParams({
    action: "query", format: "json", generator: "search", gsrnamespace: "6",
    gsrsearch: `${q} filetype:bitmap`, gsrlimit: "10",
    prop: "imageinfo", iiprop: "url|extmetadata|mime", iiurlwidth: "320"
  });
  const data = await getJson(fetchFn, url);
  return Object.values(data.query?.pages || {})
    .sort((a, b) => (a.index || 0) - (b.index || 0))
    .map(p => ({ p, info: p.imageinfo?.[0] }))
    .filter(({ info }) => info && /^image\/(jpeg|png|webp)$/.test(info.mime || "") && info.thumburl)
    .slice(0, max)
    .map(({ p, info }) => {
      const m = info.extmetadata || {};
      const artist = stripHtml(m.Artist?.value).slice(0, 60);
      const license = stripHtml(m.LicenseShortName?.value) || "free license";
      return {
        url: info.thumburl,
        title: stripHtml(p.title).replace(/^File:/, "").replace(/\.[a-z]+$/i, "").slice(0, 100),
        page: info.descriptionurl,
        source: "Wikimedia Commons",
        credit: `Photo: ${artist ? artist + " / " : ""}Wikimedia Commons (${license})`
      };
    });
}

// Look in both libraries. Packets (with g/ml/packet in the name) → Open Food Facts first.
async function findCandidates(item, fetchFn, skip = []) {
  const q = photoQuery(item);
  if (!q) return { q, candidates: [] };
  const packet = /\d\s*(g|gm|ml)\b|packet|pk\b|bottle|sachet|tin\b|biscuit|noodle|powder|tea|soap/i.test(item?.name || "");
  const results = await Promise.allSettled([searchOpenFoodFacts(q, fetchFn), searchCommons(q, fetchFn)]);
  const [off, commons] = results.map(r => r.status === "fulfilled" ? r.value : []);
  const all = packet ? [...off, ...commons] : [...commons, ...off];
  const seen = new Set(skip);
  const candidates = all.filter(c => !seen.has(c.url) && seen.add(c.url)).slice(0, 6);
  return { q, candidates };
}

// Download the small photos so Gemini can look at them
async function loadImages(candidates, fetchFn) {
  const out = [];
  for (const c of candidates) {
    try {
      const res = await fetchFn(c.url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) });
      const type = (res.headers.get("content-type") || "").split(";")[0];
      if (!res.ok || !/^image\/(jpeg|png|webp)$/.test(type)) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 1_500_000) continue;
      out.push({ ...c, mime: type, data: buf.toString("base64") });
    } catch { /* skip that one */ }
  }
  return out;
}

const PICK_SCHEMA = {
  type: "OBJECT",
  properties: {
    best: { type: "INTEGER", description: "number of the photo that best shows the item, or -1 if none does" },
    confidence: { type: "NUMBER", description: "0 to 1" },
    reason: { type: "STRING" }
  },
  required: ["best", "confidence"]
};

function pickRequest(item, images) {
  const name = [item.name, item.nameSi && item.nameSi !== item.name ? `(${item.nameSi})` : "", item.unit ? `– ${item.unit}` : ""].filter(Boolean).join(" ");
  const parts = [{ text: `Shop item: ${name}\nThe photos below are numbered 0 to ${images.length - 1}.` }];
  images.forEach((im, i) => {
    parts.push({ text: `Photo ${i}: ${im.title || "(no title)"} [${im.source}]` });
    parts.push({ inlineData: { mimeType: im.mime, data: im.data } });
  });
  return {
    instructions:
      "You choose a product photo for a small Sri Lankan grocery shop's online page. " +
      "Pick the ONE photo that most clearly shows this item as a customer would buy it " +
      "(the food itself or its packet). Prefer a clear, close photo of the product. " +
      "Reject photos of people, fields, plants growing, maps, menus, cooked dishes (unless the item is a dish), " +
      "or a different product. If no photo clearly shows the item, answer best = -1.",
    parts,
    schema: PICK_SCHEMA
  };
}

// The whole thing. pick(request) is the Gemini call (passed in, so it can be tested).
async function findPhoto(item, { fetchFn = fetch, pick, skip = [] } = {}) {
  const { q, candidates } = await findCandidates(item, fetchFn, skip);
  if (!candidates.length) return { q, photo: null, why: "no photos found" };
  const images = await loadImages(candidates, fetchFn);
  if (!images.length) return { q, photo: null, why: "photos could not be loaded" };
  const answer = await pick(pickRequest(item, images));
  const i = Number(answer?.best);
  if (!Number.isInteger(i) || i < 0 || i >= images.length || Number(answer?.confidence) < 0.5) {
    return { q, photo: null, why: answer?.reason || "no good match" };
  }
  const { url, page, source, credit, title } = images[i];
  return { q, photo: { url, page, source, credit, title } };
}

module.exports = { photoQuery, findCandidates, findPhoto, pickRequest, searchOpenFoodFacts, searchCommons };
