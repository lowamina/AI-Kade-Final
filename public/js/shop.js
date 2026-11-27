// =====================================================
// AI kade - public shop page (customers)
// shop.html?shop=<shopId>  → live items + "Ask the kade"
// shop.html               → list of shops
// =====================================================
import { db, doc, collection, getDocs, onSnapshot, callApi, esc, rs } from "./firebase.js";

const shopId = new URLSearchParams(location.search).get("shop");
const shopName = document.getElementById("shopName");
const shopSub = document.getElementById("shopSub");
const errorBox = document.getElementById("shopError");

const showError = t => { errorBox.textContent = t; errorBox.classList.toggle("d-none", !t); };

if (!shopId) {
  showShopList();
} else {
  showShop(shopId);
}

// ---------- list of shops ----------
async function showShopList() {
  shopSub.textContent = "Shops that update their stock by voice";
  document.getElementById("shopPicker").classList.remove("d-none");
  try {
    const snap = await getDocs(collection(db, "shops"));
    document.getElementById("shopLinks").innerHTML = snap.docs.map(d => `
      <a class="list-group-item list-group-item-action" href="shop.html?shop=${encodeURIComponent(d.id)}">
        <span class="fw-semibold">${esc(d.data().name)}</span>
        ${d.data().area ? `<small class="text-muted"> · ${esc(d.data().area)}</small>` : ""}
      </a>`).join("") || `<p class="text-muted">No shops yet.</p>`;
  } catch (err) {
    showError("Could not load shops: " + err.message);
  }
}

// ---------- one shop ----------
function showShop(id) {
  document.getElementById("shopView").classList.remove("d-none");
  const list = document.getElementById("itemList");
  const search = document.getElementById("search");
  const empty = document.getElementById("empty");
  let items = [];
  let lastUpdate = null;

  onSnapshot(doc(db, "shops", id), snap => {
    if (!snap.exists()) return showError("This shop does not exist.");
    const s = snap.data();
    shopName.textContent = s.name;
    document.title = `${s.name} – AI kade`;
    updateSub(s.area);
  });

  function updateSub(area = "") {
    const when = lastUpdate ? `updated ${timeAgo(lastUpdate)}` : "";
    shopSub.textContent = [area, "powered by AI kade", when].filter(Boolean).join(" · ");
  }

  onSnapshot(collection(db, "shops", id, "items"), snap => {
    items = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.inStock !== false) - (a.inStock !== false) || (a.name || "").localeCompare(b.name || ""));
    const times = items.map(i => i.updatedAt?.toDate?.()).filter(Boolean);
    lastUpdate = times.length ? new Date(Math.max(...times)) : null;
    render();
  }, err => showError("Could not load items: " + err.message));

  function render() {
    const q = search.value.trim().toLowerCase();
    const shown = items.filter(i => (i.name || "").toLowerCase().includes(q) || (i.nameSi || "").includes(q));
    empty.classList.toggle("d-none", shown.length > 0);
    list.innerHTML = shown.map(i => {
      const inStock = i.inStock !== false;
      return `
        <div class="col-6 col-md-4">
          <div class="card item-card h-100 ${inStock ? "" : "out"}">
            <div class="card-body">
              <h2 class="h6 mb-0">${esc(i.nameSi || i.name)}</h2>
              <small class="text-muted">${esc(i.name)}${i.unit ? " · " + esc(i.unit) : ""}</small>
              <p class="fw-bold my-2">${rs(i.price)}</p>
              <span class="badge ${inStock ? "bg-success" : "bg-danger"}">${inStock ? "In stock" : "Out of stock"}</span>
            </div>
          </div>
        </div>`;
    }).join("");
  }
  search.addEventListener("input", render);

  // ---------- Ask the kade ----------
  const askForm = document.getElementById("askForm");
  const askInput = document.getElementById("askInput");
  const askBtn = document.getElementById("askBtn");
  const answer = document.getElementById("askAnswer");

  askForm.addEventListener("submit", async e => {
    e.preventDefault();
    const question = askInput.value.trim();
    if (!question) return;
    askBtn.disabled = true;
    answer.classList.remove("d-none", "text-danger");
    answer.textContent = "Checking…";
    try {
      const { reply } = await callApi("ask", { shopId: id, question });
      answer.textContent = reply;
      askInput.value = "";
    } catch (err) {
      answer.classList.add("text-danger");
      answer.textContent = err.message;
    } finally {
      askBtn.disabled = false;
    }
  });
}

function timeAgo(date) {
  const mins = Math.round((Date.now() - date.getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  return date.toLocaleDateString("en-GB");
}
