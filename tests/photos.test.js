// Tests for item photos (functions/photos.js + onItemWritten / itemPhoto)
// Fake Open Food Facts, fake Wikimedia Commons, fake Gemini, no internet.
const Module = require("module");
const path = require("path");

let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`  ${ok ? "✓" : "✗"} ${name}${ok ? "" : "  → " + extra}`); };

// ---------- fake libraries ----------
const calls = [];
const OFF = {
  "milk powder": [
    { code: "111", product_name: "Full Cream Milk Powder 400g", brands: "Anchor", image_front_small_url: "https://images.openfoodfacts.org/milk.jpg" },
    { code: "112", product_name: "Milk chocolate", brands: "X", image_front_small_url: "https://images.openfoodfacts.org/choc.jpg" }
  ]
};
const COMMONS = {
  "samba rice": [
    { title: "File:Rice field Sri Lanka.jpg", index: 1, url: "https://upload.wikimedia.org/field.jpg", artist: "<a>Ann</a>" },
    { title: "File:Samba rice grains.jpg", index: 2, url: "https://upload.wikimedia.org/samba.jpg", artist: "Bob" }
  ],
  "potato": [{ title: "File:Potatoes.jpg", index: 1, url: "https://upload.wikimedia.org/potato.jpg", artist: "Cat" }]
};
const fakeFetch = async (url, opts) => {
  calls.push({ url: String(url), ua: opts?.headers?.["User-Agent"] });
  const u = new URL(url);
  const json = body => ({ ok: true, json: async () => body, headers: { get: () => "application/json" } });
  if (u.host === "world.openfoodfacts.org") return json({ products: OFF[u.searchParams.get("search_terms")] || [] });
  if (u.host === "commons.wikimedia.org") {
    const q = u.searchParams.get("gsrsearch").replace(" filetype:bitmap", "");
    const pages = {};
    (COMMONS[q] || []).forEach((p, i) => {
      pages[i] = { title: p.title, index: p.index, imageinfo: [{ thumburl: p.url, descriptionurl: "https://commons.wikimedia.org/wiki/" + p.title, mime: "image/jpeg",
        extmetadata: { Artist: { value: p.artist }, LicenseShortName: { value: "CC BY-SA 4.0" } } }] };
    });
    return json({ query: { pages } });
  }
  // image download
  return { ok: true, headers: { get: () => "image/jpeg" }, arrayBuffer: async () => Buffer.from("JPEGDATA:" + url) };
};

// Fake Gemini: picks the photo whose title matches the item best
const picks = [];
const fakePick = async req => {
  picks.push(req);
  const item = req.parts[0].text.toLowerCase();
  const titles = req.parts.filter(p => p.text?.startsWith("Photo ")).map(p => p.text.toLowerCase());
  const want = item.includes("rice") || item.includes("haal") ? "samba rice grains" : item.includes("milk") || item.includes("kiri") ? "milk powder" : item.includes("potato") || item.includes("ala") ? "potatoes" : "§";
  const best = titles.findIndex(t => t.includes(want));
  return { best, confidence: best >= 0 ? 0.9 : 0.1, reason: best >= 0 ? "matches" : "no match" };
};

// ---------- fake Firebase ----------
const db = {};
const docRef = p => ({
  path: p,
  get: async () => ({ exists: !!db[p], data: () => db[p], ref: docRef(p) }),
  set: async v => { db[p] = { ...v }; },
  update: async v => { db[p] = { ...db[p], ...v }; }
});
const fakes = {
  "firebase-admin": {
    initializeApp() {},
    auth: () => ({ verifyIdToken: async t => { if (t === "owner") return { uid: "s1" }; throw new Error("bad"); } }),
    messaging: () => ({}),
    firestore: Object.assign(() => ({
      doc: docRef,
      collection: p => ({ get: async () => ({ docs: Object.keys(db).filter(k => k.startsWith(p + "/") && k.split("/").length === p.split("/").length + 1).map(k => ({ id: k.split("/").pop(), data: () => db[k], ref: docRef(k) })) }) })
    }), { FieldValue: { serverTimestamp: () => ({ toDate: () => new Date() }) } })
  },
  "firebase-functions/v2/https": { onRequest: (o, fn) => fn },
  "firebase-functions/v2/firestore": { onDocumentCreated: (o, fn) => fn, onDocumentUpdated: (o, fn) => fn, onDocumentWritten: (o, fn) => fn },
  "firebase-functions/params": { defineSecret: () => ({ value: () => "K" }), defineString: (n, o) => ({ value: () => o.default }) },
  "firebase-functions/logger": { error() {}, warn() {} }
};
const realLoad = Module._load;
Module._load = (r, p, m) => fakes[r] || realLoad(r, p, m);

