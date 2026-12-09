<div align="center">

# 🕌 Smart Azkar Counter
### عدّاد الأذكار الذكي

**Say your dhikr out loud — the app listens, recognises it, and counts for you.**

Offline-capable Arabic speech recognition · FastAPI backend · Responsive web UI · Android app

[![CI](https://github.com/OWNER/REPO/actions/workflows/ci.yml/badge.svg)](https://github.com/OWNER/REPO/actions/workflows/ci.yml)
[![Android build](https://github.com/OWNER/REPO/actions/workflows/android.yml/badge.svg)](https://github.com/OWNER/REPO/actions/workflows/android.yml)
![Python](https://img.shields.io/badge/python-3.10%2B-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![ONNX Runtime](https://img.shields.io/badge/ONNX%20Runtime-CPU-5C2D91)
![Android](https://img.shields.io/badge/Android-Capacitor-3DDC84?logo=android&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-blue)

[Features](#-features) · [How it works](#-how-it-works) · [Quick start](#-quick-start) · [Android app](#-android-app) · [Configuration](#%EF%B8%8F-configuration) · [API](#-api) · [Troubleshooting](#-troubleshooting)

</div>

---

## ✨ Features

| | |
|---|---|
| 🎙️ **Hands-free counting** | Press the mic once and keep reciting. Each recognised dhikr adds `+1` to its own counter. |
| 🔁 **Repeats are counted** | Saying "سبحان الله" three times in one breath counts 3. |
| 🧠 **Built for imperfect speech-to-text** | Arabic normalisation, fuzzy matching, longest-phrase-wins, plus a closed-vocabulary *rescoring* fallback when the transcript matches nothing. |
| 📚 **Learns from corrections** | If a phrase isn't counted, tap the right dhikr once — the app remembers the model's mistake for next time. |
| 📊 **Total + per-dhikr counters** | A live grand total, plus progress bars toward each dhikr's target (e.g. 33 / 33 / 34). |
| 🌗 **Light & dark themes** | Dark green / gold, or white / green. Follows the system theme in *Auto*. |
| 📱 **Mobile-first layout** | 1, 2 or 3 dhikr cards per row — choose what fits your screen. |
| ⚙️ **Tunable in Settings** | Microphone sensitivity and the recognition thresholds, without touching code. |
| 🤖 **Android app** | The same UI packaged as an APK with Capacitor, built automatically by GitHub Actions. |
| 🔒 **Your data stays yours** | Audio is processed on *your* server. Counts and settings live in your device's storage. |

---

## 🧭 How it works

```mermaid
flowchart LR
    A[🎙️ Microphone] --> B[Browser / Android WebView<br/>voice-activity detection<br/>16 kHz PCM]
    B -- "POST /api/transcribe" --> C[FastAPI server]
    C --> D[Moonshine Arabic<br/>ONNX encoder + decoder]
    D --> E[Arabic text]
    E --> F{Fuzzy match<br/>+ learned aliases}
    F -- match --> G["✅ ids of azkar heard<br/>(repeats included)"]
    F -- no match --> H[Rescoring:<br/>which known dhikr is<br/>the most likely?]
    H --> G
    G --> I[UI adds +1 per match]
```

1. **Capture.** The page records the mic, resamples to 16 kHz and detects when you start and stop speaking. A short pause (300 ms) ends a segment, so each repetition is usually sent to the model on its own.
2. **Transcribe.** The server runs the [Moonshine Arabic ONNX model](https://huggingface.co/Sharjeelbaig/moonshine-streaming-tiny-ar-tadabbur-onnx) (int8 quantised, CPU) on the segment. Audio is trimmed, peak-normalised and capped at 7 s.
3. **Match.** The text is normalised (diacritics, alef/ya/ta-marbuta variants removed) and fuzzy-matched against the azkar list *and* any learned aliases. At each position the best, longest phrase wins, so "سبحان الله وبحمده" is not also counted as "سبحان الله".
4. **Rescore (fallback).** If nothing matched, the decoder scores how likely each known dhikr is for the audio. A dhikr is accepted only if it is confident enough (`RESCORE_MIN`) *and* clearly better than the runner-up (`RESCORE_MARGIN`).
5. **Count.** The UI increments the matching counters, flashes the card and vibrates when a target is reached.

> **Why a server?** The speech model needs more compute than a browser tab should spend. Running it on a PC/Raspberry Pi/VPS keeps the apps tiny and lets web and Android share one backend.

---

## 🚀 Quick start

### Requirements

- **Python 3.10+**
- A microphone (on the device running the UI)
- ~150 MB of disk for the model
- Internet access for the first-time model download and for the Cairo web font (the UI falls back to system fonts offline)

### 1. Clone and install

```bash
git clone https://github.com/OWNER/REPO.git
cd REPO/server

python -m venv .venv
# Windows (PowerShell):  .venv\Scripts\Activate.ps1
# macOS / Linux:         source .venv/bin/activate

pip install -r requirements.txt
```

### 2. Download the speech model (once)

```bash
python download_model.py        # saves to server/models/moonshine-ar
```

### 3. Run the server

```bash
uvicorn main:app --host 0.0.0.0 --port 8000
```

Open **http://localhost:8000**, press the mic, and start your dhikr.

> The browser only allows microphone access on `localhost` or HTTPS. To use the app from a phone's *browser* over Wi-Fi you would need HTTPS — the [Android app](#-android-app) avoids that limitation.

---

## 🤖 Android app

The Android app is the **same web UI** wrapped with [Capacitor](https://capacitorjs.com/). It does **not** contain the speech model: it connects to your server.

### Get the APK from GitHub Actions

Every push that touches `web/` or `mobile/` builds an APK:

1. Open the repository's **Actions → Build Android APK** run.
2. Download the **azkar-counter-apk** artifact and unzip it.
3. Copy `azkar-counter.apk` to your phone and install it (allow *Install unknown apps* when asked).

**Publishing a release:** push a version tag and the workflow attaches the APK to a GitHub Release automatically.

```bash
git tag v1.0.0
git push origin v1.0.0
```

> The CI build is a **debug-signed** APK — perfect for personal use and testing. For Google Play you would add a release keystore and build with `./gradlew bundleRelease`.

### Connect the app to your server

1. Run the server with `--host 0.0.0.0` (see above) on a PC or server on the **same Wi-Fi** as your phone.
2. Find that machine's IP address: `ipconfig` (Windows) or `ip a` / `ifconfig` (Linux/macOS), e.g. `192.168.1.10`.
3. Allow port `8000` through its firewall (Windows prompts on first run; on Ubuntu: `sudo ufw allow 8000`).
4. In the app: **Settings → Server → address** → `http://192.168.1.10:8000`, then tap **Test connection** (it should say *متصل ✓*).
5. Go back, press the mic, and grant the microphone permission.

### Build it locally (optional)

Requires Node 20+, JDK 17 and the Android SDK (Android Studio installs everything).

```bash
cd mobile
npm install
npm run android:setup     # creates mobile/android, adds permissions, syncs ../web
npm run android:open      # opens Android Studio  — or —
npm run android:build     # builds mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

After changing anything in `web/`, run `npm run android:setup` again to sync it into the app.

---

## 🖥️ Using the app

**Main screen** — total count, mic button with live level meter, the last text heard, and one card per dhikr. Tap a card to add `+1` by hand.

**Settings**

| Section | What it does |
|---|---|
| **Appearance** | Light, dark, or follow the system. |
| **Microphone → Sensitivity** | Raise it if quiet speech is missed; lower it if background noise triggers recording. |
| **Smart recognition** | Turn automatic correction on/off and tune `RESCORE_MIN` / `RESCORE_MARGIN` (see [Configuration](#%EF%B8%8F-configuration)). |
| **Azkar display** | 1, 2 or 3 cards per row. |
| **Server** | Backend address (leave empty when the page is served by the backend itself) and a connection test. |
| **Data** | Browse/delete learned corrections, reset one dhikr, or reset everything. |

### Teaching the app

If your recitation wasn't counted, a red **"لم يُحتسب — اضغط للتصحيح"** button appears under the heard text. Tap it, choose the dhikr you really said, and the app:

1. adds `+1` to that dhikr, and
2. saves what the model *heard* in `server/aliases.json` as a new spelling of that dhikr.

Models usually repeat the same mistakes for the same voice, so each correction fixes that mistake permanently. Correct only utterances that contain **one** dhikr, and delete a wrong correction under **Settings → Data → Learned corrections**.

> `aliases.json` is shared by everyone using the same server. For a public deployment you would want per-user aliases (see [Roadmap](#-roadmap)).

---

## ⚙️ Configuration

### Recognition thresholds

| Setting | Default | Meaning |
|---|---|---|
| `RESCORE_MIN` | `-2.0` | Minimum average log-probability per token for the best candidate. Closer to `0` ⇒ stricter. |
| `RESCORE_MARGIN` | `0.7` | The best candidate must beat the second best by this much. Larger ⇒ fewer false counts, fewer rescues. |

The app sends its Settings values with every request, so you can tune them live. Watch the server log (`top_scores`) to see real numbers for your voice.

- *Wrong words get counted* → make it stricter: `RESCORE_MIN` closer to 0 and/or a larger `RESCORE_MARGIN`.
- *Real dhikr still missed* → loosen it, or turn **Smart recognition** off to compare.

### Server environment variables

These are the **defaults** used when a request doesn't specify a value.

| Variable | Default | Description |
|---|---|---|
| `RESCORE` | `1` | `0` disables the rescoring fallback. |
| `RESCORE_MIN` | `-1.5` | Default for the threshold above. |
| `RESCORE_MARGIN` | `0.7` | Default for the margin above. |
| `RESCORE_MAX_SEC` | `3.5` | Rescoring only runs on segments up to this length. |
| `DEBUG_AUDIO` | `1` | Save every segment to `server/debug/` (`.wav` + `log.jsonl`). `0` turns it off. |

```bash
# macOS / Linux
RESCORE=0 uvicorn main:app --host 0.0.0.0
# Windows PowerShell
$env:RESCORE = "0"; uvicorn main:app --host 0.0.0.0
# Windows cmd
set RESCORE=0 && uvicorn main:app --host 0.0.0.0
```

### Adding or editing azkar

Edit the `AZKAR` list in [`server/azkar.py`](server/azkar.py):

```python
{"id": "subhanallah", "text": "سبحان الله", "target": 33},
```

`id` must be unique and stable (counts and aliases are keyed by it). Restart the server and refresh the app.

### Capture tuning

Constants at the top of [`web/app.js`](web/app.js): `SILENCE_MS` (pause that ends a segment), `MIN_SPEECH_MS`, `MAX_UTTERANCE`. Chanting with no pause at all makes the model see several repeats in one segment, which small models sometimes merge — a short pause between repetitions gives the best counts.

---

## 🔌 API

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/azkar` | List of azkar: `[{id, text, target}]`. |
| `POST` | `/api/transcribe?rescore=1&rmin=-2&rmar=0.7` | Body: raw **16 kHz mono int16 PCM** (`application/octet-stream`). Returns `{text, matches: [id…], rescued}`. |
| `GET` | `/api/aliases` | Learned corrections: `{id: [text…]}`. |
| `POST` | `/api/alias` | `{id, text}` — teach the app that `text` means dhikr `id`. |
| `POST` | `/api/alias/delete` | `{id, text}` — forget a learned correction. |
| `GET` | `/` | The web UI. |

Interactive docs are available at `/docs` (Swagger UI).

---

## 🗂️ Project structure

```text
.
├── server/                    FastAPI backend
│   ├── main.py                routes, rescoring logic, debug capture
│   ├── asr.py                 Moonshine ONNX wrapper (encode / decode / score)
│   ├── azkar.py               azkar list, Arabic normalisation, fuzzy matcher, aliases
│   ├── download_model.py      fetches the model from Hugging Face
│   ├── requirements.txt
│   └── tests/                 unit tests for the matcher
├── web/                       UI shared by browser and Android (no build step)
│   ├── index.html · style.css · app.js
│   └── worklet.js             AudioWorklet that captures mic samples
├── mobile/                    Capacitor wrapper
│   ├── capacitor.config.json
│   ├── package.json
│   └── scripts/setup-android.js
├── .github/workflows/
│   ├── ci.yml                 tests + syntax checks
│   └── android.yml            builds the APK, publishes releases on tags
└── docs/                      screenshots, notes
```

`server/models/`, `server/debug/`, `server/aliases.json` and `mobile/android/` are generated at runtime and are git-ignored.

---

## 🧪 Development

```bash
python -m unittest discover -s server/tests -v    # matcher tests (no model needed)
node --check web/app.js                           # JS syntax
uvicorn main:app --reload                         # run from server/
```

Because `web/` has no build step, editing `web/*` and refreshing the page is enough while developing in the browser.

---

## 🩺 Troubleshooting

| Problem | Fix |
|---|---|
| **Mic button does nothing / permission error** | Use `http://localhost:8000` (not a LAN IP) in a desktop browser, and allow microphone access. |
| **Android: "تعذّر الاتصال بالخادم"** | Check the server address in Settings, that the phone and server share a network, that the server was started with `--host 0.0.0.0`, and that the firewall allows the port. |
| **Counts too low (5 said, 4 counted)** | Pause briefly between repetitions, raise **Sensitivity** if the quiet ones are cut, and review `server/debug/log.jsonl` to see what was heard. |
| **Wrong dhikr counted** | Make rescoring stricter (see [Configuration](#%EF%B8%8F-configuration)) and delete wrong entries in *Learned corrections*. |
| **Background noise triggers recording** | Lower **Sensitivity**. |
| **First request is slow** | The model loads at server start-up; the first utterance warms up the runtime. |
| **`server/debug/` keeps growing** | It stops saving after 800 files. Delete the folder anytime, or run with `DEBUG_AUDIO=0`. |

---

## 🔐 Privacy & security

- Audio is sent only to the server **you** run. Nothing goes to third parties (other than fetching the model and the web font once).
- The server has **no authentication** and allows cross-origin requests so the Android app can reach it. Run it on a trusted network, or put it behind a reverse proxy with HTTPS and authentication before exposing it to the internet.
- `server/debug/` stores recordings of what you say. Disable it with `DEBUG_AUDIO=0` if you don't want that.

---

## 🛣️ Roadmap

- [ ] Per-user learned corrections (and shared ones after several confirmations)
- [ ] Daily history, streaks and goals
- [ ] Custom azkar and targets from Settings
- [ ] Fully on-device recognition on Android (no server)
- [ ] Release-signed builds and Play Store listing

Ideas and pull requests are welcome.

---

## 🤝 Contributing

1. Fork the repo and create a branch: `git checkout -b feature/my-change`
2. Make your change and run the [development checks](#-development)
3. Open a pull request — CI runs the tests and builds the APK automatically

---

## 🙏 Credits

- Speech model: [`Sharjeelbaig/moonshine-streaming-tiny-ar-tadabbur-onnx`](https://huggingface.co/Sharjeelbaig/moonshine-streaming-tiny-ar-tadabbur-onnx), based on [Moonshine](https://github.com/moonshine-ai/moonshine) by Useful Sensors. **The model weights are downloaded separately and are covered by their own license — please review it before redistributing.**
- [FastAPI](https://fastapi.tiangolo.com/), [ONNX Runtime](https://onnxruntime.ai/), [Hugging Face Tokenizers](https://github.com/huggingface/tokenizers), [Capacitor](https://capacitorjs.com/)

## 📄 License

The code in this repository is released under the [MIT License](LICENSE).
