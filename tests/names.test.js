// Tests for naya customer name matching (public/js/names.js)
// The duplicate "Kamal" bug: one person must always stay one customer.
const fs = require("fs"), vm = require("vm"), path = require("path");
const src = fs.readFileSync(path.join(__dirname, "../public/js/names.js"), "utf8").replace(/^export /gm, "");
const ctx = {}; vm.runInNewContext(src + "\nthis.api = { nameParts, nameKey, findCustomer };", ctx);
const { nameParts, findCustomer } = ctx.api;

let pass = 0, fail = 0;
const check = (label, got, want) => {
  const ok = got === want;
  ok ? pass++ : fail++;
  console.log(`${ok ? "✓" : "✗"} ${label}${ok ? "" : `  → got ${got}, want ${want}`}`);
};
const customers = [
  { id: "kamal", name: "Kamal" },
  { id: "sunil-aiya", name: "Sunil aiya" },
  { id: "ravi", name: "Ravi", aliases: ["ரவி"] },
  { id: "kamala-akka", name: "Kamala akka" },
  { id: "nimal-mama", name: "Nimal mama" },
  { id: "nimal-aiya", name: "Nimal aiya" }
];
const who = name => {
  const r = findCustomer(name, customers);
  return r.match ? "match:" + r.match.id : r.similar ? "ask:" + r.similar.map(c => c.id).join(",") : "new";
};

console.log("Same person → always the same customer");
for (const n of ["Kamal", "kamal", "KAMAL", " Kamal ", "Kamal ta", "Kamal ge", "Kamal aiyata", "Kamal aiya",
                 "කමල්", "කමල්ට", "කමල්ගේ", "கமல்", "Kamall"]) check(`"${n}" → Kamal`, who(n), "match:kamal");
for (const n of ["Sunil", "sunil aiya", "Sunil aiyata", "sunil aiyage", "සුනිල් අයියා", "සුනිල් අයියාට"])
  check(`"${n}" → Sunil aiya`, who(n), "match:sunil-aiya");
for (const n of ["Ravi", "Ravikku", "Ravi ki", "ரவிக்கு", "ரவி"]) check(`"${n}" → Ravi`, who(n), "match:ravi");
check(`"Kamala" → Kamala akka (not Kamal)`, who("Kamala"), "match:kamala-akka");

console.log("Not sure → ask the owner, never merge silently");
check(`"Sunil akka" (different title) → ask`, who("Sunil akka"), "ask:sunil-aiya");
check(`"Kamal Perera" → ask`, who("Kamal Perera"), "ask:kamal");
check(`"Nimal" (two Nimals) → ask between both`, who("Nimal"), "ask:nimal-mama,nimal-aiya");

console.log("Someone else → a new customer");
check(`"Saman" → new`, who("Saman"), "new");
check(`"Nuwan" → new`, who("Nuwan"), "new");
check(`new customer name is tidy: "saman perera ta" → "Saman Perera"`, nameParts("saman perera ta").display, "Saman Perera");
check(`"Kamal aiyata" keeps the title: "Kamal aiya"`, nameParts("Kamal aiyata").display, "Kamal aiya");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
