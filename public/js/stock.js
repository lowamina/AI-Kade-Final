// =====================================================
// AI kade - Stock tab: items, in/out, price, quantity, missed sales
// Firestore: shops/{uid}/items, shops/{uid}/demandLog
// =====================================================
import {
  db, collection, doc, setDoc, updateDoc, deleteDoc, onSnapshot, query, where, orderBy,
  serverTimestamp, Timestamp, esc, rs, slug
} from "./firebase.js";

let items = [];               // latest items, shared with chat.js
export const getItems = () => items;

export function initStock(uid) {
  const list = document.getElementById("stockList");
  const empty = document.getElementById("stockEmpty");
  const search = document.getElementById("stockSearch");
  const form = document.getElementById("itemForm");
  const error = document.getElementById("itemError");
  const itemsRef = collection(db, "shops", uid, "items");

  const showError = t => { error.textContent = t; error.classList.toggle("d-none", !t); };

  // ---------- live item list ----------
  onSnapshot(itemsRef, snap => {
    items = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    render();
  }, err => showError("Could not load items: " + err.message));

  function render() {
    const q = search.value.trim().toLowerCase();
    const shown = items.filter(i =>
      (i.name || "").toLowerCase().includes(q) || (i.nameSi || "").includes(q));

    empty.classList.toggle("d-none", items.length > 0);
    list.innerHTML = shown.map(i => `
      <div class="list-group-item">
        <div class="d-flex justify-content-between align-items-start gap-2">
          <div>
            <div class="fw-semibold">${esc(i.nameSi || i.name)}</div>
            <small class="text-muted">${esc(i.name)}${i.unit ? " · " + esc(i.unit) : ""}</small>
          </div>
          <div class="form-check form-switch m-0">
            <input class="form-check-input stock-toggle" type="checkbox" role="switch"
              data-id="${esc(i.id)}" ${i.inStock !== false ? "checked" : ""} aria-label="In stock">
            <small class="${i.inStock !== false ? "text-success" : "text-danger"}">${i.inStock !== false ? "In stock" : "Out"}</small>
          </div>
        </div>
        <div class="d-flex gap-2 mt-2 align-items-center">
          <div class="input-group input-group-sm" style="max-width: 160px;">
            <span class="input-group-text">Rs.</span>
            <input class="form-control item-price" type="number" min="0" step="1" inputmode="numeric"
              data-id="${esc(i.id)}" value="${i.price ?? ""}" aria-label="Price">
          </div>
          <div class="input-group input-group-sm" style="max-width: 120px;">
            <span class="input-group-text">Qty</span>
            <input class="form-control item-qty" type="number" min="0" step="1" inputmode="numeric"
              data-id="${esc(i.id)}" value="${i.qty ?? ""}" aria-label="Quantity">
          </div>
          <button class="btn btn-sm btn-outline-danger ms-auto item-delete" data-id="${esc(i.id)}" aria-label="Delete ${esc(i.name)}">Delete</button>
        </div>
      </div>`).join("");

    if (items.length && !shown.length) list.innerHTML = `<p class="text-muted text-center my-3">No items match.</p>`;
  }

  search.addEventListener("input", render);

  // ---------- edit in place ----------
  list.addEventListener("change", async e => {
    const id = e.target.dataset.id;
    if (!id) return;
    const ref = doc(db, "shops", uid, "items", id);
    try {
      if (e.target.classList.contains("stock-toggle")) {
        await updateDoc(ref, { inStock: e.target.checked, updatedAt: serverTimestamp() });
      } else if (e.target.classList.contains("item-price")) {
        const v = e.target.value === "" ? null : Math.max(0, Math.round(Number(e.target.value)));
        await updateDoc(ref, { price: v, updatedAt: serverTimestamp() });
      } else if (e.target.classList.contains("item-qty")) {
        const v = e.target.value === "" ? null : Math.max(0, Math.round(Number(e.target.value)));
        await updateDoc(ref, { qty: v, ...(v === 0 ? { inStock: false } : {}), updatedAt: serverTimestamp() });
      }
    } catch (err) {
      showError("Could not save: " + err.message);
    }
  });

  list.addEventListener("click", async e => {
    const btn = e.target.closest(".item-delete");
    if (!btn) return;
    if (btn.dataset.confirm !== "yes") {          // tap twice to delete
      btn.dataset.confirm = "yes";
      btn.textContent = "Tap again to delete";
      setTimeout(() => { btn.dataset.confirm = ""; btn.textContent = "Delete"; }, 3000);
      return;
    }
    try {
      await deleteDoc(doc(db, "shops", uid, "items", btn.dataset.id));
    } catch (err) {
      showError("Could not delete: " + err.message);
    }
  });

  // ---------- add item ----------
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const name = document.getElementById("itemName").value.trim();
    const nameSi = document.getElementById("itemNameSi").value.trim();
    const unit = document.getElementById("itemUnit").value.trim();
    const priceVal = document.getElementById("itemPrice").value;
    const qtyVal = document.getElementById("itemQty").value;
    if (!name) return showError("Enter the item name in English.");

    const id = slug(name);
    if (items.some(i => i.id === id)) return showError(`${name} is already in your list.`);

    const qty = qtyVal === "" ? null : Math.max(0, Math.round(Number(qtyVal)));
    try {
      await setDoc(doc(db, "shops", uid, "items", id), {
        name, nameSi, unit,
        price: priceVal === "" ? null : Math.max(0, Math.round(Number(priceVal))),
        qty,
        inStock: qty !== 0,
        updatedAt: serverTimestamp()
      });
      form.reset();
      showError("");
    } catch (err) {
      showError("Could not add the item: " + err.message);
    }
  });

  // ---------- missed sales today (from customer questions) ----------
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const missedQuery = query(
    collection(db, "shops", uid, "demandLog"),
    where("askedAt", ">=", Timestamp.fromDate(startOfDay)),
    orderBy("askedAt", "desc")
  );
  onSnapshot(missedQuery, snap => {
    const counts = {};
    snap.docs.forEach(d => {
      const item = d.data().item || "Unknown";
      counts[item] = (counts[item] || 0) + 1;
    });
    const rows = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    document.getElementById("missedBox").classList.toggle("d-none", rows.length === 0);
    document.getElementById("missedList").innerHTML = rows.map(([item, n]) =>
      `<li>${n} ${n === 1 ? "person" : "people"} asked for <b>${esc(item)}</b></li>`).join("");
  }, () => { /* missed sales are optional; ignore errors */ });
}
