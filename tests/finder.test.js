// Tests for item search across shops + distance (public/js/finder.js)
const fs = require("fs"), vm = require("vm"), path = require("path");
const strip = f => fs.readFileSync(path.join(__dirname, "../public/js", f), "utf8")
  .replace(/^import .*$/gm, "").replace(/^export /gm, "");
const ctx = {};
vm.runInNewContext(strip("names.js") + "\n" + strip("finder.js") +
  "\nthis.api = { itemMatches, distanceKm, formatKm, walkTime, findShops };", ctx);
const { itemMatches, distanceKm, formatKm, walkTime, findShops } = ctx.api;

let pass = 0, fail = 0;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? "✓" : "✗"} ${label}${ok ? "" : `  → got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

const potato = { name: "Potatoes", nameSi: "අල", unit: "1 kg" };
const sugar = { name: "Sugar", nameSi: "සීනි" };
const bread = { name: "Bread", nameSi: "පාන්" };
const dhal = { name: "Red dhal", nameSi: "පරිප්පු" };
const eggs = { name: "Eggs" };
const tomato = { name: "Tomato" };

// ---- item matching ----
check("ala → Potatoes", itemMatches(potato, "ala"), true);
check("Ala (capital) → Potatoes", itemMatches(potato, "Ala"), true);
check("අල → Potatoes", itemMatches(potato, "අල"), true);
check("potatoes → Potatoes", itemMatches(potato, "potatoes"), true);
check("potato → Potatoes", itemMatches(potato, "potato"), true);
check("pota (typing) → Potatoes", itemMatches(potato, "pota"), true);
check("urulaikilangu (Tamil) → Potatoes", itemMatches(potato, "urulaikilangu"), true);
check("sini → Sugar", itemMatches(sugar, "sini"), true);
check("seeni → Sugar", itemMatches(sugar, "seeni"), true);
check("සීනි → Sugar", itemMatches(sugar, "සීනි"), true);
check("paan → Bread", itemMatches(bread, "paan"), true);
check("parippu → Red dhal", itemMatches(dhal, "parippu"), true);
check("dhal → Red dhal", itemMatches(dhal, "dhal"), true);
check("biththara → Eggs", itemMatches(eggs, "biththara"), true);
check("egg → Eggs", itemMatches(eggs, "egg"), true);
check("thakkali → Tomato", itemMatches(tomato, "thakkali"), true);
check("ala does not match Sugar", itemMatches(sugar, "ala"), false);
check("sini does not match Potatoes", itemMatches(potato, "sini"), false);
check("bread does not match Potatoes", itemMatches(potato, "bread"), false);
check("empty search matches everything", itemMatches(potato, ""), true);

// ---- distance ----
const malabe = { lat: 6.9147, lng: 79.9727 };
const kaduwela = { lat: 6.9310, lng: 79.9840 };
const km = distanceKm(malabe, kaduwela);
check("Malabe → Kaduwela about 2.2 km", km > 2.0 && km < 2.4, true);
check("no location → null", distanceKm(null, malabe), null);
check("shop without lat → null", distanceKm(malabe, { lat: null, lng: null }), null);
check("format 0.38 km", formatKm(0.38), "0.4 km");
check("format 12.3 km", formatKm(12.3), "12 km");
check("format 0.05 km", formatKm(0.05), "50 m");
check("walk 0.4 km", walkTime(0.4), "5 min walk");
check("no walk time when far", walkTime(5), "");

// ---- findShops ----
const shops = [
  { id: "far", name: "Siri Stores", lat: 6.95, lng: 79.99, type: "Groceries" },
  { id: "near", name: "Namal ge Kade", lat: 6.915, lng: 79.973, type: "Groceries" },
  { id: "nolocation", name: "Best Bakers", type: "Bakery" },
  { id: "mid", name: "Green Mart", lat: 6.925, lng: 79.98, type: "Fruits & Veg" }
];
const items = {
  far: [{ ...potato, inStock: false }],
  near: [{ ...potato, price: 320 }, bread],
  nolocation: [bread],
  mid: [{ ...potato, price: 300 }, sugar]
};
let r = findShops(shops, items, "", malabe);
check("no search → all 4 shops", r.results.length, 4);
check("no search → nearest first, no location last", r.results.map(x => x.shop.id), ["near", "mid", "far", "nolocation"]);
r = findShops(shops, items, "ala", malabe);
check("ala → only shops with potatoes in stock", r.results.map(x => x.shop.id), ["near", "mid"]);
check("ala → sold out at Siri Stores", r.soldOutAt.map(s => s.id), ["far"]);
check("ala → price on the card", r.results[1].matches[0].price, 300);
r = findShops(shops, items, "namal", malabe);
check("shop name search", r.results.map(x => x.shop.id), ["near"]);
r = findShops(shops, items, "", malabe, "Bakery");
check("type chip Bakery", r.results.map(x => x.shop.id), ["nolocation"]);
r = findShops(shops, items, "", null);
check("no customer location → sorted by name", r.results.map(x => x.shop.name), ["Best Bakers", "Green Mart", "Namal ge Kade", "Siri Stores"]);
check("no customer location → no km", r.results[0].km, null);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