const photos = require(path.join(__dirname, "../functions/photos.js"));
const { photoQuery, findPhoto, findCandidates } = photos;

(async () => {
  console.log("Search words");
  const q = n => photoQuery({ name: n });
  check("Samba Haal 5kg → samba rice", q("Samba Haal 5kg") === "samba rice", q("Samba Haal 5kg"));
  check("Kiri Piti 400g → milk powder", q("Kiri Piti 400g") === "milk powder");
  check("Pol Thel 750ml → coconut oil", q("Pol Thel 750ml") === "coconut oil");
  check("Miris Kudu 100g → chilli powder", q("Miris Kudu 100g") === "chilli powder");
  check("Rathu Parippu 1kg → red lentils", q("Rathu Parippu 1kg") === "red lentils");
  check("Instant Noodles 5-pk → instant noodles", q("Instant Noodles 5-pk") === "instant noodles", q("Instant Noodles 5-pk"));
  check("Ala → potato", q("Ala") === "potato");
  check("no English name → empty", q("") === "");

  console.log("Finding the photo");
  let r = await findPhoto({ name: "Samba Haal 5kg" }, { fetchFn: fakeFetch, pick: fakePick });
  check("rice: picks the grains, not the rice field", r.photo?.url === "https://upload.wikimedia.org/samba.jpg", JSON.stringify(r));
  check("credit with author and license", r.photo?.credit === "Photo: Bob / Wikimedia Commons (CC BY-SA 4.0)", r.photo?.credit);
  check("link to the photo's page", r.photo?.page.startsWith("https://commons.wikimedia.org/wiki/"));
  check("Gemini got the photos as images", picks.at(-1).parts.filter(p => p.inlineData).length === 2);
  check("we tell the libraries who we are (User-Agent)", calls.every(c => (c.ua || "").startsWith("AIKade/")));
  r = await findPhoto({ name: "Kiri Piti 400g" }, { fetchFn: fakeFetch, pick: fakePick });
  check("milk powder packet from Open Food Facts", r.photo?.url === "https://images.openfoodfacts.org/milk.jpg" && r.photo.source === "Open Food Facts", JSON.stringify(r));
  check("packet items: Open Food Facts asked first", (await findCandidates({ name: "Kiri Piti 400g" }, fakeFetch)).candidates[0].source === "Open Food Facts");
  r = await findPhoto({ name: "Karapincha" }, { fetchFn: fakeFetch, pick: fakePick });
  check("nothing in the libraries → no photo", r.photo === null);
  r = await findPhoto({ name: "Ala" }, { fetchFn: fakeFetch, pick: async () => ({ best: 0, confidence: 0.2 }) });
  check("Gemini not sure (low confidence) → no photo", r.photo === null);
  r = await findPhoto({ name: "Ala" }, { fetchFn: fakeFetch, pick: async () => ({ best: 7, confidence: 0.9 }) });
  check("Gemini answers a wrong number → no photo", r.photo === null);
  r = await findPhoto({ name: "Samba Haal 5kg" }, { fetchFn: fakeFetch, pick: fakePick, skip: ["https://upload.wikimedia.org/samba.jpg"] });
  check("'another photo' skips the current one", r.photo?.url !== "https://upload.wikimedia.org/samba.jpg");
  const libsDown = async url => { if (!/\.jpg/.test(url)) throw new Error("offline"); return fakeFetch(url); };
  r = await findPhoto({ name: "Ala" }, { fetchFn: libsDown, pick: fakePick });
  check("libraries offline → no photo, no crash", r.photo === null);

  // ---------- trigger + owner buttons (real fetch replaced) ----------
  global.fetch = async (url, opts) => {
    if (String(url).includes("generativelanguage")) {
      const body = JSON.parse(opts.body);
      const ans = await fakePick({ parts: body.contents[0].parts });
      return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(ans) }] } }] }) };
    }
    return fakeFetch(url, opts);
  };
  const fn = require(path.join(__dirname, "../functions/index.js"));
  const ev = (p, data) => ({ data: { after: { exists: !!data, data: () => data, ref: docRef(p) } }, params: {} });
  const call = (f, body, auth) => new Promise(resolve => {
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); } };
    f({ method: "POST", body, get: h => h === "Authorization" && auth ? `Bearer ${auth}` : "" }, res);
  });

  console.log("New item gets a photo by itself");
  db["shops/s1/items/rice"] = { name: "Samba Haal 5kg", nameSi: "සම්බා හාල්", price: 1250 };
  await fn.onItemWritten(ev("shops/s1/items/rice", db["shops/s1/items/rice"]));
  check("photo added", db["shops/s1/items/rice"].photo?.url === "https://upload.wikimedia.org/samba.jpg", JSON.stringify(db["shops/s1/items/rice"]));
  check("marked as automatic", db["shops/s1/items/rice"].photoBy === "auto" && db["shops/s1/items/rice"].photoKey === "samba rice");
  check("shared with other shops (cache)", db["photoCache/samba-rice"]?.photo?.url === "https://upload.wikimedia.org/samba.jpg");
  const before = picks.length;
  await fn.onItemWritten(ev("shops/s1/items/rice", db["shops/s1/items/rice"]));
  check("saving the item again doesn't search again", picks.length === before);
  db["shops/s2/items/haal"] = { name: "Samba haal" };
  await fn.onItemWritten(ev("shops/s2/items/haal", db["shops/s2/items/haal"]));
  check("another shop's same item: photo from cache, no Gemini call", db["shops/s2/items/haal"].photo?.url === "https://upload.wikimedia.org/samba.jpg" && picks.length === before);
  db["shops/s1/items/own"] = { name: "Potatoes", photoBy: "owner", photo: { url: "data:image/jpeg;base64,xx", source: "owner" } };
  await fn.onItemWritten(ev("shops/s1/items/own", db["shops/s1/items/own"]));
  check("owner's own photo is never replaced", db["shops/s1/items/own"].photo.source === "owner");
  db["shops/s1/items/leaves"] = { name: "Karapincha" };
  await fn.onItemWritten(ev("shops/s1/items/leaves", db["shops/s1/items/leaves"]));
  check("no match → letter tile stays (photo null)", db["shops/s1/items/leaves"].photo === null && db["shops/s1/items/leaves"].photoBy === "none");
  await fn.onItemWritten(ev("shops/s1/items/gone", null));
  check("deleted item → nothing happens", !db["shops/s1/items/gone"]);

  console.log("Owner buttons");
  check("not signed in → 401", (await call(fn.itemPhoto, { action: "all" })).code === 401);
  let a = await call(fn.itemPhoto, { action: "another", itemId: "rice" }, "owner");
  check("another photo → a different one", a.body.found === true && db["shops/s1/items/rice"].photo.url !== "https://upload.wikimedia.org/samba.jpg" || a.body.found === false, JSON.stringify(a.body));
  db["shops/s1/items/ala"] = { name: "Ala" };
  db["shops/s1/items/milk"] = { name: "Kiri Piti 400g" };
  a = await call(fn.itemPhoto, { action: "all" }, "owner");
  check("find photos for all: fills items without one", a.code === 200 && db["shops/s1/items/ala"].photo?.url === "https://upload.wikimedia.org/potato.jpg" && db["shops/s1/items/milk"].photo?.source === "Open Food Facts", JSON.stringify(a.body));
  check("…but leaves the owner's own photo alone", db["shops/s1/items/own"].photo.source === "owner");
  check("unknown item → 404", (await call(fn.itemPhoto, { action: "find", itemId: "nope" }, "owner")).code === 404);
  check("bad item id → 400", (await call(fn.itemPhoto, { action: "find", itemId: "../x" }, "owner")).code === 400);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
