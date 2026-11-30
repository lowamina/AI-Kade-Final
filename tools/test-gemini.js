// =====================================================
// AI kade - Gemini speed test (run on your laptop)
//   npm run speedtest            → quick test (3 requests)
//   npm run speedtest -- full    → finds what makes the app slow (6 requests)
// Reads the key from functions/.secret.local and the model from functions/.env.
// Never prints your key.
// =====================================================
const fs = require("fs");
const path = require("path");

function readVar(file, name) {
  try {
    const line = fs.readFileSync(path.join(__dirname, "..", "functions", file), "utf8")
      .split(/\r?\n/).find(l => l.startsWith(name + "="));
    return line ? line.slice(name.length + 1).trim() : "";
  } catch {
    return "";
  }
}

const key = readVar(".secret.local", "GEMINI_API_KEY");
const model = readVar(".env", "GEMINI_MODEL") || "gemini-3-flash-preview";
const thinking = readVar(".env", "GEMINI_THINKING") || "minimal";
if (!key) {
  console.log("No key found in functions/.secret.local");
  process.exit(1);
}
const { AGENT_INSTRUCTIONS, AGENT_SCHEMA } = require("../functions/prompts");

// A tiny silent WAV (1 second), the same format the app sends for voice notes
function silentWav(seconds = 1, rate = 16000) {
  const n = seconds * rate, buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVE", 8); buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  return buf.toString("base64");
}

const ITEMS = JSON.stringify([
  { itemId: "bread", name: "Bread", nameSi: "පාන්", unit: "1 loaf", price: 180, qty: 20, inStock: true },
  { itemId: "eggs", name: "Eggs", nameSi: "බිත්තර", unit: "1 egg", price: 45, qty: 30, inStock: true }
]);

async function test(label, { instructions, schema, audio }) {
  const parts = [{ text: `Shop items:\n${ITEMS}\n\nCustomers with credit: ["Sunil aiya"]\n\nInput type: ${audio ? "audio" : "text"}` }];
  parts.push(audio ? { inlineData: { mimeType: "audio/wav", data: silentWav() } } : { text: "Owner says: eka ivarai" });
  const body = {
    contents: [{ role: "user", parts }],
    generationConfig: { temperature: 0.2, thinkingConfig: { thinkingLevel: thinking } }
  };
  if (instructions) body.systemInstruction = { parts: [{ text: instructions }] };
  if (schema) { body.generationConfig.responseMimeType = "application/json"; body.generationConfig.responseSchema = AGENT_SCHEMA; }

  const started = Date.now();
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      signal: AbortSignal.timeout(120000),
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(body)
    });
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    const text = await res.text();
    if (!res.ok) return console.log(`${label}: ERROR ${res.status} after ${seconds}s -> ${text.slice(0, 160)}`);
    const out = (JSON.parse(text).candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("").replace(/\s+/g, " ");
    console.log(`${label}: OK in ${seconds}s -> ${out.slice(0, 90)}`);
  } catch (err) {
    console.log(`${label}: FAILED after ${((Date.now() - started) / 1000).toFixed(1)}s -> ${err.name}`);
  }
}

(async () => {
  console.log(`Model: ${model}  (thinking: ${thinking})`);
  if (process.argv[2] !== "full") {
    console.log("Quick test (3 requests). For the full test run: npm run speedtest -- full\n");
    await test("1. short text only            ", {});
    await test("2. + app instructions         ", { instructions: AGENT_INSTRUCTIONS });
    await test("3. + answer format (= app)    ", { instructions: AGENT_INSTRUCTIONS, schema: true });
    return;
  }
  console.log(`App instructions: ${AGENT_INSTRUCTIONS.length} characters\n`);
  await test("1. short text only            ", {});
  await test("2. + app instructions         ", { instructions: AGENT_INSTRUCTIONS });
  await test("3. + answer format            ", { schema: true });
  await test("4. instructions + format (app)", { instructions: AGENT_INSTRUCTIONS, schema: true });
  await test("5. voice note, no extras      ", { audio: true });
  await test("6. voice note as the app sends", { instructions: AGENT_INSTRUCTIONS, schema: true, audio: true });
})();
