// Tests for the instant understanding (no internet or AI needed)
//   node tests/quick.test.js
const { quickUnderstand, quickAsk } = require("../functions/quick");

const items = [
  { itemId: "bread", name: "Bread", nameSi: "පාන්", price: 180, inStock: true },
  { itemId: "eggs", name: "Eggs", nameSi: "බිත්තර", price: 45, inStock: true },
  { itemId: "sugar", name: "Sugar", nameSi: "සීනි", price: 280, inStock: false },
  { itemId: "milk-packet", name: "Milk packet", nameSi: "කිරි පැකට්", price: 120, inStock: true },
  { itemId: "coconut-oil", name: "Coconut oil", nameSi: "පොල් තෙල්", price: 900, inStock: true }
];
const customers = ["Sunil aiya", "Nimal mama"];

let pass = 0, fail = 0;
function check(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log("  ✓", name); }
  else { fail++; console.log("  ✗", name, "\n      got: ", g, "\n      want:", w); }
}
const acts = t => { const r = quickUnderstand(t, items, customers); return r ? r.actions : null; };

console.log("Stock - Singlish");
check("pan iwarai", acts("pan iwarai"), [{ type: "set_stock", itemId: "bread", inStock: false }]);
check("Pan Ivarai (caps)", acts("Pan Ivarai"), [{ type: "set_stock", itemId: "bread", inStock: false }]);
check("bithtara 30k awa", acts("bithtara 30k awa"), [{ type: "add_qty", itemId: "eggs", qty: 30 }]);
check("sini awa (no number = back in stock)", acts("sini awa"), [{ type: "set_stock", itemId: "sugar", inStock: true }]);
check("sini 300 karanna", acts("sini 300 karanna"), [{ type: "set_price", itemId: "sugar", price: 300 }]);
check("two in one", acts("pan iwarai, bithtara 30k awa"), [{ type: "set_stock", itemId: "bread", inStock: false }, { type: "add_qty", itemId: "eggs", qty: 30 }]);
check("'saha' joins", acts("pan iwarai saha bithtara 12 awa"), [{ type: "set_stock", itemId: "bread", inStock: false }, { type: "add_qty", itemId: "eggs", qty: 12 }]);
check("kiri packet 10k awa (2-word item)", acts("kiri packet 10k awa"), [{ type: "add_qty", itemId: "milk-packet", qty: 10 }]);

console.log("Stock - Sinhala script");
check("පාන් ඉවරයි", acts("පාන් ඉවරයි"), [{ type: "set_stock", itemId: "bread", inStock: false }]);
check("බිත්තර 20ක් ආවා", acts("බිත්තර 20ක් ආවා"), [{ type: "add_qty", itemId: "eggs", qty: 20 }]);
check("අද පාන් ඉවරයි, බිත්තර 20ක් ආවා", acts("අද පාන් ඉවරයි, බිත්තර 20ක් ආවා"), [{ type: "set_stock", itemId: "bread", inStock: false }, { type: "add_qty", itemId: "eggs", qty: 20 }]);

console.log("Stock - Tamil");
check("முட்டை 24 வந்துச்சு", acts("முட்டை 24 வந்துச்சு"), [{ type: "add_qty", itemId: "eggs", qty: 24 }]);
check("paan mudinjuthu", acts("paan mudinjuthu"), [{ type: "set_stock", itemId: "bread", inStock: false }]);
check("சீனி முடிஞ்சுது", acts("சீனி முடிஞ்சுது"), [{ type: "set_stock", itemId: "sugar", inStock: false }]);

console.log("New items (not in the list) - must NOT swap");
check("pol gedi 10k awa → new Coconut, not bread", acts("pol gedi 10k awa"), [{ type: "add_item", name: "Coconut", nameSi: "පොල්", qty: 10, price: null, inStock: true }]);
check("pol thel stays Coconut oil (longest match)", acts("pol thel 3k awa"), [{ type: "add_qty", itemId: "coconut-oil", qty: 3 }]);
check("lunu 5 awa → new Salt", acts("lunu 5 awa"), [{ type: "add_item", name: "Salt", nameSi: "ලුණු", qty: 5, price: null, inStock: true }]);
check("pol iwarai (not in list) → AI decides", acts("pol iwarai"), null);

