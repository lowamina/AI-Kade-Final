// =====================================================
// AI kade - sign in + first-time shop setup
// =====================================================
import {
  auth, db, doc, getDoc, setDoc, serverTimestamp,
  GoogleAuthProvider, signInWithPopup, onAuthStateChanged
} from "./firebase.js";

const signInBox = document.getElementById("signInBox");
const shopForm = document.getElementById("shopForm");
const googleBtn = document.getElementById("googleBtn");
const msg = document.getElementById("loginMsg");

function showMsg(text) {
  msg.textContent = text;
  msg.classList.toggle("d-none", !text);
}

// Just deleted a shop: say so (once)
if (new URLSearchParams(location.search).get("deleted")) {
  msg.classList.replace("text-danger", "text-success");
  showMsg("Your shop was deleted. You can sign in again to create a new shop.");
  history.replaceState(null, "", "login.html");
}

googleBtn.addEventListener("click", async () => {
  showMsg("");
  googleBtn.disabled = true;
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
  } catch (err) {
    showMsg(err.code === "auth/popup-closed-by-user" ? "Sign in was cancelled." : "Could not sign in: " + err.message);
  } finally {
    googleBtn.disabled = false;
  }
});

// After sign in: go to the owner page, or create the shop first
onAuthStateChanged(auth, async user => {
  if (!user) return;
  try {
    const shop = await getDoc(doc(db, "shops", user.uid));
    if (shop.exists()) {
      location.href = "owner.html";
    } else {
      signInBox.classList.add("d-none");
      shopForm.classList.remove("d-none");
      document.getElementById("shopName").focus();
    }
  } catch (err) {
    showMsg("Could not load your shop: " + err.message);
  }
});

shopForm.addEventListener("submit", async e => {
  e.preventDefault();
  const name = document.getElementById("shopName").value.trim();
  const area = document.getElementById("shopArea").value.trim();
  if (!name) return showMsg("Enter your shop name.");

  try {
    await setDoc(doc(db, "shops", auth.currentUser.uid), {
      name,
      area,
      ownerUid: auth.currentUser.uid,
      createdAt: serverTimestamp()
    });
    location.href = "owner.html";
  } catch (err) {
    showMsg("Could not create the shop: " + err.message);
  }
});
