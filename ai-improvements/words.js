// AI Kade — shared retail vocabulary for quick.js and Gemini.
// Keep aliases specific to one product. Do not use this as a product catalogue.
const ITEM_WORDS = {
  "Bread": ["bread", "pan", "paan", "paanu", "පාන්", "பாண்"],
  "Buns": ["bun", "buns", "bunis", "බන්", "பன்"],
  "Eggs": ["eggs", "egg", "bithtara", "biththara", "bittara", "vittara", "බිත්තර", "muttai", "முட்டை"],
  "Sugar": ["sugar", "sini", "seeni", "සීනි", "சீனி", "sakkarai", "சர்க்கரை"],
  "Dhal": ["dhal", "dal", "parippu", "පරිප්පු", "paruppu", "பருப்பு"],
  "Rice": ["rice", "haal", "hal", "sahal", "සහල්", "හාල්", "arisi", "அரிசி"],
  "Milk powder": ["milk powder", "kiri piti", "kiripiti", "කිරිපිටි", "paal maa", "பால் மா", "කිරි පිටි", "paal maavu", "பால் மாவு"],
  "Milk packet": ["milk packet", "kiri packet", "කිරි පැකට්", "paal packet", "பால் பக்கெட்", "பால் பாக்கெட்"],
  "Coconut": ["coconut", "coconuts", "pol", "පොල්", "thengai", "thenkai", "தேங்காய்"],
  "Coconut oil": ["coconut oil", "pol thel", "පොල් තෙල්", "thengai ennai", "தேங்காய் எண்ணெய்", "polthel", "පොල්තෙල්"],
  "Salt": ["salt", "lunu", "ලුණු", "uppu", "உப்பு"],
  "Onions": ["onion", "onions", "loonu", "lūnu", "ලූනු", "vengayam", "வெங்காயம்", "ලූණු"],
  "Potatoes": ["potato", "potatoes", "ala", "අල", "urulaikilangu", "உருளைக்கிழங்கு", "arthapal", "අර්තාපල්"],
  "Chilli powder": ["chilli powder", "miris kudu", "මිරිස් කුඩු", "milagai thool", "மிளகாய் தூள்", "miriskudu", "chili powder"],
  "Tea leaves": ["tea", "tea leaves", "tea kola", "the kola", "thé kola", "තේ කොළ", "theyilai", "தேயிலை", "thekola", "තේකොළ"],
  "Soap": ["soap", "saban", "සබන්", "sopu", "சோப்பு"],
  "Biscuits": ["biscuit", "biscuits", "biskat", "බිස්කට්", "பிஸ்கட்", "biskut", "பிஸ்கட்டு"],
  "Gas cylinder": ["gas", "gas cylinder", "ගෑස්", "கேஸ்"],
  "Fresh milk": ["fresh milk", "elakiri", "ela kiri", "එළකිරි", "එළ කිරි", "pasum paal", "பசும்பால்"],
  "Wheat flour": ["wheat flour", "paan piti", "pan piti", "පාන් පිටි", "තිරිඟු පිටි", "gothumai maavu", "கோதுமை மாவு"],
  "Rice flour": ["rice flour", "haal piti", "hal piti", "හාල් පිටි", "arisi maavu", "அரிசி மாவு"],
  "Red dhal": ["red dhal", "rathu parippu", "රතු පරිප්පු", "சிவப்பு பருப்பு"],
  "Samba rice": ["samba rice", "samba haal", "සම්බා හාල්", "සම්බා සහල්", "samba arisi", "சம்பா அரிசி"],
  "Nadu rice": ["nadu rice", "nadu haal", "නාඩු හාල්", "නාඩු සහල්"],
  "Garlic": ["garlic", "sudu loonu", "සුදු ලූනු", "සුදුළූණු", "poondu", "பூண்டு"],
  "Ginger": ["ginger", "inguru", "ඉඟුරු", "inji", "இஞ்சி"],
  "Turmeric powder": ["turmeric powder", "kaha kudu", "කහ කුඩු", "manjal thool", "மஞ்சள் தூள்"],
  "Black pepper": ["black pepper", "gammiris", "ගම්මිරිස්", "milagu", "மிளகு"],
  "Chocolate": ["chocolate", "chocolates", "choklat", "චොකලට්", "சாக்லேட்"],
  "Noodles": ["noodles", "noodle", "නූඩ්ල්ස්", "நூடுல்ஸ்"],
  "Mango juice": ["mango juice", "amba juice", "අඹ ජූස්", "maampazha juice", "மாம்பழச் சாறு"],
  "Bottled water": ["bottled water", "water bottle", "wathura bothal", "වතුර බෝතල්", "தண்ணீர் பாட்டில்"],
  "Washing powder": ["washing powder", "laundry powder", "රෙදි සෝදන කුඩු", "சலவைத் தூள்"],
  "Toothpaste": ["toothpaste", "dath beheth", "දත් බෙහෙත්", "parpasai", "பற்பசை"],
  "Shampoo": ["shampoo", "ෂැම්පු", "ஷாம்பு"]
};

