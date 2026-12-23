// =====================================================
// AI kade - customer name matching for the naya pota
// Stops "Kamal", "kamal", "Kamal ta", "කමල්" and "கமல்" from
// becoming different customers.
//
//   findCustomer(name, customers) →
//     { match }    sure it is this customer: use it
//     { similar }  maybe one of these: ASK the owner
//     {}           nobody like this yet: a new customer
// =====================================================

// How people are called in a kade. Kept in the name, but compared separately:
// "Kamal aiya" and "Kamal mama" can be two different people.
const TITLES = {
  aiya: "aiya", aiyya: "aiya", ayya: "aiya", aiye: "aiya", "අයියා": "aiya", "අයියේ": "aiya",
  akka: "akka", "අක්කා": "akka", "அக்கா": "akka",
  mama: "mama", "මාමා": "mama", "மாமா": "mama",
  nangi: "nangi", "නංගි": "nangi",
  malli: "malli", "මල්ලි": "malli",
  anna: "anna", annai: "anna", "அண்ணா": "anna",
  thambi: "thambi", "தம்பி": "thambi",
  aunty: "aunty", auntie: "aunty", nanda: "aunty", "නැන්දා": "aunty",
  uncle: "uncle", bappa: "uncle", "බාප්පා": "uncle",
  mahaththaya: "mahaththaya", mahattaya: "mahaththaya", mahathaya: "mahaththaya", "මහත්තයා": "mahaththaya",
  mr: "mr", mrs: "mrs", miss: "miss", sir: "sir", madam: "madam", nona: "madam", "නෝනා": "madam"
};

// Endings that mean "to / of / from" ("Kamal ta 500 naya"), not part of the name
const LATIN_ENDING_WORDS = ["ta", "te", "ge", "gen", "ku", "kku", "ukku", "ki"];
const SCRIPT_ENDINGS = ["ගෙන්", "ගේ", "ගෙ", "ට", "க்கு", "கு"];

// ---------- Sinhala / Tamil → Latin letters (rough, only for comparing) ----------
const SI_VOWELS = { "අ": "a", "ආ": "aa", "ඇ": "ae", "ඈ": "aae", "ඉ": "i", "ඊ": "ii", "උ": "u", "ඌ": "uu",
  "එ": "e", "ඒ": "ee", "ඔ": "o", "ඕ": "oo", "ඓ": "ai", "ඖ": "au", "ඍ": "ru" };
const SI_CONS = { "ක": "k", "ඛ": "k", "ග": "g", "ඝ": "g", "ඞ": "ng", "ඟ": "ng", "ච": "ch", "ඡ": "ch",
  "ජ": "j", "ඣ": "j", "ඤ": "ny", "ඥ": "gn", "ට": "t", "ඨ": "t", "ඩ": "d", "ඪ": "d", "ණ": "n", "ඬ": "nd",
  "ත": "th", "ථ": "th", "ද": "d", "ධ": "d", "න": "n", "ඳ": "nd", "ප": "p", "ඵ": "p", "බ": "b", "භ": "b",
  "ම": "m", "ඹ": "mb", "ය": "y", "ර": "r", "ල": "l", "ව": "w", "ශ": "sh", "ෂ": "sh", "ස": "s", "හ": "h",
  "ළ": "l", "ෆ": "f" };
const SI_SIGNS = { "ා": "aa", "ැ": "ae", "ෑ": "aae", "ි": "i", "ී": "ii", "ු": "u", "ූ": "uu", "ෘ": "ru",
  "ෙ": "e", "ේ": "ee", "ෛ": "ai", "ො": "o", "ෝ": "oo", "ෞ": "au", "්": "" };
const SI_EXTRA = { "ං": "ng", "ඃ": "h" };

const TA_VOWELS = { "அ": "a", "ஆ": "aa", "இ": "i", "ஈ": "ii", "உ": "u", "ஊ": "uu", "எ": "e", "ஏ": "ee",
  "ஐ": "ai", "ஒ": "o", "ஓ": "oo", "ஔ": "au" };
const TA_CONS = { "க": "k", "ங": "ng", "ச": "s", "ஞ": "ny", "ட": "t", "ண": "n", "த": "th", "ந": "n",
  "ப": "p", "ம": "m", "ய": "y", "ர": "r", "ல": "l", "வ": "v", "ழ": "l", "ள": "l", "ற": "r", "ன": "n",
  "ஜ": "j", "ஷ": "sh", "ஸ": "s", "ஹ": "h" };
const TA_SIGNS = { "ா": "aa", "ி": "i", "ீ": "ii", "ு": "u", "ூ": "uu", "ெ": "e", "ே": "ee", "ை": "ai",
  "ொ": "o", "ோ": "oo", "ௌ": "au", "்": "" };

