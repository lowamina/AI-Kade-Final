// =====================================================
// STEP: paste your Firebase web app config here.
// Firebase console → Project settings → General → Your apps → Web app → "Config".
// (This config is not a secret. The Gemini key is NOT here; it lives in Firebase Secrets.)
// =====================================================

export const firebaseConfig = {
  apiKey: "AIzaSyArfogxP-88CDZbSpLZo-QDJeN8CaGitDY",
  authDomain: "ai-kade.firebaseapp.com",
  projectId: "ai-kade",
  storageBucket: "ai-kade.firebasestorage.app",
  messagingSenderId: "45740342023",
  appId: "1:45740342023:web:da2e828e09ceb6d1c123a2"
};

// true  = when the site runs on localhost, use the Firebase emulators (safe testing)
// false = always use the real Firebase project
export const USE_EMULATORS = true;
