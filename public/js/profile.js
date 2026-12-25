// =====================================================
// AI kade - shop profile (owner): photo, banner, name, area,
// description, phone, WhatsApp, hours, Google Maps location.
// Saved on shops/{uid}; customers see it on shop.html.
// Photos are made small in the browser and stored in the shop document.
// =====================================================
import { db, auth, doc, onSnapshot, setDoc, serverTimestamp, esc, callApi, signOut } from "./firebase.js";
import { mapsInfo, cleanPhone } from "./shopinfo.js";

const PHOTO = { w: 320, h: 320, maxChars: 80000 };     // about 60 KB
const BANNER = { w: 1200, h: 400, maxChars: 300000 };  // about 220 KB

export function initProfile(uid, onName = () => {}) {
  const $ = id => document.getElementById(id);
  const form = $("profileForm");
  const fields = { name: $("pfName"), area: $("pfArea"), type: $("pfType"), description: $("pfDesc"),
                   phone: $("pfPhone"), whatsapp: $("pfWhatsapp"), hours: $("pfHours"), mapsUrl: $("pfMaps") };
  const msg = $("pfMsg");
  const saveBtn = $("pfSave");
  let photo = "", banner = "", lat = null, lng = null;
  let loaded = false, editing = false;

  $("viewShopLink").href = `shop.html?shop=${encodeURIComponent(uid)}`;

  const show = (text, ok = true) => {
    msg.textContent = text;
    msg.className = `small mt-3 mb-0 ${ok ? "text-success" : "text-danger"}`;
    msg.classList.toggle("d-none", !text);
  };

  let shopName = "";
  const delInput = $("delConfirm"), delBtn = $("delBtn"), delMsg = $("delMsg");
  function checkDelete() {
    delBtn.disabled = !shopName || delInput.value.trim().toLowerCase() !== shopName.trim().toLowerCase();
  }

  // ---------- fill the form from Firestore ----------
  onSnapshot(doc(db, "shops", uid), snap => {
    const s = snap.data() || {};
    onName(s.name || "");
    $("pfVisible").checked = s.hidden !== true;
    $("pfVisibleNote").textContent = s.hidden === true
      ? "Hidden. Customers can't see or order from your shop. Your data is kept."
      : "Customers can find your shop and order.";
    shopName = s.name || "";
    $("delName").textContent = shopName;
    checkDelete();
    if (editing && loaded) return;            // don't overwrite what the owner is typing
    for (const [key, input] of Object.entries(fields)) input.value = s[key] || "";
    $("pfDelivery").checked = s.delivery === true;
    $("pfOrderEmail").value = s.orderEmail || "";
    photo = s.photo || ""; banner = s.banner || "";
    lat = typeof s.lat === "number" ? s.lat : null;
    lng = typeof s.lng === "number" ? s.lng : null;
    loaded = true;
    preview();
  });
  form.addEventListener("input", () => { editing = true; preview(); });

  // ---------- live preview ----------
  function preview() {
    $("pfNamePrev").textContent = fields.name.value.trim() || "Your shop";
    $("pfAreaPrev").textContent = fields.area.value.trim();
    $("pfPhotoPrev").style.backgroundImage = photo ? `url("${photo}")` : "";
    $("pfPhotoPrev").textContent = photo ? "" : (fields.name.value.trim()[0] || "🏪").toUpperCase();
    $("pfBannerPrev").style.backgroundImage = banner ? `url("${banner}")` : "";
    $("pfPhotoRemove").classList.toggle("d-none", !photo);
    $("pfBannerRemove").classList.toggle("d-none", !banner);
    const info = mapsInfo(fields.mapsUrl.value.trim(), lat, lng);
    $("pfMapsInfo").innerHTML = info.ok
      ? `✓ Location set${info.lat != null ? ` (${info.lat.toFixed(5)}, ${info.lng.toFixed(5)})` : ""} · <a href="${esc(info.link)}" target="_blank" rel="noopener">check on Google Maps ↗</a>`
      : fields.mapsUrl.value.trim()
        ? `<span class="text-danger">That doesn't look like a Google Maps link. Copy it from Google Maps → Share.</span>`
        : "Tap “Use my location” while you are in the shop, or paste a link from Google Maps.";
  }

  // ---------- photos ----------
  async function pick(input, size, set) {
    const file = input.files[0];
    input.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) return show("Please choose a photo.", false);
    try {
      set(await resizeCover(file, size));
      editing = true;
      preview();
      show("Photo ready. Tap Save profile to keep it.");
    } catch (err) {
      show("Could not use that photo: " + err.message, false);
    }
  }
  $("pfPhoto").addEventListener("change", e => pick(e.target, PHOTO, v => (photo = v)));
  $("pfBanner").addEventListener("change", e => pick(e.target, BANNER, v => (banner = v)));
  $("pfPhotoRemove").addEventListener("click", () => { photo = ""; editing = true; preview(); });
  $("pfBannerRemove").addEventListener("click", () => { banner = ""; editing = true; preview(); });

  // ---------- location ----------
  fields.mapsUrl.addEventListener("input", () => { lat = null; lng = null; });
  $("pfLocate").addEventListener("click", () => {
    if (!navigator.geolocation) return show("This phone can't share its location.", false);
    const btn = $("pfLocate");
    btn.disabled = true;
    btn.textContent = "Finding…";
    navigator.geolocation.getCurrentPosition(pos => {
      lat = Number(pos.coords.latitude.toFixed(6));
      lng = Number(pos.coords.longitude.toFixed(6));
      fields.mapsUrl.value = `https://www.google.com/maps?q=${lat},${lng}`;
      editing = true;
      preview();
      show("Location found. Tap Save profile to keep it.");
      btn.disabled = false;
      btn.textContent = "Use my location";
    }, err => {
      show(err.code === 1 ? "Location permission was blocked. Allow it in the browser, or paste a Google Maps link." : "Could not get your location. Try again outside, or paste a Google Maps link.", false);
      btn.disabled = false;
      btn.textContent = "Use my location";
    }, { enableHighAccuracy: true, timeout: 15000 });
  });

  // ---------- show / hide the shop (saved straight away) ----------
  $("pfVisible").addEventListener("change", async e => {
    const visible = e.target.checked;
    if (!visible && !confirm("Hide your shop? Customers won't see it or be able to order until you show it again.")) {
      e.target.checked = true;
      return;
    }
    e.target.disabled = true;
    try {
      await setDoc(doc(db, "shops", uid), { hidden: !visible }, { merge: true });
    } catch (err) {
      e.target.checked = !visible;
      alert("Could not change: " + err.message);
    } finally {
      e.target.disabled = false;
    }
  });

  // ---------- delete the shop (the server deletes everything) ----------
  delInput.addEventListener("input", checkDelete);
  delBtn.addEventListener("click", async () => {
    if (!confirm(`Delete "${shopName}" and everything in it? This can't be undone.`)) return;
    delBtn.disabled = true;
    delBtn.textContent = "Deleting…";
    delMsg.classList.add("d-none");
    try {
      await callApi("deleteShop", { confirm: delInput.value.trim() }, { withAuth: true });
      await signOut(auth);
      location.href = "login.html?deleted=1";
    } catch (err) {
      delBtn.textContent = "Delete shop";
      checkDelete();
      delMsg.textContent = err.message;
      delMsg.classList.remove("d-none");
    }
  });

  // ---------- save ----------
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const v = Object.fromEntries(Object.entries(fields).map(([k, input]) => [k, input.value.trim()]));
    if (!v.name) return show("Enter your shop name.", false);
    const phone = cleanPhone(v.phone), whatsapp = cleanPhone(v.whatsapp);
    if (v.phone && !phone) return show("Check the phone number (digits only, e.g. 0771234567).", false);
    if (v.whatsapp && !whatsapp) return show("Check the WhatsApp number (digits only).", false);
    const orderEmail = $("pfOrderEmail").value.trim().toLowerCase();
    if (orderEmail && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(orderEmail)) return show("Check the order email address.", false);
    const maps = mapsInfo(v.mapsUrl, lat, lng);
    if (v.mapsUrl && !maps.ok) return show("That doesn't look like a Google Maps link.", false);

    saveBtn.disabled = true;
    try {
      await setDoc(doc(db, "shops", uid), {
        name: v.name, area: v.area, type: v.type, description: v.description, hours: v.hours,
        phone, whatsapp,
        delivery: $("pfDelivery").checked,
        orderEmail,
        mapsUrl: v.mapsUrl ? maps.link : "",
        lat: maps.lat ?? null, lng: maps.lng ?? null,
        photo, banner,
        profileUpdatedAt: serverTimestamp()
      }, { merge: true });
      editing = false;
      show("✓ Saved. Customers see it now.");
    } catch (err) {
      show("Could not save: " + err.message, false);
    } finally {
      saveBtn.disabled = false;
    }
  });
}

// Crop the middle of the photo to the size we want, then make it a small JPEG
function resizeCover(file, { w, h, maxChars }) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.max(w / img.width, h / img.height);
      const sw = w / scale, sh = h / scale;
      const canvas = document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      canvas.getContext("2d").drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, 0, 0, w, h);
      for (const q of [0.8, 0.7, 0.6, 0.5, 0.4]) {
        const data = canvas.toDataURL("image/jpeg", q);
        if (data.length <= maxChars) return resolve(data);
      }
      reject(new Error("photo is too detailed, try another one"));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("this file can't be opened as a photo")); };
    img.src = url;
  });
}
