// =====================================================
// AI kade - Naya pota (credit book), saved in Firestore
// Firestore: shops/{uid}/naya/{customerId} = { name, aliases: [], entries: [{type, amount, note, date}] }
// Each customer has a fixed id. Other spellings of their name ("කමල්", "Kamal aiya")
// are kept in aliases, so they always find the same person (see names.js).
// Only the owner can read or write this (see firestore.rules).
// =====================================================
import {
  db, collection, doc, setDoc, deleteDoc, onSnapshot, arrayUnion, serverTimestamp, writeBatch, esc, rs, slug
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
            ${(c.aliases || []).length ? `<small class="text-muted d-block mt-1">Also called: ${c.aliases.map(esc).join(", ")}</small>` : ""}` : ""}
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

  list.addEventListener("click", async e => {
    const row = e.target.closest(".naya-row");
    if (row) {
      openId = openId === row.dataset.id ? null : row.dataset.id;
      return render();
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