function toLatin(text) {
  let out = "";
  const chars = Array.from(String(text));
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    const cons = SI_CONS[c] ?? TA_CONS[c];
    if (cons !== undefined) {
      const next = chars[i + 1];
      const sign = SI_CONS[c] !== undefined ? SI_SIGNS[next] : TA_SIGNS[next];
      if (sign !== undefined) { out += cons + sign; i++; }
      else out += cons + "a";
      continue;
    }
    if (c === "\u200d" || c === "\u200c") continue;   // invisible joiners
    out += SI_VOWELS[c] ?? TA_VOWELS[c] ?? SI_EXTRA[c] ?? c;
  }
  return out;
}

// ---------- split a name into the person's name and how they are called ----------
const capital = w => /^[a-z]/.test(w) ? w[0].toUpperCase() + w.slice(1) : w;

export function nameParts(raw) {
  let words = String(raw || "").trim().split(/\s+/).filter(Boolean);
  const titles = [];
  const core = [];
  const display = [];

  for (let w of words) {
    let lower = w.toLowerCase().replace(/[.,!?]/g, "");
    if (!lower) continue;
    // Sinhala / Tamil endings stuck to the word: "කමල්ට" → "කමල්"
    for (const end of SCRIPT_ENDINGS) {
      if (lower.length > end.length + 1 && lower.endsWith(end)) { lower = lower.slice(0, -end.length); w = lower; break; }
    }
    // A Latin ending word on its own: "Kamal ta" → "Kamal"
    if (LATIN_ENDING_WORDS.includes(lower) && core.length) continue;
    // "aiyata", "akkage", "mamata" → title + ending
    const titleWithEnding = Object.keys(TITLES).find(t => lower.startsWith(t) &&
      ["", "ta", "ge", "gen", "ku", "kku", "ට", "ගේ"].includes(lower.slice(t.length)));
    if (titleWithEnding && core.length) {
      titles.push(TITLES[titleWithEnding]);
      display.push(titleWithEnding);
      continue;
    }
    // Tamil romanised "Ravikku" → "Ravi"
    if (/^[a-z]{3,}(u?kku)$/.test(lower)) { lower = lower.replace(/u?kku$/, ""); w = lower; }
    core.push(lower);
    display.push(capital(w));
  }
  return { display: display.join(" ") || String(raw || "").trim(), core: core.join(" "), titles: titles.sort() };
}

// The name in plain Latin letters with spelling differences removed:
// "Kamal", "kamall", "කමල්", "கமல்" → "kamal"
export function nameKey(core) {
  return toLatin(String(core).toLowerCase())
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z ]/g, "")
    .replace(/th/g, "t").replace(/dh/g, "d").replace(/kh/g, "k").replace(/gh/g, "g")
    .replace(/bh/g, "b").replace(/ph/g, "p").replace(/sh/g, "s").replace(/w/g, "v")
    .replace(/aa+/g, "a").replace(/ii+|ee+/g, "i").replace(/uu+|oo+/g, "u")
    .replace(/([a-z])\1+/g, "$1")
    .replace(/\s+/g, " ").trim();
}

// Looser: also ignores a final "a" ("Kamala" ~ "Kamal"). Only used to ASK, never to merge.
const looseKey = key => key.replace(/a\b/g, "");

const skeleton = key => key.replace(/[aeiou ]/g, "");

function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

const sameTitles = (a, b) => !a.length || !b.length || a.join() === b.join();

// customers: [{ id, name, aliases: [] }]
export function findCustomer(name, customers = []) {
  const want = nameParts(name);
  const wantKey = nameKey(want.core);
  if (!wantKey) return {};
  const exact = [], sameNameOtherTitle = [], fuzzy = [];

  for (const c of customers) {
    let kind = null;
    for (const n of [c.name, ...(c.aliases || [])]) {
      if (!n) continue;
      const p = nameParts(n);
      const key = nameKey(p.core);
      if (!key) continue;
      if (key === wantKey) {
        if (sameTitles(p.titles, want.titles)) { kind = "exact"; break; }
        kind = "title";                                                     // Kamal aiya / Kamal mama
      } else if (!kind && (
          looseKey(key) === looseKey(wantKey) ||                            // Kamal / Kamala
          (key.length >= 4 && wantKey.length >= 4 && distance(key, wantKey) <= 1) ||   // one letter off
          (skeleton(key).length >= 3 && skeleton(key) === skeleton(wantKey)) ||
          key.split(" ")[0] === wantKey.split(" ")[0])) {                   // Kamal / Kamal Perera
        kind = "fuzzy";
      }
    }
    if (kind === "exact") exact.push(c);
    else if (kind === "title") sameNameOtherTitle.push(c);
    else if (kind === "fuzzy") fuzzy.push(c);
  }

  if (exact.length === 1 && !sameNameOtherTitle.length) return { match: exact[0] };
  if (exact.length || sameNameOtherTitle.length) return { similar: [...exact, ...sameNameOtherTitle] };
  return fuzzy.length ? { similar: fuzzy } : {};
}
