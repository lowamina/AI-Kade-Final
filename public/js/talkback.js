// =====================================================
// AI kade - Talk back: the owner chat reads its replies aloud (owner's choice, off by default)
// Uses the phone's own voices (free, works offline). Sinhala / Tamil need the phone to
// have that voice (Android: "Speech Services by Google"); we tell the owner if it's missing.
// =====================================================
const KEY = "aikade-talkback";

export const talkbackOn = () => { try { return localStorage.getItem(KEY) === "1"; } catch { return false; } };
export function setTalkback(on) {
  try { localStorage.setItem(KEY, on ? "1" : "0"); } catch { /* ignore */ }
  if (!on) stopTalking();
}
export const canTalk = () => typeof window !== "undefined" && "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;

// Which language is this text? Sinhala / Tamil letters, else English
export function langOf(text) {
  if (/[\u0D80-\u0DFF]/.test(text)) return "si";
  if (/[\u0B80-\u0BFF]/.test(text)) return "ta";
  return "en";
}
const TAGS = { si: ["si-LK", "si"], ta: ["ta-LK", "ta-IN", "ta"], en: ["en-LK", "en-IN", "en-GB", "en-US", "en"] };
const RUPEES = { si: "රුපියල් ", ta: "ரூபாய் ", en: "rupees " };

// Read prices and short forms the way people say them
export function speakable(text, lang = langOf(text)) {
  return String(text)
    .replace(/(?:Rs|රු|ரூ)\.?\s*(?=\d)/giu, RUPEES[lang])
    .replace(/(\d),(?=\d{3}\b)/g, "$1")                           // 1,250 → 1250
    .replace(/\bkg\b/gi, lang === "en" ? "kilos" : "kg")
    .replace(/[•*_#>]/g, " ")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function voicesNow() {
  return new Promise(resolve => {
    const v = speechSynthesis.getVoices();
    if (v.length) return resolve(v);
    const done = () => resolve(speechSynthesis.getVoices());
    speechSynthesis.addEventListener("voiceschanged", done, { once: true });
    setTimeout(done, 1200);
  });
}
export async function voiceFor(lang) {
  if (!canTalk()) return null;
  const voices = await voicesNow();
  for (const tag of TAGS[lang]) {
    const v = voices.find(x => x.lang?.toLowerCase().replace("_", "-") === tag.toLowerCase())
      || voices.find(x => x.lang?.toLowerCase().startsWith(tag.toLowerCase()));
    if (v) return v;
  }
  return null;
}

export function stopTalking() { if (canTalk()) speechSynthesis.cancel(); }

// Speak one reply. Returns { ok, lang, missingVoice }
export async function say(text) {
  if (!canTalk() || !text) return { ok: false, lang: null, missingVoice: false };
  const lang = langOf(text);
  const voice = await voiceFor(lang);
  stopTalking();
  const u = new SpeechSynthesisUtterance(speakable(text, lang));
  u.lang = voice?.lang || TAGS[lang][0];
  if (voice) u.voice = voice;
  u.rate = lang === "en" ? 1 : 0.95;
  speechSynthesis.speak(u);
  return { ok: true, lang, missingVoice: !voice && lang !== "en" };
}
