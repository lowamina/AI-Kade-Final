// =====================================================
// AI kade - Firebase setup + shared helpers
// Every page imports Firebase from here, so the version is in one place.
// =====================================================

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, connectAuthEmulator, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, connectFirestoreEmulator
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig, USE_EMULATORS } from "./config.js";

export {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, collectionGroup, onSnapshot,
  query, where, orderBy, writeBatch, increment, arrayUnion, serverTimestamp, Timestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
export { GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged };

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

const isLocal = ["localhost", "127.0.0.1"].includes(location.hostname);
if (USE_EMULATORS && isLocal) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
}

// Our backend's address. We call the functions directly, not through the website's
// /api/... route, because that route cuts every request off after 60 seconds.
const FUNCTIONS_REGION = "us-central1";
const FUNCTIONS_URL = USE_EMULATORS && isLocal
  ? `http://127.0.0.1:5001/${firebaseConfig.projectId}/${FUNCTIONS_REGION}`
  : `https://${FUNCTIONS_REGION}-${firebaseConfig.projectId}.cloudfunctions.net`;

// Call our backend (agent, ask). Owner calls send the login token.
// There is no time limit here: it waits until the backend answers.
export async function callApi(path, body, { withAuth = false } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (withAuth) {
    if (!auth.currentUser) throw new Error("Please sign in again.");
    headers.Authorization = "Bearer " + (await auth.currentUser.getIdToken());
  }
  let response;
  try {
    response = await fetch(`${FUNCTIONS_URL}/${path}`, { method: "POST", headers, body: JSON.stringify(body) });
  } catch {
    throw new Error("No internet connection. Check your connection and try again.");
  }
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(json.error || `Server error (${response.status}).`);
  return json;
}

// Stop user text from being run as HTML
export function esc(text) {
  return String(text ?? "").replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function rs(n) {
  return n == null || n === "" ? "—" : "Rs. " + Number(n).toLocaleString("en-LK");
}

// Make a safe document id from a name ("Sunil aiya" → "sunil-aiya")
export function slug(text) {
  const s = String(text).toLowerCase().trim()
    .replace(/\s+/g, "-")
    .replace(/[^\p{L}\p{M}\p{N}-]/gu, "")
    .slice(0, 60);
  return s || "id-" + Date.now().toString(36);
}
