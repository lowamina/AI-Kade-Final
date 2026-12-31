// =====================================================
// AI kade - Naya pota (credit book), saved in Firestore
// Firestore: shops/{uid}/naya/{customerId} = { name, aliases: [], entries: [{type, amount, note, date}] }
// Each customer has a fixed id. Other spellings of their name ("කමල්", "Kamal aiya")
// are kept in aliases, so they always find the same person (see names.js).
// Only the owner can read or write this (see firestore.rules).
// =====================================================
import {
  db, collection, doc, setDoc, deleteDoc, onSnapshot, arrayUnion, serverTimestamp, writeBatch, esc, rs, slug, callApi
} from "./firebase.js";
import { findCustomer, nameParts, nameKey } from "./names.js";

let customers = [];
export const getCustomers = () => customers;

export const balanceOf = c =>
  (c.entries || []).reduce((sum, e) => sum + (e.type === "credit" ? e.amount : -e.amount), 0);

// Which customer is this name? { match } = sure, { similar } = ask the owner, {} = new
export const resolveCustomer = name => findCustomer(name, customers);

// A fresh id for a new customer (never reuses another person's id)
export function newCustomer(name) {
  const display = nameParts(name).display.slice(0, 60);
  const base = slug(display) || "customer";
  let id = base, n = 2;
  while (customers.some(c => c.id === id)) id = `${base}-${n++}`;
  return { id, name: display, isNew: true };
}

// A target for an existing customer; remembers the new spelling as an alias
export function existingCustomer(c, spokenName) {
  const spoken = nameParts(spokenName).display;
  const known = [c.name, ...(c.aliases || [])].map(n => nameKey(nameParts(n).core) + "|" + nameParts(n).titles.join());
  const p = nameParts(spoken);
  const alias = spoken && !known.includes(nameKey(p.core) + "|" + p.titles.join()) ? spoken : null;
  return { id: c.id, name: c.name, alias };
}

// Used by the form here and by chat.js (voice entries).
// target = { id, name, alias? } from newCustomer / existingCustomer
export function nayaEntryWrite(batchOrNull, uid, target, type, amount, note = "") {
  const ref = doc(db, "shops", uid, "naya", target.id);
  const data = {
    name: target.name,
    entries: arrayUnion({ type, amount, note, date: new Date().toISOString() }),
    updatedAt: serverTimestamp()
  };
  if (target.alias) data.aliases = arrayUnion(target.alias);
  return batchOrNull ? batchOrNull.set(ref, data, { merge: true }) : setDoc(ref, data, { merge: true });
}

// Join two customers into one (for duplicates made before the fix)
export async function mergeCustomers(uid, fromId, intoId) {
  const from = customers.find(c => c.id === fromId);
  const into = customers.find(c => c.id === intoId);
  if (!from || !into || from.id === into.id) throw new Error("Pick two different customers.");
  const batch = writeBatch(db);
  const data = {
    name: into.name,
    aliases: arrayUnion(...[from.name, ...(from.aliases || [])].filter(Boolean)),
    updatedAt: serverTimestamp()
  };
  if ((from.entries || []).length) data.entries = arrayUnion(...from.entries);
  batch.set(doc(db, "shops", uid, "naya", into.id), data, { merge: true });
  batch.delete(doc(db, "shops", uid, "naya", from.id));
  await batch.commit();
}

