# AI kade

**Your kade, online. Just send a voice note.**
ඔබේ කඩේ online කරන්න — voice note එකක් යවන්න විතරයි.

AI kade lets a small Sri Lankan grocery shop (kade) owner run an online shop by sending **Sinhala, Tamil or Singlish voice notes, bill photos or short texts**. A Google Gemini agent turns what the owner says into stock, price and credit (naya) changes, and the owner confirms each one with a single tap. Customers see live stock and can ask *"sini thiyenawada?"* before they walk over.

Built for **DevFest Sri Lanka 2026 · AI Kasthiram** by the **Prompt Kasthirams** team.

| | |
| --- | --- |
| **Live app** | https://ai-kade.web.app |
| **Demo video** | https://youtu.be/hlD5TGHCKQY |
| **Source code** | https://github.com/lowamina/AI-Kade-Finala |
| **Track** | [ add the track, e.g. Future of Work ] |
| **Team** | Prompt Kasthirams: [ name 1 ], [ name 2 ], [ name 3 ], [ name 4 ] |

[![Watch the AI kade demo](https://img.youtube.com/vi/hlD5TGHCKQY/hqdefault.jpg)](https://youtu.be/hlD5TGHCKQY)

*Click the picture to watch the demo video.*

---

## The problem

- Most kade owners keep stock in their head and credit in a paper **naya pota**.
- Customers walk over and find the item is finished.
- Owners lose track of who owes what.
- Shop apps expect typing, in English, on a small phone, while the owner is serving customers.

## What AI kade does

| Feature | How the owner uses it |
| --- | --- |
| 🎤 **Voice stock updates** | *"pan iwarai, bithtara 30k awa"* → bread out of stock, eggs +30 |
| 📷 **Bill photo to stock** | Snap the distributor's bill; every line becomes a stock update |
| 📒 **Digital naya pota** | *"Sunil aiyata rupiyal 500 naya"* → Sunil aiya owes Rs. 500; balances add up by themselves |
| 🛒 **Live shop page** | Customers see what is in stock right now, with prices |
| 💬 **Ask the kade** | Customers ask in Sinhala, Tamil or English: *"sini thiyenawada?"*, *"சீனி இருக்கா?"* |
| 📉 **Missed sales** | When customers ask for something that is out, it is counted, so the owner knows what to restock |

The owner always sees **"I heard: …"** and the suggested changes, and nothing is saved until they tap **✅ Save**.

## How it works

```
Owner: voice note / bill photo / text
        │
        ▼
Browser ── audio → WAV, photo → JPEG ──► Cloud Function /agent  (checks the owner's login)
                                              │
                         clear typed text ────┤──── voice, photo, unclear text
                                              │
                    quick.js (instant ⚡)      │      Gemini API (JSON actions)
                                              ▼
                     Safety checks: remove impossible actions, match existing items/customers
                                              │
                                              ▼
                     Owner taps ✅ Save ──► Firestore ──► Shop page updates live
                                                              │
                     Customer asks "sini thiyenawada?" ──► Cloud Function /ask ──► answer + missed-sale log
```

## Google AI and technology used

- **Gemini API** (`gemini-3.8-flash`, with `gemini-3.6-flash` and `gemini-3.5-flash-lite` as automatic backups when Google is overloaded)
  - understands **audio, images and text** in one call, including code-mixed Sinhala, Tamil and Singlish
  - knows that the Sinhala suffix "k" (*"30k"* = *"30ක්"*) is not thousands
  - returns **structured JSON** (a response schema), so every answer is an exact action: `set_stock`, `add_qty`, `remove_qty`, `set_qty`, `set_price`, `add_item`, `add_credit`, `add_payment`
- **Google AI Studio**: used to write and test the system instructions with real kade phrases
- **Google Antigravity**: the IDE the project was built in
- **Firebase**: Hosting, Authentication (Google sign-in), Firestore, Cloud Functions (Node 22) and Secret Manager

## Responsible AI and security

- **The AI only prepares changes.** Nothing is saved until the owner confirms with ✅ Save.
- **It asks instead of guessing.** If no item is named (*"kilo ekak wikuna"*), the audio is silent, or an amount is unclear (*"10k badu naya"* = 10 goods, not Rs. 10), it asks a question and changes nothing.
- **It never swaps items.** *"pol gedi"* (coconut) is never turned into bread.
- **Private credit book.** The naya pota can only be read by the shop's owner (Firestore security rules).
- **Each shop belongs to one owner.** Only that Google account can change its items, prices and naya pota.
- **The API key is never in the website or on GitHub.** It is kept in Firebase Secrets (live) and a git-ignored file (laptop).
- **Limits on public questions.** "Ask the kade" allows 10 AI questions per minute per shop.
- **Safe display.** Names and notes are escaped before they are shown.

## About the live demo and AI credits

The live demo runs on the **Gemini API credits provided by DevFest Sri Lanka** for this hackathon. These credits are limited, so:

- If a voice note or bill photo shows **"This demo's Gemini AI credit has run out"** or **"usage limit"**, the demo's AI credit or quota is used up for now. It is **not** a bug in AI kade; the app itself keeps working.
- At busy times, Google's AI can return **"high demand" (503)**. The app retries and switches to a backup Gemini model automatically.
- **Works without the AI:** sign-in, the shop page, live stock, the naya pota, adding items by hand, and clear typed messages, which are answered instantly (⚡):
  - `parippu 250 awa`: adds 250 dhal
  - `pan iwarai`: bread is out of stock
  - `Sunil aiyata 500 naya`: adds Rs. 500 credit for Sunil aiya

The **demo video** shows every feature working with the credits active.

## Try it (for judges)

1. Open **https://ai-kade.web.app** → **I'm the shop owner** → sign in with Google.
2. Create a shop and add 3–4 items in **📦 Stock** (bread, eggs, sugar, dhal).
3. In **💬 Chat**, type or say:

| Say or type | What happens |
| --- | --- |
| `pan iwarai` | Bread: out of stock |
| `bithtara 30k awa` | Eggs +30 |
| `parippu 2k wikununa` | Dhal −2 (sold) |
| `sini 300 karanna` | Sugar price Rs. 300 |
| `Sunil aiyata rupiyal 500 naya` | Naya: Sunil aiya Rs. 500 |
| `Sunil aiya rupiyal 200 gewwa` | Sunil aiya paid Rs. 200 |
| `முட்டை 24 வந்துச்சு` (Tamil) | Eggs +24 |
| 📷 a distributor bill | One update per line |

4. Tap **Copy shop link**, open it, and ask **"sini thiyenawada?"** in *Ask the kade*.

## Proof for bonus points

All screenshots are in [`docs/proof/`](docs/proof/). Personal email addresses are blurred.

### Gemini credits (DevFest Sri Lanka event credit)

We claimed the DevFest Gemini credit and linked it to the Google Cloud project behind our Gemini API key, so the live demo runs on it.

| Date | Proof |
| --- | --- |
| 1 Dec | <img src="docs/proof/credits-dec01-claimed.png" width="420" alt="Credit claimed 1 Dec"> <img src="docs/proof/credits-dec01-billing-button.png" width="420" alt="Credit claimed 1 Dec, billing account"> |
| 1 Dec (teammate) | <img src="docs/proof/credits-dec01-teammate.png" width="420" alt="Teammate claimed the credit 1 Dec"> |
| 7 Dec | <img src="docs/proof/credits-dec07-create-project.png" width="420" alt="Credit claim 7 Dec, creating the project"> |

### Built in Google Antigravity

<img src="docs/proof/antigravity-ide.png" width="860" alt="AI kade open in Google Antigravity">

<img src="docs/proof/antigravity-emulators.png" width="420" alt="Running the Firebase emulators from Antigravity"> <img src="docs/proof/antigravity-teammate.jpg" width="420" alt="A teammate working on AI kade in Antigravity">

### Google AI Studio

Testing the shop assistant's system instructions with Sinhala and Tamil messages, and the AI Studio app build:

<img src="docs/proof/ai-studio-prompt-test.jpg" width="420" alt="Testing prompts in AI Studio"> <img src="docs/proof/ai-studio-system-instructions.jpg" width="420" alt="System instructions in AI Studio">

<img src="docs/proof/ai-studio-build-app.jpg" width="420" alt="AI kade in AI Studio Build"> <img src="docs/proof/ai-studio-build-code.jpg" width="420" alt="AI Studio Build code view">

### Firebase

<img src="docs/proof/firebase-overview.png" width="420" alt="Firebase project overview: Hosting, Functions, Firestore"> <img src="docs/proof/emulator-suite.png" width="420" alt="Firebase Emulator Suite">

<img src="docs/proof/firestore-shops.png" width="420" alt="Firestore shops"> <img src="docs/proof/firestore-shop-data.png" width="420" alt="Firestore shop data">

### The app working (live site)

<img src="docs/proof/app-live-owner-and-shop.png" width="860" alt="Shop page and owner chat on ai-kade.web.app">

## What's inside

```
public/                  website (Firebase Hosting)
  index.html             landing page
  login.html             Google sign-in + first-time shop setup
  owner.html             owner app: Chat · Stock · Naya pota
  shop.html              public shop page + "Ask the kade"
  css/style.css
  js/config.js           Firebase web config (public by design, not a secret)
  js/firebase.js         Firebase setup + helpers
  js/media.js            voice → WAV, photo → JPEG
  js/chat.js stock.js naya.js login.js owner.js shop.js
functions/               backend (Cloud Functions)
  index.js               /agent (owner) and /ask (customers), Gemini calls, safety checks
  prompts.js             Gemini instructions + JSON answer formats
  quick.js               instant understanding of clear typed messages (no AI)
  words.js               Sinhala / Singlish / Tamil kade words
  .env                   model names (no secrets)
tests/                   90 automatic tests (npm test)
tools/test-gemini.js     speed check against the real Gemini (npm run speedtest)
docs/proof/              screenshots for the bonus points
docs/ai-kade-intro-30s.mp4  30-second animated intro
firestore.rules          security rules
firebase.json            hosting, functions, emulators
```

## Run it on your laptop

You need Node.js 22, the Firebase CLI (`npm install -g firebase-tools`) and a Gemini API key from Google AI Studio.

```
cd functions
npm install
cd ..
```
Create `functions/.secret.local` (it is git-ignored):
```
GEMINI_API_KEY=paste-your-key-here
```
Start the Firebase emulators:
```
npm start
```
Open **http://127.0.0.1:5000** (the app) and **http://127.0.0.1:4000** (database and logs).

## Deploy

```
firebase functions:secrets:set GEMINI_API_KEY
firebase deploy
```

## Tests

```
npm test
```
Runs 90 tests with a fake Firebase and a fake Gemini, so they need no internet or key: Sinhala, Singlish and Tamil phrases, naya entries, security, the AI path, retries, backup models and limits. A full browser test of the app (login, Stock, Naya pota, chat, voice, photo, shop page) also passed during development.

## AI tools used to build it

- **Google Gemini API**: the AI inside the app
- **Google AI Studio**: writing and testing the prompts, API keys
- **Google Antigravity**: the IDE used to build the project, including its built-in Gemini agent
- **Google AI Studio Build**: an early version of the app was prototyped in AI Studio's app builder
- **Claude (Anthropic)**: coding assistant for parts of the code, tests and documentation
- [ add any other tool a teammate used ]

## License

MIT. See [LICENSE](LICENSE).
