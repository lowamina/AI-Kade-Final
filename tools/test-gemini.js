// =====================================================
// AI kade - quick Gemini speed test (run on your laptop)
//   node tools/test-gemini.js
// Reads the key from functions/.secret.local and the model from functions/.env.
// Sends "pan iwarai" 3 times with different thinking settings and prints
// how long each one takes. Uses 3 of your daily Gemini requests.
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
if (!key) {
  console.log("No key found in functions/.secret.local");
  process.exit(1);
}

async function test(label, generationConfig) {
  const started = Date.now();
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      signal: AbortSignal.timeout(60000),
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: "A shop owner said 'pan iwarai'. Reply in one short sentence: what does it mean?" }] }],
        generationConfig
      })
    });
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    const body = await res.text();
    if (!res.ok) {
      console.log(`${label}: ERROR ${res.status} after ${seconds}s -> ${body.slice(0, 200)}`);
      return;
    }
    const text = JSON.parse(body).candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "(empty)";
    console.log(`${label}: OK in ${seconds}s -> ${text.trim().slice(0, 100)}`);
  } catch (err) {
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    console.log(`${label}: FAILED after ${seconds}s -> ${err.name}: ${err.message}`);
  }
}

(async () => {
  console.log(`Model: ${model}\n`);
  await test("1. default thinking", {});
  await test("2. low thinking    ", { thinkingConfig: { thinkingLevel: "low" } });
  await test("3. minimal thinking", { thinkingConfig: { thinkingLevel: "minimal" } });
})();