export function initNaya(uid) {
  const form = document.getElementById("nayaForm");
  const nameIn = document.getElementById("nayaName");
  const amountIn = document.getElementById("nayaAmount");
  const noteIn = document.getElementById("nayaNote");
  const error = document.getElementById("nayaError");
  const list = document.getElementById("nayaList");
  const empty = document.getElementById("nayaEmpty");
  const search = document.getElementById("nayaSearch");
  const hidePaid = document.getElementById("nayaHidePaid");
  const names = document.getElementById("nayaNames");
  let openId = null;
  // Reminder being written: { id, lang, message, loading, error, phone }
  let remind = null;
  const LANGS = [["si", "සිංහල"], ["ta", "தமிழ்"], ["en", "English"]];
  const waNumber = p => {
    const d = String(p || "").replace(/[^\d+]/g, "").replace(/^\+/, "");
    if (/^0\d{9}$/.test(d)) return "94" + d.slice(1);
    if (/^94\d{9}$/.test(d)) return d;
    return "";
  };
  function reminderBox(c) {
    if (!remind || remind.id !== c.id) {
      return c.balance > 0 ? `<button class="btn btn-sm btn-success remind mt-2" data-id="${esc(c.id)}">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8.5 8.5 0 0 1-12.6 7.4L3 21l1.6-5.2A8.5 8.5 0 1 1 21 12z"/></svg>
        Send reminder</button>` : "";
    }
    const r = remind;
    return `
      <div class="remind-box mt-2">
        <div class="d-flex flex-wrap gap-2 align-items-center mb-2">
          <small class="text-muted">Polite reminder for ${rs(c.balance)}, written by AI in</small>
          ${LANGS.map(([k, label]) => `<button type="button" class="chip remind-lang ${k === r.lang ? "active" : ""}" data-lang="${k}" aria-pressed="${k === r.lang}">${label}</button>`).join("")}
        </div>
        ${r.loading ? `<p class="small mb-2"><span class="spinner-border spinner-border-sm" aria-hidden="true"></span> Writing the message…</p>` : ""}
        ${r.error ? `<p class="small text-danger mb-2" role="alert">${esc(r.error)}</p>` : ""}
        <label class="form-label small mb-1" for="remindText">Message (you can change it)</label>
        <textarea id="remindText" class="form-control mb-2" rows="4" maxlength="700" ${r.loading ? "disabled" : ""}>${esc(r.message || "")}</textarea>
        <label class="form-label small mb-1" for="remindPhone">${esc(c.name)}'s WhatsApp number (optional)</label>
        <input id="remindPhone" class="form-control mb-2" type="tel" inputmode="tel" maxlength="16" placeholder="e.g. 0771234567" value="${esc(r.phone || "")}">
        <div class="d-flex flex-wrap gap-2">
          <button type="button" class="btn btn-sm btn-success remind-wa" ${r.loading || !r.message ? "disabled" : ""}>Open WhatsApp</button>
          <button type="button" class="btn btn-sm btn-outline-secondary remind-copy" ${r.loading || !r.message ? "disabled" : ""}>Copy</button>
          <button type="button" class="btn btn-sm btn-link text-secondary remind-close">Close</button>
        </div>
      </div>`;
  }
  async function writeReminder(c, lang) {
    remind = { id: c.id, lang, message: "", loading: true, error: "", phone: remind?.id === c.id ? remind.phone : (c.phone || "") };
    render();
    try {
      const r = await callApi("nayaReminder", { customerId: c.id, lang }, { withAuth: true });
      if (remind?.id !== c.id || remind.lang !== lang) return;
      remind.message = r.message;
    } catch (err) {
      if (remind?.id !== c.id) return;
      remind.error = err.message;
    }
    remind.loading = false;
    render();
  }

  const showError = t => { error.textContent = t; error.classList.toggle("d-none", !t); };

  onSnapshot(collection(db, "shops", uid, "naya"), snap => {
    customers = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    render();
  }, err => showError("Could not load naya pota: " + err.message));

  function render() {
    const q = search.value.trim().toLowerCase();
    const balances = customers.map(balanceOf);
    document.getElementById("nayaTotal").textContent = rs(balances.reduce((a, b) => a + b, 0));
    document.getElementById("nayaCount").textContent = balances.filter(b => b > 0).length;
    names.innerHTML = customers.map(c => `<option value="${esc(c.name)}">`).join("");
    empty.classList.toggle("d-none", customers.length > 0);

    const shown = customers
      .map(c => ({ ...c, balance: balanceOf(c) }))
      .filter(c => [c.name, ...(c.aliases || [])].some(n => (n || "").toLowerCase().includes(q)))
      .filter(c => !hidePaid.checked || c.balance > 0)
      .sort((a, b) => b.balance - a.balance);

    list.innerHTML = shown.map(c => {
      const entries = c.entries || [];
      const last = entries[entries.length - 1];
      const isOpen = c.id === openId;
      const history = [...entries].reverse().map(en => `
        <li class="d-flex justify-content-between gap-2 py-1 border-top">
          <span><small class="text-muted">${new Date(en.date).toLocaleDateString("en-GB")}</small>
            ${en.note ? "· " + esc(en.note) : ""}</span>
          <span class="fw-semibold text-nowrap ${en.type === "credit" ? "text-danger" : "text-success"}">
            ${en.type === "credit" ? "+" : "−"} ${rs(en.amount)}</span>
        </li>`).join("");

      return `
        <div class="list-group-item">
          <button class="naya-row" data-id="${esc(c.id)}" aria-expanded="${isOpen}">
            <span>
              <span class="fw-semibold d-block">${esc(c.name)}</span>
              <small class="text-muted">${last ? "Last: " + new Date(last.date).toLocaleDateString("en-GB") : ""}</small>
            </span>
            <span class="badge rounded-pill ${c.balance > 0 ? "bg-danger" : "bg-success"} fs-6">
              ${c.balance > 0 ? rs(c.balance) : "Settled"}</span>
          </button>
          ${isOpen ? `
            <ul class="list-unstyled small mt-2 mb-2">${history}</ul>
            <div class="d-flex gap-2">
              <button class="btn btn-sm btn-outline-secondary fill" data-name="${esc(c.name)}">Add entry for ${esc(c.name)}</button>
              ${c.balance === 0 ? `<button class="btn btn-sm btn-outline-danger remove" data-id="${esc(c.id)}">Remove customer</button>` : ""}
            </div>
            ${customers.length > 1 ? `
            <div class="d-flex gap-2 mt-2 align-items-center">
              <small class="text-muted text-nowrap">Same person as</small>
              <select class="form-select form-select-sm merge-into" aria-label="Merge ${esc(c.name)} into">
                <option value="">choose…</option>
                ${customers.filter(o => o.id !== c.id).map(o => `<option value="${esc(o.id)}">${esc(o.name)} (${rs(balanceOf(o))})</option>`).join("")}
              </select>
              <button class="btn btn-sm btn-outline-primary merge" data-id="${esc(c.id)}">Merge</button>
            </div>` : ""}
            ${(c.aliases || []).length ? `<small class="text-muted d-block mt-1">Also called: ${c.aliases.map(esc).join(", ")}</small>` : ""}
            ${reminderBox(c)}` : ""}
        </div>`;
    }).join("");

    if (customers.length && !shown.length) list.innerHTML = `<p class="text-muted text-center my-3">No customers match.</p>`;
  }

  form.addEventListener("submit", async e => {
    e.preventDefault();
    const type = e.submitter ? e.submitter.dataset.type : "credit";
    const name = nameIn.value.trim();
    const amount = Math.round(Number(amountIn.value));
    const note = noteIn.value.trim();

    if (!name) return showError("Enter the customer's name.");
    if (!amount || amount <= 0) return showError("Enter an amount more than 0.");

    // Find the customer: same person → use them; maybe the same → ask; nobody → new
    const found = findCustomer(name, customers);
    let existing = found.match || null;
    if (!existing && found.similar) {
      for (const c of found.similar) {
        if (confirm(`Is "${name}" the same person as "${c.name}" (owes ${rs(balanceOf(c))})?\n\nOK = same person · Cancel = someone else`)) {
          existing = c;
          break;
        }
      }
    }
    if (type === "paid") {
      if (!existing) return showError(`${name} has no credit to pay back.`);
      const bal = balanceOf(existing);
      if (amount > bal) return showError(`${existing.name} only owes ${rs(bal)}.`);
    }

    try {
      const target = existing ? existingCustomer(existing, name) : newCustomer(name);
      await nayaEntryWrite(null, uid, target, type, amount, note);
      showError("");
      amountIn.value = "";
      noteIn.value = "";
      openId = target.id;
    } catch (err) {
      showError("Could not save: " + err.message);
    }
  });

  list.addEventListener("input", e => {
    if (!remind) return;
    if (e.target.id === "remindText") {
      remind.message = e.target.value;
      list.querySelectorAll(".remind-wa, .remind-copy").forEach(b => { b.disabled = !remind.message.trim(); });
    }
    if (e.target.id === "remindPhone") remind.phone = e.target.value;
  });

  list.addEventListener("click", async e => {
    const row = e.target.closest(".naya-row");
    if (row) {
      openId = openId === row.dataset.id ? null : row.dataset.id;
      if (remind && remind.id !== openId) remind = null;
      return render();
    }
    const who = () => customers.map(c => ({ ...c, balance: balanceOf(c) })).find(c => c.id === (remind?.id || openId));
    if (e.target.closest(".remind")) return writeReminder(who(), "si");
    const lang = e.target.closest(".remind-lang");
    if (lang && remind && !remind.loading) return writeReminder(who(), lang.dataset.lang);
    if (e.target.closest(".remind-close")) { remind = null; return render(); }
    if (e.target.closest(".remind-copy")) {
      try { await navigator.clipboard.writeText(remind.message); e.target.closest(".remind-copy").textContent = "Copied"; }
      catch { showError("Could not copy. Select the message and copy it."); }
      return;
    }
    if (e.target.closest(".remind-wa")) {
      const c = who();
      const phone = (remind.phone || "").trim();
      const num = waNumber(phone);
      if (phone && !num) return showError("Please enter a number like 0771234567, or leave it empty.");
      showError("");
      // Remember the number for next time (owner's own records)
      if (c && phone && phone !== (c.phone || "")) setDoc(doc(db, "shops", uid, "naya", c.id), { phone: phone.slice(0, 16) }, { merge: true }).catch(() => {});
      window.open(`https://wa.me/${num}?text=${encodeURIComponent(remind.message)}`, "_blank", "noopener");
      return;
    }
    const fill = e.target.closest(".fill");
    if (fill) {
      nameIn.value = fill.dataset.name;
      amountIn.focus();
      return form.scrollIntoView({ behavior: "smooth" });
    }
    const merge = e.target.closest(".merge");
    if (merge) {
      const into = merge.parentElement.querySelector(".merge-into").value;
      if (!into) return showError("Choose the customer to merge into.");
      const intoName = customers.find(c => c.id === into)?.name;
      if (!confirm(`Merge into "${intoName}"? Their history and balances will be added together.`)) return;
      try {
        await mergeCustomers(uid, merge.dataset.id, into);
        openId = into;
        showError("");
      } catch (err) {
        showError("Could not merge: " + err.message);
      }
      return;
    }
    const remove = e.target.closest(".remove");
    if (remove) {
      try {
        await deleteDoc(doc(db, "shops", uid, "naya", remove.dataset.id));
        openId = null;
      } catch (err) {
        showError("Could not remove: " + err.message);
      }
    }
  });

  search.addEventListener("input", render);
  hidePaid.addEventListener("change", render);
}