console.log("Team instruction phrases");
check("paan okkoma iwara una → out of stock", acts("paan okkoma iwara una"), [{ type: "set_stock", itemId: "bread", inStock: false }]);
check("pan 5k wikununa → sold, subtract 5", acts("pan 5k wikununa"), [{ type: "remove_qty", itemId: "bread", qty: 5 }]);
check("බිත්තර 6ක් විකුණුවා (Sinhala) → subtract 6", acts("බිත්තර 6ක් විකුණුවා"), [{ type: "remove_qty", itemId: "eggs", qty: 6 }]);
check("paan thawa tikak ithurui (low, no number) → AI asks", acts("paan thawa tikak ithurui"), null);
check("biththara 20k awa, habai 5k kadila (damaged) → AI asks", acts("biththara 20k awa, habai 5k kadila"), null);
check("vittara 12 awa (spelling variant) → Eggs +12", acts("vittara 12 awa"), [{ type: "add_qty", itemId: "eggs", qty: 12 }]);
check("bun 10k awa (not in list) → new Buns", acts("bun 10k awa"), [{ type: "add_item", name: "Buns", nameSi: "බන්", qty: 10, price: null, inStock: true }]);

console.log("Naya pota");
check("sunil aiyata 500k naya", acts("sunil aiyata 500k naya"), [{ type: "add_credit", customer: "Sunil aiya", amount: 500 }]);
check("nimal mama 250k gewwa", acts("nimal mama 250k gewwa"), [{ type: "add_payment", customer: "Nimal mama", amount: 250 }]);
check("new customer kamal 750 naya", acts("kamal 750 naya"), [{ type: "add_credit", customer: "Kamal", amount: 750 }]);
check("සුනිල් අයියාට 500ක් නය", acts("සුනිල් අයියාට 500ක් නය"), [{ type: "add_credit", customer: "සුනිල් අයියා", amount: 500 }]);
check("Tamil: ravi anna 300 kadan", acts("ravi anna 300 kadan"), [{ type: "add_credit", customer: "Ravi anna", amount: 300 }]);
check("SUNIL AIYA 100 gewwa (existing name kept)", acts("SUNIL AIYA 100 gewwa"), [{ type: "add_payment", customer: "Sunil aiya", amount: 100 }]);

check("rupiyal + nayai", acts("Sunil aiya rupiyal 500k nayai."), [{ type: "add_credit", customer: "Sunil aiya", amount: 500 }]);
check("Rs. 500 naya", acts("Nimal mamata Rs. 500 naya"), [{ type: "add_credit", customer: "Nimal mama", amount: 500 }]);
check("rupiyal gewwa", acts("Nimal mama rupiyal 200k gewwa"), [{ type: "add_payment", customer: "Nimal mama", amount: 200 }]);
check("kilo ekak wikuna (no item) → AI", acts("kilo ekak wikuna"), null);
check("10k badu naya (goods, not rupees) → AI", acts("Samantha 10k badu nayata gaththa"), null);
check("sini 2k naya (item count, not rupees) → AI", acts("Samantha sini 2k nayata"), null);

console.log("Unclear → goes to the AI (never guesses)");
check("eka ivarai", acts("eka ivarai"), null);
check("hello", acts("hello"), null);
check("no number naya", acts("sunil naya"), null);
check("two numbers", acts("sini kilo 2 300 karanna"), null);
check("mixed actions", acts("pan awa iwarai"), null);
check("empty", acts(""), null);

console.log("Customer questions (Ask the kade)");
const ask = q => { const r = quickAsk(q, items); return r ? [r.status, r.reply] : null; };
check("bithtara thiyenawada?", ask("bithtara thiyenawada?"), ["in_stock", "ඔව්, බිත්තර තියෙනවා (Rs. 45)."]);
check("sini thiyenawada?", ask("sini thiyenawada?"), ["out_of_stock", "සමාවෙන්න, සීනි දැනට ඉවරයි."]);
check("lunu thiyenawada? (not sold)", ask("lunu thiyenawada?"), ["not_sold", "සමාවෙන්න, අපි ලුණු විකුණන්නේ නැහැ."]);
check("Tamil: முட்டை இருக்கா?", ask("முட்டை இருக்கா?"), ["in_stock", "ஆம், Eggs இருக்கு (Rs. 45)."]);
check("English: do you have bread", ask("do you have bread"), ["in_stock", "Yes, Bread is in stock (Rs. 180)."]);
check("Tamil: சீனி இருக்கா? (out)", ask("சீனி இருக்கா?"), ["out_of_stock", "மன்னிக்கவும், Sugar இப்போது இல்லை."]);
check("not a question → AI", ask("hello"), null);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
