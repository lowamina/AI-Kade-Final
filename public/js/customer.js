// =====================================================
// AI kade - customer account (optional)
// Google sign-in for customers. Guests can still order without it.
// The account keeps: name, phone, address, email, favourite shops
//   customers/{uid}            (only this customer can read or change it)
//   customers/{uid}/orders     (written by the backend when they order)
// Signing in here never creates a shop: a shop is only made on login.html.
// =====================================================
import {
  auth, db, doc, getDoc, setDoc, serverTimestamp, callApi,
  GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged
} from "./firebase.js";
import { myOrders as phoneOrders } from "./cart.js";

let profile = null;            // the signed-in customer's saved details
let loadedFor = null;
const listeners = new Set();

// cb(user, profile): runs now and every time sign-in changes
export function watchCustomer(cb) {
  listeners.add(cb);
  if (loadedFor !== null) cb(auth.currentUser, profile);
  return () => listeners.delete(cb);
}

onAuthStateChanged(auth, async user => {
  profile = null;
  if (user) {
    try {
      const snap = await getDoc(doc(db, "customers", user.uid));
      profile = snap.exists() ? snap.data() : {};
    } catch {
      profile = {};
    }
  }
  loadedFor = user ? user.uid : "";
  listeners.forEach(cb => cb(user, profile));
});

export const currentCustomer = () => auth.currentUser;

// Resolves once the signed-in customer's saved details have loaded
export function whenLoaded() {
  return new Promise(resolve => {
    const done = () => loadedFor !== null && loadedFor === (auth.currentUser?.uid || "");
    if (done()) return resolve();
    const off = watchCustomer(() => { if (done()) { off(); resolve(); } });
  });
}
export const currentProfile = () => profile || {};

export async function signInCustomer() {
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
    return true;
  } catch (err) {
    if (err.code === "auth/popup-closed-by-user" || err.code === "auth/cancelled-popup-request") return false;
    throw new Error(err.code === "auth/popup-blocked"
      ? "Your browser blocked the sign-in window. Allow pop-ups for this site and try again."
      : "Could not sign in. Please try again.");
  }
}

export const signOutCustomer = () => signOut(auth);

// Save name / phone / address / email (only the fields given)
export async function saveProfile(fields) {
  const user = auth.currentUser;
  if (!user) return;
  const clean = {};
  for (const [k, max] of [["name", 60], ["phone", 20], ["address", 200], ["email", 120]]) {
    if (typeof fields[k] === "string") clean[k] = fields[k].trim().slice(0, max);
  }
  await setDoc(doc(db, "customers", user.uid), { ...clean, updatedAt: serverTimestamp() }, { merge: true });
  profile = { ...(profile || {}), ...clean };
}

export const isFav = shopId => (profile?.favs || []).includes(shopId);

// Add or remove a favourite shop. Returns the new state (true = favourite).
export async function toggleFav(shopId) {
  const user = auth.currentUser;
  if (!user) throw new Error("Sign in to save favourite shops.");
  const favs = new Set(profile?.favs || []);
  const on = !favs.has(shopId);
  on ? favs.add(shopId) : favs.delete(shopId);
  const list = [...favs].slice(-50);
  await setDoc(doc(db, "customers", user.uid), { favs: list, updatedAt: serverTimestamp() }, { merge: true });
  profile = { ...(profile || {}), favs: list };
  listeners.forEach(cb => cb(user, profile));
  return on;
}

// The customer's orders from every phone. Orders made on this phone before
// signing in are added to the account the first time.
export async function accountOrders() {
  const claim = phoneOrders().map(o => ({ shopId: o.shopId, orderId: o.orderId }));
  const r = await callApi("myOrders", { claim }, { withAuth: true });
  return r.orders || [];
}
