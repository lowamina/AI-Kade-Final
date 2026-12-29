// =====================================================
// AI kade - backup AI through Roar AI (OpenAI-compatible API)
//
// Gemini stays the main AI. Only when Google's Gemini fails (busy, slow,
// out of credit) does the same request go to Roar AI, which runs Gemini too
// (gemini-3.8-flash by default) and other models on one key.
//
// Same input as callGemini: { instructions, parts, schema }
//   parts = Gemini-style: { text } or { inlineData: { mimeType, data } }
// Same output: the parsed JSON object.
// Voice notes: Roar's chat models take text and photos, so audio is first
// turned into text with Roar's speech-to-text model, then sent as text.
// =====================================================

// Gemini's schema ("OBJECT", nullable) → a short description the model can follow
function schemaHint(schema) {
  const walk = s => {
    if (!s) return "any";
    const t = String(s.type || "").toLowerCase();
    const nul = s.nullable ? " or null" : "";
    if (s.enum) return s.enum.map(v => JSON.stringify(v)).join(" | ") + nul;
    if (t === "object") {
      const req = new Set(s.required || []);
      return "{ " + Object.entries(s.properties || {})
        .map(([k, v]) => `"${k}"${req.has(k) ? "" : "?"}: ${walk(v)}`).join(", ") + " }" + nul;
    }
    if (t === "array") return `[ ${walk(s.items)} ]` + nul;
    return (t === "integer" ? "integer" : t || "any") + nul;
  };
  return walk(schema);
}

// First {...} or [...] in the answer (models sometimes wrap JSON in ``` fences)
function parseJson(text) {
  const t = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try { return JSON.parse(t); } catch { /* look inside */ }
  const start = t.search(/[{[]/);
  const end = Math.max(t.lastIndexOf("}"), t.lastIndexOf("]"));
  if (start >= 0 && end > start) return JSON.parse(t.slice(start, end + 1));
  throw new Error("Roar AI answered without JSON");
}

const isAudio = p => p?.inlineData && /^audio\//.test(p.inlineData.mimeType || "");
const isImage = p => p?.inlineData && /^image\//.test(p.inlineData.mimeType || "");

// Speech → text (for voice notes). Returns the words heard.
async function transcribe(part, cfg, fetchFn) {
  const bytes = Buffer.from(part.inlineData.data, "base64");
  const ext = (part.inlineData.mimeType.split("/")[1] || "wav").replace("mpeg", "mp3");
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: part.inlineData.mimeType }), `voice.${ext}`);
  form.append("model", cfg.sttModel);
  form.append("prompt", "A Sri Lankan shop owner speaking Sinhala, Singlish, Tamil or English about stock, prices and customers' credit (naya).");
  const res = await fetchFn(`${cfg.baseUrl}/audio/transcriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.apiKey}` },
    body: form,
    signal: AbortSignal.timeout(60000)
  });
  if (!res.ok) throw new Error(`Roar AI error ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const json = await res.json();
  return String(json.text || "").trim();
}

// cfg: { baseUrl, apiKey, model, sttModel }
async function callRoar({ instructions, parts, schema }, cfg, fetchFn = fetch) {
  if (!cfg.apiKey || cfg.apiKey === "none") throw new Error("Roar AI backup is not set up (ROAR_API_KEY)");
  const content = [];
  for (const p of parts) {
    if (isAudio(p)) {
      const heard = await transcribe(p, cfg, fetchFn);
      content.push({ type: "text", text: `Voice note (speech-to-text, may have small mistakes): "${heard}"` });
    } else if (isImage(p)) {
      content.push({ type: "image_url", image_url: { url: `data:${p.inlineData.mimeType};base64,${p.inlineData.data}` } });
    } else if (p?.text) {
      content.push({ type: "text", text: p.text });
    }
  }
  const system = `${instructions}\n\n# ANSWER FORMAT\nReply with ONLY one JSON value, no other text, in this shape:\n${schemaHint(schema)}`;
  const res = await fetchFn(`${cfg.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({
      model: cfg.model,
      temperature: 0.2,
      max_tokens: 2000,
      response_format: { type: "json_object" },
      messages: [{ role: "system", content: system }, { role: "user", content }]
    }),
    signal: AbortSignal.timeout(60000)
  });
  if (!res.ok) throw new Error(`Roar AI error ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const json = await res.json();
  const text = json.choices?.[0]?.message?.content;
  if (!text) throw new Error("Roar AI returned an empty answer");
  return parseJson(text);
}

module.exports = { callRoar, schemaHint, parseJson };
