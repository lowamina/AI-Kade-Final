// =====================================================
// AI kade - Chat tab: voice notes, bill photos, typed messages
// Sends to /api/agent (Gemini). Shows the suggested changes.
// Nothing is saved until the owner taps ✅ Save.
// =====================================================
import {
  db, doc, writeBatch, increment, serverTimestamp, callApi, esc, rs, slug
} from "./firebase.js";
import { audioToWav, imageToJpeg } from "./media.js";
import { getItems } from "./stock.js";
import { getCustomers, balanceOf, nayaEntryWrite } from "./naya.js";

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

  // show Send instead of 🎤 while typing
  textInput.addEventListener("input", () => {
    const hasText = textInput.value.trim().length > 0;
    sendBtn.classList.toggle("d-none", !hasText);
    micBtn.classList.toggle("d-none", hasText);
  });

  // ---------- send anything to the agent ----------
  async function ask(payload) {
    if (busy) return;
    busy = true;
    const thinking = addBubble(`<span class="spinner-border spinner-border-sm me-2" aria-hidden="true"></span><span class="wait">Thinking…</span>`, "agent");
    const started = Date.now();
    const timer = setInterval(() => {
      const secs = Math.round((Date.now() - started) / 1000);
      const w = thinking.querySelector(".wait");
      if (w) w.textContent = secs < 15 ? "Thinking…" : `Still waiting for Google's AI… ${secs}s (please keep this page open)`;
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
    ask({ kind: "text", text });
  });

  // ---------- voice note ----------
  let recorder;
  let chunks = [];

  micBtn.addEventListener("click", async () => {
    if (recorder && recorder.state === "recording") {
      recorder.stop();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recorder = new MediaRecorder(stream);
      chunks = [];
      recorder.ondataavailable = e => chunks.push(e.data);
      recorder.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());
        micBtn.textContent = "🎤";
        micBtn.classList.remove("recording");
        const blob = new Blob(chunks, { type: recorder.mimeType });
        addBubble(`<audio controls src="${URL.createObjectURL(blob)}"></audio>`, "me");
        try {
          ask({ kind: "audio", ...(await audioToWav(blob)) });
        } catch (err) {
          addBubble(err.code === "silent"
            ? "🎤 I didn't hear anything. Hold the phone closer, speak, then tap Stop."
            : "⚠️ Could not read the recording. Please try again.", "agent");
        }
      };
      recorder.start();
      micBtn.textContent = "🔴 Stop";
      micBtn.classList.add("recording");
    } catch (err) {
      addBubble("⚠️ Microphone blocked. Allow the microphone in your browser settings and try again.", "agent");
    }
  });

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

  // ---------- show the AI's suggestion ----------
  function describe(a) {
    const item = getItems().find(i => i.id === a.itemId);
    const label = item ? esc(item.nameSi || item.name) : esc(a.name || a.itemId || "");
    switch (a.type) {
      case "set_stock": return `${label}: ${a.inStock ? "back in stock" : "out of stock"}`;
      case "add_qty": return `${label}: +${a.qty}`;
      case "remove_qty": return `${label}: −${a.qty} (sold)`;
      case "set_qty": return `${label}: stock set to ${a.qty}`;
      case "set_price": return `${label}: price ${rs(a.price)}`;
      case "add_item": return `New item: ${esc(a.name)}${a.nameSi ? " (" + esc(a.nameSi) + ")" : ""}${a.qty ? " · " + a.qty : ""}${a.price ? " · " + rs(a.price) : ""}`;
      case "add_credit": return `Naya: ${esc(a.customer)} took ${rs(a.amount)}${a.note ? " (" + esc(a.note) + ")" : ""}`;
      case "add_payment": return `Naya: ${esc(a.customer)} paid ${rs(a.amount)}`;
      default: return "";
    }
  }

  function showResult({ heard, reply, actions, needsClarification, source }) {
    const list = actions.length
      ? `<ul class="small mb-2 ps-3 mt-2">${actions.map(a => `<li>${describe(a)}</li>`).join("")}</ul>
         <div class="actions d-flex gap-2">
           <button class="btn btn-sm btn-success yes">✅ Save</button>
           <button class="btn btn-sm btn-outline-danger no">❌ Cancel</button>
         </div>`
      : "";
    const bubble = addBubble(`
      ${heard ? `<small class="text-muted d-block">${source === "quick" ? "⚡ " : ""}I heard: “${esc(heard)}”</small>` : ""}
      ${esc(reply)}${list}`, "agent");

    if (!actions.length) return;
    const box = bubble.querySelector(".actions");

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
          batch.update(itemRef(a.itemId), { qty: Math.round(a.qty), inStock: a.qty > 0, updatedAt: now });
          break;
        case "add_qty":
          batch.update(itemRef(a.itemId), { qty: increment(a.qty), inStock: true, updatedAt: now });
          break;
        case "set_price":
          batch.update(itemRef(a.itemId), { price: Math.round(a.price), updatedAt: now });
          break;
        case "add_item": {
          // Already in the list? Then only add the quantity (never wipe its price or name)
          const id = slug(a.name);
          const existing = getItems().find(i => i.id === id);
          if (existing) {
            batch.update(itemRef(id), a.qty
              ? { qty: increment(a.qty), inStock: true, updatedAt: now }
              : { inStock: a.inStock !== false, updatedAt: now });
          } else {
            batch.set(itemRef(id), {
              name: a.name.trim(),
              nameSi: a.nameSi || "",
              unit: a.unit || "",
              price: a.price ? Math.round(a.price) : null,
              qty: a.qty ?? null,
              inStock: a.inStock ?? true,
              updatedAt: now
            });
          }
          break;
        }
        case "add_credit": {
          // Reuse the customer's existing name so "SUNIL AIYA" and "Sunil aiya" stay one person
          const known = getCustomers().find(c => c.id === slug(a.customer));
          nayaEntryWrite(batch, uid, known ? known.name : a.customer.trim(), "credit", Math.round(a.amount), a.note || "");
          break;
        }
        case "add_payment": {
          const customer = getCustomers().find(c => c.id === slug(a.customer));
          const owes = customer ? balanceOf(customer) : 0;
          if (Math.round(a.amount) > owes) {
            skipped.push(`${a.customer} only owes ${rs(owes)}`);
            break;
          }
          nayaEntryWrite(batch, uid, customer.name, "paid", Math.round(a.amount), a.note || "");
          break;
        }
      }
    }
    await batch.commit();
    return skipped;
  }
}
