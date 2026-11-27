# AI kade

Your kade, online. Just send a voice note.

A Sri Lankan kade owner keeps an online shop up to date by sending Sinhala, Tamil or Singlish voice notes, bill photos or short texts. Clear typed messages are understood instantly; voice notes, bill photos and anything unclear go to Google Gemini. The owner confirms every change with one tap. Customers see live stock and can ask "sini thiyenawada?" on the shop page. Built for DevFest Sri Lanka 2026 · AI Kasthiram by the Prompt Kasthirams team.

## What's inside

```
ai-kade/
  public/                 ← website (Firebase Hosting)
    index.html            landing page
    login.html            Google sign-in + first-time shop setup
    owner.html            owner app: Chat · Stock · Naya pota
    shop.html             public shop page + "Ask the kade"
    css/style.css
    js/config.js          Firebase web config (not secret)
    js/firebase.js        Firebase setup + helpers
    js/media.js           voice → WAV, photo → JPEG (Gemini can't read WebM)
    js/login.js  owner.js  chat.js  stock.js  naya.js  shop.js
  functions/              ← backend (Cloud Functions)
    index.js              /api/agent (owner) and /api/ask (customers)
    quick.js              instant understanding of clear typed messages (no AI)
    words.js              Sinhala / Singlish / Tamil kade words (one place to add more)
    prompts.js            Gemini instructions + answer formats
    .env                  GEMINI_MODEL (no secrets)
    .secret.local         GEMINI_API_KEY for local testing (never committed)
  tests/                  ← run with: npm test   (no internet needed)
    quick.test.js         44 phrase tests: Sinhala, Singlish, Tamil, naya, sold, questions
    backend.test.js       28 backend tests: security, AI path, errors, retries, limits
  tools/
    test-gemini.js        checks how fast Gemini answers from your laptop
  firestore.rules         security rules
  firebase.json           hosting, functions, emulators
```

## How it works

1. The owner types, records a voice note or sends a bill photo in **owner.html → Chat**.
2. The browser converts audio to WAV and photos to JPEG, then calls **`/api/agent`** with the owner's login token.
3. The backend checks the token and loads the shop's items and naya customers.
   - **Clear typed messages** ("pan iwarai", "bithtara 30k awa", "sunil aiyata 500k naya", "முட்டை 24 வந்துச்சு") are understood **instantly** by `quick.js`, without using the AI. The chat marks these with ⚡.
   - **Voice notes, bill photos and unclear text** go to **Gemini**, which returns `{ heard, reply, actions[] }` in a fixed JSON format.
4. The backend removes anything unsafe or impossible, and fixes common slips (an item that already exists is never re-added; "SUNIL AIYA" and "Sunil aiya" are the same customer).
5. The owner sees what was heard and the suggested changes, and taps **✅ Save**. Only then does the app write to **Firestore**, and the rules allow only the shop's owner to write.
6. **shop.html** updates live. Customer questions go to **`/api/ask`**; simple ones are answered instantly from the live stock, in the customer's language. Out-of-stock and not-sold items are logged as missed sales and shown in the owner's Stock tab.

## Security

- Each shop's id is the owner's user id. Only that user can change the shop, its items and its naya pota.
- The naya pota (credit book) can only be read by the owner.
- The Gemini API key is stored in **Firebase Secrets** (live) and `functions/.secret.local` (laptop), never in the website code or on GitHub.
- The AI never saves anything itself: the owner confirms every change.
- Names and notes are escaped before they're shown, so nobody can inject code.
- "Ask the kade" is limited to 10 AI questions per minute per shop, to protect the Gemini quota.

## Run it on your laptop

```
cd functions
npm install
cd ..
```
Create `functions/.secret.local` with your key from Google AI Studio:
```
GEMINI_API_KEY=paste-your-key-here
```
Start (keeps your test data between runs):
```
npm start
```
Open **http://127.0.0.1:5000** (the app) and **http://127.0.0.1:4000** (database and logs).
Stop with **Ctrl+C once**, and wait for "Export complete".

> Live Server (port 5500) can't reach `/api/...`. Use the emulators (port 5000) or the live site.
> Run the emulators in one terminal only. "Port taken" means they're already running in another terminal.

## Deploy

```
firebase functions:secrets:set GEMINI_API_KEY     (only when the key changes)
firebase deploy                                    (or: --only functions / --only hosting)
```
Live at **https://ai-kade.web.app**. The microphone works on phones there (https).
Laptop and live site run separate copies: a change reaches the live site only after `firebase deploy`.

## Tests

```
npm test
```
Runs 72 tests with a fake Firebase and a fake Gemini, so they need no internet, packages or key. They check every phrase type, security, the AI path, error handling and limits. A full browser test of the whole app (login, Stock, Naya pota, chat, voice, photo, shop page, a second owner) also passed with 50/50 checks during development.

What the tests can't check is the real Gemini's understanding of real Sinhala and Tamil voice notes. Check that by hand with the list below.

## Checking real voice notes (by hand, once)

On the live site, send each and note whether "I heard" is right:

| Say | Expected |
| --- | --- |
| අද පාන් ඉවරයි | Bread out of stock |
| බිත්තර 30ක් ආවා | Eggs +30 |
| පොල් ගෙඩි 10ක් ආවා | New item Coconut, 10 |
| සුනිල් අයියාට 500ක් නය | Naya: Sunil aiya Rs. 500 |
| முட்டை 24 வந்துச்சு (Tamil) | Eggs +24 |
| சீனி முடிஞ்சுது (Tamil) | Sugar out of stock |

If one is wrong, add the word to `functions/words.js` (both the instant understanding and the AI use it), run `npm test`, then deploy.

## Common problems

| What you see | Meaning | Fix |
| --- | --- | --- |
| "AI model not available…" | Wrong model name | Set `GEMINI_MODEL=gemini-3-flash-preview` in `functions/.env`, restart / deploy |
| "AI limit reached…" | Free tier used up (5 per minute, 20 per day, counted per project) | Wait a minute, or until about 1:30 PM Sri Lanka time the next day. New keys in the same project share the limit. |
| "The AI took too long…" | Free-tier request stuck in Google's queue (it already retried once) | Type it instead (instant), try again later, or use a paid-tier key / hackathon credits |
| "The Gemini API key is missing or not valid" | Key problem | Check `functions/.secret.local` (laptop) or run `firebase functions:secrets:set GEMINI_API_KEY` (live) |
| Server error 502 / 504 | The backend didn't start or took over 60 seconds | Make sure the deploy finished / the emulators were restarted, then check the logs |
| "Port … taken" | Emulators already running | Use the other terminal, or stop it first |
| "Missing or insufficient permissions" | Rules not deployed | `firebase deploy --only firestore:rules` |

Logs: **http://127.0.0.1:4000 → Logs** (laptop), or `firebase functions:log --only agent` (live).
Speed check from your laptop: `npm run speedtest` (uses 3 Gemini requests).

## AI tools used to build it

- Google Antigravity
- Google AI Studio and the Gemini API (Gemini 3 Flash)
- Claude (coding assistant)
- (add any others the team used)
