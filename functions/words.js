// =====================================================
// AI kade - shared kade vocabulary (Sinhala, Singlish, Tamil, Tanglish)
// Used by the instant understanding (quick.js) and given to Gemini as hints.
// Add words here if your shop uses others.
// =====================================================

// English item name → words people use for it
const ITEM_WORDS = {
  "Bread":        ["bread", "pan", "paan", "paanu", "පාන්", "பாண்", "ரொட்டி", "rotti"],
  "Buns":         ["bun", "buns", "bunis", "බන්", "பன்"],
  "Eggs":         ["eggs", "egg", "bithtara", "biththara", "bittara", "vittara", "බිත්තර", "muttai", "முட்டை"],
  "Sugar":        ["sugar", "sini", "seeni", "සීනි", "சீனி", "sakkarai", "சர்க்கரை"],
  "Dhal":         ["dhal", "dal", "parippu", "පරිප්පු", "paruppu", "பருப்பு"],
  "Rice":         ["rice", "haal", "hal", "sahal", "සහල්", "හාල්", "arisi", "அரிசி"],
  "Milk powder":  ["milk powder", "kiri piti", "kiripiti", "කිරිපිටි", "paal maa", "பால் மா"],
  "Milk packet":  ["milk packet", "kiri packet", "කිරි පැකට්", "paal packet", "பால் பக்கெட்"],
  "Coconut":      ["coconut", "coconuts", "pol", "පොල්", "thengai", "thenkai", "தேங்காய்"],
  "Coconut oil":  ["coconut oil", "pol thel", "පොල් තෙල්", "thengai ennai", "தேங்காய் எண்ணெய்"],
  "Salt":         ["salt", "lunu", "ලුණු", "uppu", "உப்பு"],
  "Onions":       ["onion", "onions", "loonu", "lūnu", "ලූනු", "vengayam", "வெங்காயம்"],
  "Potatoes":     ["potato", "potatoes", "ala", "අල", "urulaikilangu", "உருளைக்கிழங்கு"],
  "Chilli powder":["chilli powder", "miris kudu", "මිරිස් කුඩු", "milagai thool", "மிளகாய் தூள்"],
  "Tea leaves":   ["tea", "tea leaves", "tea kola", "the kola", "thé kola", "තේ කොළ", "theyilai", "தேயிலை"],
  "Soap":         ["soap", "saban", "සබන්", "sopu", "சோப்பு"],
  "Biscuits":     ["biscuit", "biscuits", "biskat", "බිස්කට්", "பிஸ்கட்"],
  "Gas cylinder": ["gas", "gas cylinder", "ගෑස්", "கேஸ்"]
};

// What happened → words that say it
const ACTION_WORDS = {
  out:    ["iwarai", "ivarai", "iwara", "ivara", "iwaray", "ivaray", "ඉවරයි", "ඉවර", "nehe", "naha", "නැහැ", "නෑ",
           "mudinjuthu", "mudinjathu", "mudinjidichu", "mudinthathu", "முடிஞ்சுது", "முடிந்தது", "illai", "illa", "இல்லை", "இல்ல",
           "stock na", "stock nehe", "out", "finished", "sold out", "over"],
  came:   ["awa", "aawa", "ava", "ආවා", "genawa", "gennuwa", "ගෙනාවා", "aragena", "vanthuchu", "vanthathu", "vandhuchu",
           "வந்துச்சு", "வந்தது", "came", "arrived", "received"],
  credit: ["naya", "naye", "nayai", "nayak", "nayata", "නය", "නයයි", "නයට", "kadan", "kadana", "கடன்", "credit", "on credit"],
  sold:   ["wikununa", "vikununa", "wikunuwa", "vikunuwa", "විකුණුවා", "විකිණුණා", "vithuchu", "vitthuchu", "விற்றது",
           "விற்றுச்சு", "sold"],
  paid:   ["gewwa", "gevva", "geuwa", "ewwa", "ගෙව්වා", "kuduthaan", "kuduththar", "kuduthar", "koduthar", "koduththar", "koduththaar", "kuduththaar", "koduthaar", "குடுத்தார்",
           "கொடுத்தார்", "paid", "paid back", "settled"],
  price:  ["mila", "මිල", "ganan", "ගණන", "price", "vilai", "விலை", "karanna", "කරන්න", "kalaa", "set"]
};

// Common stock phrases and what they mean (given to Gemini as hints)
const STOCK_PHRASES = [
  ["okkoma iwara una", "all stock is finished (out of stock)"],
  ["badu iwara wela", "stock is finished (out of stock)"],
  ["stock na", "out of stock"],
  ["tikak ithurui", "some stock is left (low stock, NOT out of stock)"],
  ["stock adui", "low stock (NOT out of stock)"],
  ["aluthen awa", "new stock has arrived"],
  ["wikununa", "items were sold (subtract from stock)"],
  ["habai / kadila", "but / broken (damaged items)"]
];

module.exports = { ITEM_WORDS, ACTION_WORDS, STOCK_PHRASES };
