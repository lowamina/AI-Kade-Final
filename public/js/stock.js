// =====================================================
// AI kade - Stock tab: items, in/out, price, quantity, missed sales
// Firestore: shops/{uid}/items, shops/{uid}/demandLog
// =====================================================
import {
  db, collection, doc, setDoc, updateDoc, deleteDoc, onSnapshot, query, where, orderBy,
  serverTimestamp, Timestamp, esc, rs, slug, callApi
} from "./firebase.js";
import { cleanUnit, qtyText, needsUnit } from "./units.js";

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
    window.dispatchEvent(new Event("aikade-items"));   // Today card: running low
  }, err => showError("Could not load items: " + err.message));

  function render() {
    const q = search.value.trim().toLowerCase();
    const shown = items.filter(i =>
      (i.name || "").toLowerCase().includes(q) || (i.nameSi || "").includes(q));

    empty.classList.toggle("d-none", items.length > 0);
    list.innerHTML = shown.map(i => `
      <div class="list-group-item">
        <div class="d-flex justify-content-between align-items-start gap-2">
          ${thumb(i)}
          <div class="flex-grow-1">
            <div class="fw-semibold">${esc(i.nameSi || i.name)}</div>
            <small class="text-muted">${esc(i.name)}${i.unit ? " · " + esc(i.unit) : ""}${typeof i.qty === "number" ? ` · <b>${esc(qtyText(i.qty, i.unit))} in stock</b>` : ""}</small>
            ${needsUnit(i) ? `<span class="unit-warn">Add a unit, so customers know what Rs. ${esc(i.price)} is for</span>` : ""}
            <div class="photo-actions">${photoActions(i)}</div>
          </div>
          <div class="form-check form-switch m-0">
            <input class="form-check-input stock-toggle" type="checkbox" role="switch"
              data-id="${esc(i.id)}" ${i.inStock !== false ? "checked" : ""} aria-label="In stock">
            <small class="${i.inStock !== false ? "text-success" : "text-danger"}">${i.inStock !== false ? "In stock" : "Out"}</small>
          </div>
        </div>
        <div class="d-flex flex-wrap gap-2 mt-2 align-items-center">
          <div class="input-group input-group-sm unit-box" style="max-width: 130px;">
            <span class="input-group-text">Unit</span>
            <input class="form-control item-unit ${needsUnit(i) ? "is-invalid" : ""}" maxlength="20" list="unitChoices" placeholder="kg"
              data-id="${esc(i.id)}" value="${esc(i.unit || "")}" aria-label="Unit for ${esc(i.name)}">
          </div>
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

  // ---------- item photos ----------
  function thumb(i) {
    const url = i.photo?.url;
    if (url && /^(https:|data:image\/)/.test(url)) {
      return `<img class="stock-thumb" src="${esc(url)}" alt="" loading="lazy" referrerpolicy="no-referrer" title="${esc(i.photo.credit || "")}">`;
    }
    return `<span class="stock-thumb empty" aria-hidden="true">${esc(([...(i.name || "?")][0] || "?").toUpperCase())}</span>`;
  }
  function photoActions(i) {
    const has = !!i.photo?.url;
    const auto = has && i.photoBy !== "owner";
    return [
      auto && `<button type="button" class="link-btn" data-photo="another" data-id="${esc(i.id)}">Another photo</button>`,
      !has && `<button type="button" class="link-btn" data-photo="find" data-id="${esc(i.id)}">Find photo</button>`,
      `<label class="link-btn mb-0">My photo<input type="file" accept="image/*" capture="environment" class="d-none photo-file" data-id="${esc(i.id)}"></label>`,
      has && `<button type="button" class="link-btn text-danger" data-photo="remove" data-id="${esc(i.id)}">Remove</button>`
    ].filter(Boolean).join("");
  }

  list.addEventListener("click", async e => {
    const btn = e.target.closest("[data-photo]");
    if (!btn) return;
    const id = btn.dataset.id;
    const ref = doc(db, "shops", uid, "items", id);
    if (btn.dataset.photo === "remove") {
      await updateDoc(ref, { photo: null, photoBy: "owner", updatedAt: serverTimestamp() }).catch(err => showError("Could not remove: " + err.message));
      return;
    }
    btn.disabled = true;
    btn.textContent = "Looking…";
    try {
      const r = await callApi("itemPhoto", { action: btn.dataset.photo, itemId: id }, { withAuth: true });
      if (!r.found) { btn.textContent = "No other photo found"; setTimeout(render, 2500); }
    } catch (err) {
      showError(err.message);
      render();
    }
  });

  // The owner's own photo: made small (about 20 KB) before saving
  list.addEventListener("change", async e => {
    if (!e.target.classList.contains("photo-file")) return;
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const url = await smallJpeg(file, 320, 30000);
      await updateDoc(doc(db, "shops", uid, "items", e.target.dataset.id),
        { photo: { url, source: "owner", credit: "Photo: the shop" }, photoBy: "owner", updatedAt: serverTimestamp() });
    } catch (err) {
      showError("Could not use that photo: " + err.message);
    }
  });

  document.getElementById("photosAll").addEventListener("click", async e => {
    const btn = e.currentTarget;
    const msg = document.getElementById("photosAllMsg");
    btn.disabled = true;
    msg.textContent = "Finding photos… this can take a minute.";
    try {
      const r = await callApi("itemPhoto", { action: "all" }, { withAuth: true });
      msg.textContent = r.done ? `Found ${r.found} photo${r.found === 1 ? "" : "s"} for ${r.done} item${r.done === 1 ? "" : "s"}.${r.left ? " Tap again for the rest." : ""}` : "Every item already has a photo (or you chose none).";
    } catch (err) {
      msg.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });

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
      } else if (e.target.classList.contains("item-unit")) {
        const u = cleanUnit(e.target.value);
        e.target.value = u;
        await updateDoc(ref, { unit: u, updatedAt: serverTimestamp() });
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
    const unit = cleanUnit(document.getElementById("itemUnit").value);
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

  // ---------- customers asking for items (requests from search) ----------
  const WEEK = 7 * 86400000;
  const ago = ms => {
    const d = Math.floor((Date.now() - ms) / 86400000);
    return d <= 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`;
  };
  const title = s => s.charAt(0).toUpperCase() + s.slice(1);
  let requests = [];
  onSnapshot(collection(db, "shops", uid, "requests"), snap => {
    requests = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      // an item the shop now sells in stock drops off by itself
      .filter(r => !items.some(i => i.inStock !== false && (i.name || "").toLowerCase() === (r.name || "").toLowerCase()))
      .sort((a, b) => (b.count || 0) - (a.count || 0) || (b.lastAt || 0) - (a.lastAt || 0));
    const box = document.getElementById("requestsBox");
    box.classList.toggle("d-none", !requests.length);
    document.getElementById("requestsList").innerHTML = requests.slice(0, 12).map(r => {
      const week = (r.dates || []).filter(t => t >= Date.now() - WEEK).length;
      const regular = (r.weekly || 0) + (r.monthly || 0);
      const local = r.local && r.local.toLowerCase() !== (r.name || "").toLowerCase() ? ` · ${esc(r.local)}` : "";
      return `
      <li>
        <div class="req-text">
          <b>${esc(title(r.name || ""))}${local}</b>
          <small>${r.count} request${r.count === 1 ? "" : "s"}${week && week !== r.count ? ` (${week} this week)` : ""}${regular ? ` · ${regular} want it regularly` : ""} · last ${ago(r.lastAt || 0)}</small>
        </div>
        <button type="button" class="btn btn-success btn-sm" data-req-add="${esc(r.id)}">Add to my shop</button>
        <button type="button" class="btn btn-link btn-sm text-secondary" data-req-dismiss="${esc(r.id)}" aria-label="Dismiss ${esc(r.name || "")}">Dismiss</button>
      </li>`;
    }).join("");
  }, () => { /* requests are optional; ignore errors */ });

  document.getElementById("requestsList").addEventListener("click", async e => {
    const add = e.target.closest("[data-req-add]");
    const dismiss = e.target.closest("[data-req-dismiss]");
    if (add) {
      const r = requests.find(x => x.id === add.dataset.reqAdd);
      if (!r) return;
      document.getElementById("itemName").value = title(r.name || "");
      if (r.local && /[\u0D80-\u0DFF]/.test(r.local)) document.getElementById("itemNameSi").value = r.local;
      document.getElementById("itemForm").scrollIntoView({ behavior: "smooth", block: "start" });
      document.getElementById("itemPrice").focus({ preventScroll: true });
    }
    if (dismiss) {
      dismiss.disabled = true;
      try { await deleteDoc(doc(db, "shops", uid, "requests", dismiss.dataset.reqDismiss)); }
      catch (err) { showError("Could not dismiss: " + err.message); dismiss.disabled = false; }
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

// Shrink a photo to a small JPEG data URL (max side `size`, at most `maxChars`)
function smallJpeg(file, size, maxChars) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, size / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      for (let q = 0.8; q >= 0.3; q -= 0.1) {
        const url = c.toDataURL("image/jpeg", q);
        if (url.length <= maxChars) return resolve(url);
      }
      reject(new Error("photo is too detailed, try another"));
    };
    img.onerror = () => reject(new Error("not a photo"));
    img.src = URL.createObjectURL(file);
  });
}
