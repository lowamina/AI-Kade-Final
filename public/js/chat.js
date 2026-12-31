// =====================================================
// AI kade - Chat tab: voice notes, bill photos, typed messages
// Sends to /api/agent (Gemini). Shows the suggested changes.
// Nothing is saved until the owner taps ✅ Save.
// =====================================================
import {
  db, doc, writeBatch, increment, serverTimestamp, callApi, esc, rs, slug
} from "./firebase.js";
import { audioToWav, imageToJpeg } from "./media.js";
import { talkbackOn, setTalkback, canTalk, say, stopTalking } from "./talkback.js";
import { cleanUnit, qtyText, perUnit } from "./units.js";
import { getItems } from "./stock.js";
import { getCustomers, balanceOf, nayaEntryWrite, resolveCustomer, newCustomer, existingCustomer } from "./naya.js";

const MIC_ICON = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';

export function initChat(uid) {
  const chat = document.getElementById("chat");
  const micBtn = document.getElementById("micBtn");
  const sendBtn = document.getElementById("sendBtn");
  const textInput = document.getElementById("textInput");
  const photoInput = document.getElementById("photoInput");
  const chatForm = document.getElementById("chatForm");
  let busy = false;

  function addBubble(html, from) {
    const div = document.createElement("div");
    div.className = `bubble ${from}`;
    div.innerHTML = html;
    chat.appendChild(div);
    chat.scrollTop = chat.scrollHeight;
    return div;
  }

  addBubble("ආයුබෝවන්! 👋 Tell me what came in, what ran out, or who took naya. You can also send a photo of a bill.", "agent");

  // "Ask your shop": tap a question, or ask anything about sales, stock and naya
  const QUESTIONS = ["අද විකුණුම් කීයද?", "What's running low?", "Who owes me the most naya?", "මේ සතියේ වැඩියෙන්ම විකුණුනේ මොනවද?"];
  const chips = addBubble(`<small class="text-muted d-block mb-2">Ask about your shop:</small>
    <div class="ask-chips">${QUESTIONS.map(q => `<button type="button" class="ask-chip">${esc(q)}</button>`).join("")}</div>
    ${canTalk() ? `<button type="button" id="talkToggle" class="talk-toggle" aria-pressed="false"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg><span></span></button>` : ""}`, "agent ask-bubble");

  // ---------- Talk back (owner's choice; off unless they turn it on) ----------
  let warnedVoice = false;
  const toggle = document.getElementById("talkToggle");
  function showTalk() {
    if (!toggle) return;
    const on = talkbackOn();
    toggle.classList.toggle("on", on);
    toggle.setAttribute("aria-pressed", on);
    toggle.querySelector("span").textContent = on ? "Talk back is on: replies are read aloud" : "Talk back: read replies aloud";
  }
  toggle?.addEventListener("click", () => {
    const on = !talkbackOn();
    setTalkback(on);
    showTalk();
    if (on) speakReply("ආයුබෝවන්! මම උත්තර කියවලා දෙන්නම්.");
  });
  showTalk();
  async function speakReply(text) {
    if (!talkbackOn()) return;
    const r = await say(text);
    if (r.missingVoice && !warnedVoice) {
      warnedVoice = true;
      addBubble(`🔊 This phone has no ${r.lang === "si" ? "Sinhala" : "Tamil"} voice yet, so the reply may sound wrong.
        On Android: Settings → Text-to-speech → Speech Services by Google → install ${r.lang === "si" ? "Sinhala" : "Tamil"}.`, "agent");
    }
  }
  // 🔊 on a reply plays it again
  chat.addEventListener("click", e => {
    const b = e.target.closest(".say-again");
    if (!b) return;
    const text = b.dataset.say || "";
    talkbackOn() ? speakReply(text) : say(text);
  });
  const sayBtn = text => canTalk() ? `<button type="button" class="say-again" data-say="${esc(text)}" aria-label="Read this reply aloud"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg></button>` : "";

  chips.addEventListener("click", e => {
    const b = e.target.closest(".ask-chip");
    if (!b || busy) return;
    addBubble(esc(b.textContent), "me");
    ask({ kind: "text", text: b.textContent });
  });

  // show Send instead of the mic while typing
  textInput.addEventListener("input", () => {
    const hasText = textInput.value.trim().length > 0;
    sendBtn.classList.toggle("d-none", !hasText);
    micBtn.parentElement.classList.toggle("d-none", hasText);
  });

  // ---------- backup AI test switch ----------
  // Type "test backup" in the chat: next messages go straight to the Roar AI backup
  // (to show judges it works). Type "test backup off" to go back to normal.
  let forceBackup = false;
  try { forceBackup = sessionStorage.getItem("forceBackup") === "1"; } catch (e) {}
  function backupSwitch(text) {
    const t = text.toLowerCase().replace(/\s+/g, " ").trim();
    if (t !== "test backup" && t !== "test backup on" && t !== "test backup off") return false;
    forceBackup = t !== "test backup off";
    try { sessionStorage.setItem("forceBackup", forceBackup ? "1" : "0"); } catch (e) {}
    addBubble(forceBackup
      ? "🧪 Backup test ON: your next messages skip Google Gemini and go to the Roar AI backup. Type <b>test backup off</b> to stop."
      : "✅ Backup test OFF: Google Gemini answers first again, Roar AI only steps in if Gemini fails.", "agent");
    return true;
  }
  const aiTag = ai => ai === "roar"
    ? `<span class="ai-tag ai-roar" title="Google Gemini was busy or slow, so the backup answered">AI: Roar AI (backup)</span>`
    : ai === "gemini" ? `<span class="ai-tag">AI: Gemini</span>` : "";

  // ---------- send anything to the agent ----------
  async function ask(payload) {
    if (busy) return;
    if (forceBackup) payload = { ...payload, forceBackup: true };
    busy = true;
    micBtn.classList.add("thinking");
    const thinking = addBubble(`<span class="spinner-border spinner-border-sm me-2" aria-hidden="true"></span><span class="wait">Thinking…</span>`, "agent");
    const started = Date.now();
    const timer = setInterval(() => {
      const secs = Math.round((Date.now() - started) / 1000);
      const w = thinking.querySelector(".wait");
      if (w) w.textContent = secs < 15 ? "Thinking…" : secs < 45 ? `Still waiting for Google's AI… ${secs}s` : `Asking the backup AI… ${secs}s (please keep this page open)`;
    }, 1000);
    try {
      const result = await callApi("agent", payload, { withAuth: true });
      thinking.remove();
      showResult(result);
    } catch (err) {
      thinking.innerHTML = `⚠️ ${esc(err.message)}`;
    } finally {
      clearInterval(timer);
      busy = false;
      micBtn.classList.remove("thinking");
    }
  }

  // ---------- typed message ----------
  chatForm.addEventListener("submit", e => {
    e.preventDefault();
    const text = textInput.value.trim();
    if (!text) return;
    addBubble(esc(text), "me");
    textInput.value = "";
    textInput.dispatchEvent(new Event("input"));
    if (backupSwitch(text)) return;
    ask({ kind: "text", text });
  });

  // ---------- voice note: tap to start/stop, or hold to talk ----------
  // Idle: soft pulse. Recording: red, rings move with your voice, timer, ✕ to cancel.
  // Hold (longer than 0.4 s) and let go = send. Short tap = keeps recording until you tap again.
  const recBar = document.getElementById("recBar");
  const recTime = document.getElementById("recTime");
  const recHelp = document.getElementById("recHelp");
  const recCancel = document.getElementById("recCancel");
  const photoBtn = document.getElementById("photoBtn");
  const micHint = document.getElementById("micHint");
  const waveBars = [...recBar.querySelectorAll(".rec-wave i")];
  const HOLD_MS = 400, MIN_MS = 700, MAX_MS = 120000;
  let recorder = null, chunks = [], stream = null, audioCtx = null, raf = 0, tick = 0;
  let startedAt = 0, pressAt = 0, holding = false, cancelled = false, starting = false, stopWhenReady = false;

  try { if (!localStorage.getItem("aikade-mic-used")) micHint.classList.remove("d-none"); } catch { /* ignore */ }

  const isRecording = () => recorder && recorder.state === "recording";

  function setMode(mode) {                       // "idle" | "recording"
    const rec = mode === "recording";
    micBtn.classList.toggle("recording", rec);
    recBar.classList.toggle("d-none", !rec);
    textInput.classList.toggle("d-none", rec);
    photoBtn.classList.toggle("d-none", rec);
    micBtn.setAttribute("aria-label", rec
      ? (holding ? "Recording. Let go to send." : "Recording. Tap to stop and send.")
      : "Record a voice note. Tap to start, or hold to talk.");
    if (!rec) { micBtn.style.setProperty("--level", 0); waveBars.forEach(b => b.style.transform = ""); }
  }

  async function startRecording() {
    if (isRecording() || starting || busy) return;
    starting = true;
    cancelled = false;
    try {
      stopTalking();                     // don't record the phone talking
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      starting = false;
      addBubble("⚠️ Microphone blocked. Allow the microphone in your browser settings and try again.", "agent");
      return;
    }
    recorder = new MediaRecorder(stream);
    chunks = [];
    recorder.ondataavailable = e => e.data.size && chunks.push(e.data);
    recorder.onstop = finishRecording;
    recorder.start();
    starting = false;
    startedAt = Date.now();
    if (stopWhenReady) { stopWhenReady = false; setTimeout(() => stopRecording(), 0); }
    recHelp.textContent = holding ? "Let go to send" : "Tap ■ to send";
    setMode("recording");
    showLevels();
    tick = setInterval(() => {
      const ms = Date.now() - startedAt;
      const s = Math.floor(ms / 1000);
      recTime.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
      if (ms >= MAX_MS) stopRecording();              // 2 minutes is enough for a voice note
    }, 250);
    try { localStorage.setItem("aikade-mic-used", "1"); } catch { /* ignore */ }
    micHint.classList.add("d-none");
  }

  // The rings and bars follow the real loudness of the voice
  function showLevels() {
    try {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      audioCtx.createMediaStreamSource(stream).connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      let level = 0;
      const draw = () => {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (const v of data) sum += (v - 128) * (v - 128);
        const rms = Math.sqrt(sum / data.length) / 128;          // 0 … ~1
        level = level * 0.7 + Math.min(1, rms * 4) * 0.3;        // smooth
        micBtn.style.setProperty("--level", level.toFixed(3));
        waveBars.forEach((b, i) => {
          const wobble = 0.55 + 0.45 * Math.sin(Date.now() / 120 + i * 1.3);
          b.style.transform = `scaleY(${(0.15 + level * wobble * 0.85).toFixed(3)})`;
        });
        raf = requestAnimationFrame(draw);
      };
      draw();
    } catch { /* no levels: the button still works */ }
  }

  function stopRecording(cancel = false) {
    cancelled = cancel;
    if (isRecording()) recorder.stop();
  }

  async function finishRecording() {
    clearInterval(tick);
    cancelAnimationFrame(raf);
    audioCtx?.close().catch(() => {});
    stream?.getTracks().forEach(t => t.stop());
    const ms = Date.now() - startedAt;
    holding = false;
    setMode("idle");
    recTime.textContent = "0:00";
    if (cancelled) { stopWhenReady = false; return; }
    if (ms < MIN_MS) {
      addBubble("🎤 That was too short. Tap the mic once to start, or hold it while you speak.", "agent");
      return;
    }
    const blob = new Blob(chunks, { type: recorder.mimeType });
    addBubble(`<audio controls src="${URL.createObjectURL(blob)}"></audio>`, "me");
    try {
      ask({ kind: "audio", ...(await audioToWav(blob)) });
    } catch (err) {
      addBubble(err.code === "silent"
        ? "🎤 I didn't hear anything. Hold the phone closer and speak a little louder."
        : "⚠️ Could not read the recording. Please try again.", "agent");
    }
  }

  // Press: start (or stop if already recording in tap mode)
  micBtn.addEventListener("pointerdown", e => {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    if (isRecording()) { stopRecording(); return; }
    if (starting) { stopWhenReady = true; return; }      // tapped again before the mic was ready
    pressAt = Date.now();
    holding = true;
    micBtn.setPointerCapture?.(e.pointerId);
    startRecording();
  });
  // Let go: held long enough → send; quick tap → keep recording (tap again to stop)
  const release = () => {
    if (!pressAt) return;
    const held = Date.now() - pressAt;
    pressAt = 0;
    if (held >= HOLD_MS && (isRecording() || starting)) {
      if (isRecording()) stopRecording();
      else holding = false;
      return;
    }
    holding = false;
    if (isRecording()) recHelp.textContent = "Tap ■ to send";
  };
  micBtn.addEventListener("pointerup", release);
  micBtn.addEventListener("pointercancel", release);
  micBtn.addEventListener("contextmenu", e => e.preventDefault());
  // Keyboard (Enter / Space): start and stop like a tap
  micBtn.addEventListener("click", e => {
    if (e.detail !== 0) return;                 // mouse/touch already handled
    isRecording() ? stopRecording() : startRecording();
  });
  recCancel.addEventListener("click", () => stopRecording(true));
  // Leaving the Chat tab or the page while recording → throw the recording away
  document.addEventListener("visibilitychange", () => { if (document.hidden && isRecording()) stopRecording(true); });

  // ---------- bill photo ----------
  photoInput.addEventListener("change", async () => {
    const file = photoInput.files[0];
    photoInput.value = "";
    if (!file) return;
    addBubble(`<img src="${URL.createObjectURL(file)}" alt="Bill photo" class="img-fluid rounded">`, "me");
    try {
      ask({ kind: "image", ...(await imageToJpeg(file)) });
    } catch {
      addBubble("⚠️ Could not read that photo. Try another one.", "agent");
    }
  });

  // A unit said with the update ("kilo", "packet") is saved on the item too
  const unitField = a => (cleanUnit(a.unit) ? { unit: cleanUnit(a.unit) } : {});

  // ---------- show the AI's suggestion ----------
  function describe(a) {
    const item = getItems().find(i => i.id === a.itemId);
    const label = item ? esc(item.nameSi || item.name) : esc(a.name || a.itemId || "");
    const unit = cleanUnit(a.unit) || cleanUnit(item?.unit);
    const q = n => esc(qtyText(n, unit));
    const newUnit = a.unit && cleanUnit(a.unit) !== cleanUnit(item?.unit) ? ` · unit ${esc(cleanUnit(a.unit))}` : "";
    switch (a.type) {
      case "set_stock": return `${label}: ${a.inStock ? "back in stock" : "out of stock"}${newUnit}`;
      case "add_qty": return `${label}: +${q(a.qty)}${newUnit && !unit ? newUnit : ""}`;
      case "remove_qty": return `${label}: −${q(a.qty)} (sold)`;
      case "set_qty": return `${label}: stock set to ${q(a.qty)}`;
      case "set_price": return `${label}: price ${rs(a.price)} ${esc(perUnit(unit))}`.trim();
      case "add_item": return `New item: ${esc(a.name)}${a.nameSi ? " (" + esc(a.nameSi) + ")" : ""}${a.qty ? " · " + q(a.qty) : unit ? " · " + esc(unit) : ""}${a.price ? " · " + rs(a.price) + " " + esc(perUnit(unit)) : ""}`;
      case "add_credit": return `Naya: ${esc(whoLabel(a))} took ${rs(a.amount)}${a.note ? " (" + esc(a.note) + ")" : ""}`;
      case "add_payment": return `Naya: ${esc(whoLabel(a))} paid ${rs(a.amount)}`;
      case "set_open": return a.open ? "Shop: OPEN (customers can order)" : "Shop: CLOSED (customers can't order)";
      default: return "";
    }
  }

  // Naya: which customer is this? Sure → use them. Maybe → the owner picks. Nobody → new.
  function whoLabel(a) {
    if (a._match) return a._match.name;
    if (a._choice && a._choice !== "new") return getCustomers().find(c => c.id === a._choice)?.name || a.customer;
    if (a._similar) return a.customer;
    return a.type === "add_credit" ? `${newCustomer(a.customer).name} (new customer)` : a.customer;
  }

  function askWho(a, i) {
    if (!a._similar) return "";
    const options = a._similar.map(c =>
      `<button type="button" class="btn btn-sm btn-outline-primary pick" data-i="${i}" data-id="${esc(c.id)}">${esc(c.name)} · owes ${rs(balanceOf(c))}</button>`);
    if (a.type === "add_credit") options.push(`<button type="button" class="btn btn-sm btn-outline-secondary pick" data-i="${i}" data-id="new">Someone new</button>`);
    return `<div class="who mt-1 mb-2"><small class="d-block mb-1">Who is “${esc(a.customer)}”? Is it the same person as:</small>
      <div class="d-flex flex-wrap gap-1">${options.join("")}</div></div>`;
  }

  function showResult({ heard, reply, actions, needsClarification, source, ai, question }) {
    if (question) {
      addBubble(`
        ${heard ? `<small class="text-muted d-block">I heard: “${esc(heard)}”</small>` : ""}
        <span class="answer-mark" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg></span>${esc(reply)}${aiTag(ai)}${sayBtn(reply)}`, "agent answer");
      speakReply(reply);
      return;
    }
    for (const a of actions) {
      if (a.type === "add_credit" || a.type === "add_payment") {
        const found = resolveCustomer(a.customer);
        a._match = found.match || null;
        a._similar = found.similar || null;
      }
    }
    const mustPick = () => actions.some(a => a._similar && !a._choice);
    const list = actions.length
      ? `<ul class="small mb-2 ps-3 mt-2">${actions.map((a, i) => `<li>${describe(a)}${askWho(a, i)}</li>`).join("")}</ul>
         <div class="actions d-flex gap-2">
           <button class="btn btn-sm btn-success yes" ${mustPick() ? "disabled" : ""}>✅ Save</button>
           <button class="btn btn-sm btn-outline-danger no">❌ Cancel</button>
         </div>`
      : "";
    const bubble = addBubble(`
      ${heard ? `<small class="text-muted d-block">${source === "quick" ? "⚡ " : ""}I heard: “${esc(heard)}”</small>` : ""}
      ${esc(reply)}${list}${aiTag(ai)}${sayBtn(reply)}`, "agent");
    speakReply(reply);

    if (!actions.length) return;
    const box = bubble.querySelector(".actions");

    bubble.addEventListener("click", e => {
      const pick = e.target.closest(".pick");
      if (!pick || !bubble.contains(box.querySelector(".yes"))) return;
      const a = actions[Number(pick.dataset.i)];
      a._choice = pick.dataset.id;
      pick.parentElement.querySelectorAll(".pick").forEach(b => b.classList.toggle("active", b === pick));
      const yes = box.querySelector(".yes");
      if (yes) yes.disabled = mustPick();
    });

    bubble.querySelector(".no").onclick = () => { box.innerHTML = "❌ Cancelled. Nothing changed."; };
    bubble.querySelector(".yes").onclick = async () => {
      box.innerHTML = `<span class="spinner-border spinner-border-sm" aria-hidden="true"></span> Saving…`;
      try {
        const skipped = await saveActions(actions);
        box.innerHTML = "✅ Saved." + (skipped.length ? `<br><small class="text-danger">Not saved: ${skipped.map(esc).join("; ")}</small>` : "");
      } catch (err) {
        box.innerHTML = `⚠️ Could not save: ${esc(err.message)}`;
      }
    };
  }

  // ---------- save confirmed changes in one batch ----------
  async function saveActions(actions) {
    const batch = writeBatch(db);
    const skipped = [];
    const itemRef = id => doc(db, "shops", uid, "items", id);
    const now = serverTimestamp();

    for (const a of actions) {
      switch (a.type) {
        case "set_stock":
          // "Finished" also sets the count to 0 when the item had a count
          batch.update(itemRef(a.itemId), a.inStock === false && getItems().find(i => i.id === a.itemId)?.qty
            ? { inStock: false, qty: 0, updatedAt: now }
            : { inStock: a.inStock, updatedAt: now });
          break;
        case "remove_qty": {
          // Never below 0; at 0 the item shows as out of stock
          const current = Number(getItems().find(i => i.id === a.itemId)?.qty) || 0;
          const left = Math.max(0, current - Math.round(a.qty));
          batch.update(itemRef(a.itemId), { qty: left, inStock: left > 0, updatedAt: now });
          break;
        }
        case "set_qty":
          batch.update(itemRef(a.itemId), { qty: Math.round(a.qty), inStock: a.qty > 0, ...unitField(a), updatedAt: now });
          break;
        case "add_qty":
          batch.update(itemRef(a.itemId), { qty: increment(a.qty), inStock: true, ...unitField(a), updatedAt: now });
          break;
        case "set_price":
          batch.update(itemRef(a.itemId), { price: Math.round(a.price), ...unitField(a), updatedAt: now });
          break;
        case "add_item": {
          // Already in the list? Then only add the quantity (never wipe its price or name)
          const id = slug(a.name);
          const existing = getItems().find(i => i.id === id);
          if (existing) {
            batch.update(itemRef(id), a.qty
              ? { qty: increment(a.qty), inStock: true, ...unitField(a), updatedAt: now }
              : { inStock: a.inStock !== false, ...unitField(a), updatedAt: now });
          } else {
            batch.set(itemRef(id), {
              name: a.name.trim(),
              nameSi: a.nameSi || "",
              unit: cleanUnit(a.unit),
              price: a.price ? Math.round(a.price) : null,
              qty: a.qty ?? null,
              inStock: a.inStock ?? true,
              updatedAt: now
            });
          }
          break;
        }
        case "add_credit": {
          // One customer = one id. Same person → their id; "Someone new" → a new id.
          const c = a._match || getCustomers().find(x => x.id === a._choice);
          const target = c ? existingCustomer(c, a.customer) : newCustomer(a.customer);
          nayaEntryWrite(batch, uid, target, "credit", Math.round(a.amount), a.note || "");
          break;
        }
        case "set_open":
          batch.set(doc(db, "shops", uid), { open: a.open === true }, { merge: true });
          break;
        case "add_payment": {
          const customer = a._match || getCustomers().find(x => x.id === a._choice);
          const owes = customer ? balanceOf(customer) : 0;
          if (!customer || Math.round(a.amount) > owes) {
            skipped.push(customer ? `${customer.name} only owes ${rs(owes)}` : `${a.customer} has no credit to pay back`);
            break;
          }
          nayaEntryWrite(batch, uid, existingCustomer(customer, a.customer), "paid", Math.round(a.amount), a.note || "");
          break;
        }
      }
    }
    await batch.commit();
    return skipped;
  }
}
