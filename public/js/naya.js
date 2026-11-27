// =====================================================
// AI kade - Naya pota (credit book), saved in Firestore
// Firestore: shops/{uid}/naya/{customerId} = { name, entries: [{type, amount, note, date}] }
// Only the owner can read or write this (see firestore.rules).
// =====================================================
import {
  db, collection, doc, setDoc, deleteDoc, onSnapshot, arrayUnion, serverTimestamp, esc, rs, slug
} from "./firebase.js";

let customers = [];
export const getCustomers = () => customers;

export const balanceOf = c =>
  (c.entries || []).reduce((sum, e) => sum + (e.type === "credit" ? e.amount : -e.amount), 0);

// Used by the form here and by chat.js (voice entries)
export function nayaEntryWrite(batchOrNull, uid, name, type, amount, note = "") {
  const ref = doc(db, "shops", uid, "naya", slug(name));
  const data = {
    name,
    entries: arrayUnion({ type, amount, note, date: new Date().toISOString() }),
    updatedAt: serverTimestamp()
  };
  return batchOrNull ? batchOrNull.set(ref, data, { merge: true }) : setDoc(ref, data, { merge: true });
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
      .filter(c => (c.name || "").toLowerCase().includes(q))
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
            </div>` : ""}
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

    const existing = customers.find(c => c.id === slug(name));
    if (type === "paid") {
      if (!existing) return showError(`${name} has no credit to pay back.`);
      const bal = balanceOf(existing);
      if (amount > bal) return showError(`${existing.name} only owes ${rs(bal)}.`);
    }

    try {
      await nayaEntryWrite(null, uid, existing ? existing.name : name, type, amount, note);
      showError("");
      amountIn.value = "";
      noteIn.value = "";
      openId = slug(name);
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