const ACTION_WORDS = {
  out: ["iwarai", "ivarai", "iwara", "ivara", "iwaray", "ivaray", "ඉවරයි", "ඉවර", "nehe", "naha", "නැහැ", "නෑ",
    "mudinjuthu", "mudinjathu", "mudinjidichu", "mudinthathu", "முடிஞ்சுது", "முடிந்தது", "illai", "illa", "இல்லை", "இல்ல",
    "stock na", "stock nehe", "out", "finished", "sold out", "over", "out of stock", "තොගය ඉවරයි"],
  came: ["awa", "aawa", "ava", "ආවා", "genawa", "gennuwa", "ගෙනාවා", "aragena", "vanthuchu", "vanthathu", "vandhuchu",
    "வந்துச்சு", "வந்தது", "came", "arrived", "received", "vandhathu", "aluthen awa", "අලුතින් ආවා"],
  credit: ["naya", "naye", "nayata", "නය", "නයට", "kadan", "kadana", "கடன்", "credit", "on credit", "ණය", "ණයට"],
  sold: ["wikununa", "vikununa", "wikunuwa", "vikunuwa", "විකුණුවා", "විකිණුණා", "vithuchu", "vitthuchu", "விற்றது",
    "விற்றுச்சு", "sold"],
  paid: ["gewwa", "gevva", "geuwa", "ගෙව්වා", "kuduthaan", "kuduththar", "kuduthar", "koduthar", "குடுத்தார்",
    "கொடுத்தார்", "paid", "paid back", "settled", "repayment"],
  price: ["mila", "මිල", "ganan", "ගණන", "price", "vilai", "விலை", "karanna", "කරන්න", "kalaa", "set"]
};

// These hints are for Gemini, not additional fast-path actions.
const STOCK_PHRASES = [
  ["okkoma iwara una", "all stock is finished (out of stock)"],
  ["badu iwara wela", "stock is finished (out of stock)"],
  ["stock na", "out of stock"],
  ["tikak ithurui", "some stock is left (low stock, NOT out of stock)"],
  ["stock adui", "low stock (NOT out of stock)"],
  ["aluthen awa", "new stock has arrived"],
  ["wikununa", "items were sold (subtract from stock)"],
  ["habai / kadila", "but / broken (damaged items)"],
  ["thawa 5k ithurui / තව 5ක් ඉතුරුයි", "5 remaining in total; set quantity, not add"],
  ["stock ekata ekathu karanna / තොගයට එකතු කරන්න", "add the stated quantity"],
  ["stock eken adu karanna / තොගයෙන් අඩු කරන්න", "deduct the stated quantity after checking stock"],
  ["கையிருப்பு குறைவு", "low stock, not out of stock"],
  ["மீதம் 5", "5 remaining in total"],
  ["காலாவதி / කල් ඉකුත්", "expired; do not add to sellable inventory"],
  ["kilo / kg / කිලෝ / கிலோ", "kilograms; preserve fractional amounts"],
  ["gram / g / ග්‍රෑම් / கிராம்", "grams; never treat as kilograms without conversion"],
  ["bottle / bothal / බෝතල්", "bottles, not litres unless explicitly converted"],
  ["rotti / ரொட்டி", "may refer to roti or bread; clarify rather than substitute"],
  ["ewwa", "may mean sent; do not assume a repayment"],
  ["naya gewwa / ණය ගෙව්වා", "debt repayment, not a new credit entry"]
];

module.exports = { ITEM_WORDS, ACTION_WORDS, STOCK_PHRASES };
