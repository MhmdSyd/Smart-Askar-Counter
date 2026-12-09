<div align="center">

<img src="docs/logo.png" alt="Smart Azkar Counter logo" width="150">

# Smart Azkar Counter
### عدّاد الأذكار الذكي

**Say your dhikr out loud — the app listens, recognises it, and counts for you. Fully offline on Android.**

On-device Arabic speech recognition · Add & remove your own azkar · Light / dark themes · Optional FastAPI server

[![CI](https://github.com/OWNER/REPO/actions/workflows/ci.yml/badge.svg)](https://github.com/OWNER/REPO/actions/workflows/ci.yml)
[![Android build](https://github.com/OWNER/REPO/actions/workflows/android.yml/badge.svg)](https://github.com/OWNER/REPO/actions/workflows/android.yml)
![Android](https://img.shields.io/badge/Android-offline%20APK-3DDC84?logo=android&logoColor=white)
![ONNX Runtime Web](https://img.shields.io/badge/ONNX%20Runtime-Web%20(WASM)-5C2D91)
![FastAPI](https://img.shields.io/badge/FastAPI-optional-009688?logo=fastapi&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-blue)

[Features](#-features) · [How it works](#-how-it-works) · [Android app](#-android-app-standalone--offline) · [Your own azkar](#-your-own-azkar) · [Web + server](#%EF%B8%8F-web-version-with-a-server-optional) · [Configuration](#%EF%B8%8F-configuration) · [Testing](#-testing) · [Troubleshooting](#-troubleshooting)

</div>

---

## ✨ Features

| | |
|---|---|
| 📴 **100 % offline on Android** | The speech model is bundled **inside the APK** and runs on the phone. No server, no IP address, no internet. |
| 🎙️ **Hands-free counting** | Press the mic once and keep reciting. Each recognised dhikr adds `+1` to its own counter. |
| ➕ **Your own azkar** | Add any dhikr, set its target, change targets, or remove the ones you don't use. Restore the defaults any time. |
| 🔁 **Repeats are counted** | Saying "سبحان الله" three times in one breath counts 3. |
| 🧠 **Built for imperfect speech-to-text** | Arabic normalisation, fuzzy matching, longest-phrase-wins, plus a closed-vocabulary *rescoring* fallback when the transcript matches nothing. |
| 📚 **Learns from corrections** | If a phrase isn't counted, tap the right dhikr once — the app remembers the model's mistake. |
| 📊 **Total + per-dhikr counters** | A live grand total and progress bars toward each target. |
| 🌗 **Light & dark themes** | Dark green / gold, or white / green. *Auto* follows the system. |
| 📱 **Mobile-first layout** | 1, 2 or 3 cards per row. |
| ⚙️ **Tunable in Settings** | Microphone sensitivity and recognition thresholds, no code changes. |
| 🤖 **Built by GitHub Actions** | Every push produces an installable APK; version tags publish a Release. |
| 🔒 **Private by design** | Audio never leaves your device (Android). Counts, azkar and settings live in local storage. |

---

## 🧭 How it works

```mermaid
flowchart LR
    A[🎙️ Microphone] --> B[AudioWorklet<br/>16 kHz PCM<br/>voice-activity detection]
    B --> C{Engine}
    C -- "Android app<br/>(offline)" --> D[On-device<br/>onnxruntime-web WASM<br/>Moonshine Arabic ONNX]
    C -- "Web + server<br/>(optional)" --> E[FastAPI server<br/>onnxruntime CPU]
    D --> F[Arabic text]
    E --> F
    F --> G{Fuzzy match<br/>your azkar + learned aliases}
    G -- match --> H["✅ ids heard (repeats included)"]
    G -- no match --> I[Rescoring:<br/>which of YOUR azkar<br/>is the most likely?]
    I --> H
    H --> J[UI adds +1 per match]
```

1. **Capture.** The page records the mic, resamples to 16 kHz and detects when you start and stop speaking. A short pause (300 ms) ends a segment, so each repetition is usually recognised on its own.
2. **Transcribe.** The [Moonshine Arabic ONNX model](https://huggingface.co/Sharjeelbaig/moonshine-streaming-tiny-ar-tadabbur-onnx) (int8) turns the segment into Arabic text. Audio is trimmed, peak-normalised and capped at 7 s.
3. **Match.** Text is normalised (diacritics, alef/ya/ta-marbuta variants) and fuzzy-matched against **your** azkar list plus learned aliases. At each position the best, longest phrase wins, so "سبحان الله وبحمده" is not also counted as "سبحان الله".
4. **Rescore (fallback).** If nothing matched, the decoder scores how likely each of your azkar is for the audio. One is accepted only if it is confident enough (`RESCORE_MIN`) *and* clearly better than the runner-up (`RESCORE_MARGIN`).
5. **Count.** The UI increments the matching counters, flashes the card and vibrates when a target is reached.

The matching and recognition code exists **twice with identical behaviour** — Python for the optional server (`server/`) and JavaScript for the offline app (`web/`). Automated tests prove they give the same results (see [Testing](#-testing)).

---

## 📱 Android app (standalone / offline)

The app is the web UI packaged with [Capacitor](https://capacitorjs.com/). The Moonshine model and the ONNX Runtime WebAssembly engine are **bundled into the APK**, so recognition runs on the phone with the network switched off.

### Install it

1. Open the repository's **Actions → Build Android APK** run (or **Releases** for tagged versions).
2. Download **azkar-counter-apk**, unzip it and copy `azkar-counter.apk` to your phone.
3. Install it (allow *Install unknown apps* when asked), open it, and **allow the microphone**.

On launch the app loads the model (a few seconds, status *"جارٍ تحميل النموذج…"*); when the mic button becomes active you're ready. Nothing else to configure.

**Publishing a release:**

```bash
git tag v1.0.0
git push origin v1.0.0     # the workflow attaches the APK to a GitHub Release
```

> The CI build is **debug-signed** — ideal for personal use and testing. For Google Play, add a release keystore and build a signed bundle (`./gradlew bundleRelease`).

### Keeping your counts (updates, reinstall, new phone)

- **Updating the app keeps your data.** Every build is signed with the same key (`mobile/signing/azkar.keystore`), so a new APK installs *over* the old one without uninstalling. (Before v0.08 each CI build used a fresh random key, Android refused the update, and uninstalling wiped the counts.) **The first time you move from an older APK to this one you must uninstall once** — the old and new keys differ.
- **Automatic backup file.** After every change the app writes `Documents/AzkarCounter/azkar-backup.json` on the phone. On the first launch after a reinstall it offers to restore it. Android 11+ may stop a reinstalled app from reading a file its previous install created — if no question appears, use the exported file below.
- **Export / import.** *Settings → النسخ الاحتياطي* → *تصدير* opens the share sheet (save to Files, Drive, WhatsApp, e-mail…); on the other phone use *استيراد من ملف*. The file is plain JSON with your azkar, counts, learned corrections and settings.

> The signing key and its password are in the repository on purpose, so every build is signed identically. That is fine for a personal app; for Google Play use your own private key.

### Good to know

- **Size & speed.** The APK = model files + ~12 MB runtime. Recognition runs on the phone's CPU (single-threaded WebAssembly), so each phrase takes longer than on a PC server; how much longer depends on the phone. A short pause between repetitions keeps the queue short.
- **Screen on / screen off while listening.** *Settings → الميكروفون → إبقاء الشاشة مفتوحة أثناء الاستماع* (default **ON**).
  - **ON** — the screen never turns off while the microphone is open (it goes back to normal as soon as the microphone closes).
  - **OFF** — the screen may turn off, but the microphone keeps capturing and counting: while it is open the app runs a *foreground service* (type microphone) with a wake lock and shows a small **"microphone is on"** notification with a **إيقاف** button.
  - In both modes the microphone **turns itself off after 1 minute without a counted dhikr** (every counted dhikr restarts the minute), which also releases the service, the wake lock and the notification.
  - Android 13+ asks once for the notification permission; if you refuse, everything still works, only the notification is hidden. Some phones (Xiaomi, Huawei, Samsung…) have aggressive battery savers — if counting stops with the screen off, set the app's battery usage to *Unrestricted*.
  - In a normal browser the switch uses the *Screen Wake Lock* API (screen stays on; there is no screen-off listening in a browser).
- **App icon & splash.** Generated from `mobile/resources/logo-source.jpg` (see [Branding](#-branding)).

### Build it yourself

Requires Node 20+, Python 3.10+ (only to download the model), JDK 17 and the Android SDK (Android Studio installs it).

```bash
pip install huggingface_hub
python server/download_model.py          # model -> server/models/moonshine-ar

cd mobile
npm install
npm run android:setup     # builds www (UI + model + engine), creates mobile/android,
                          # adds permissions, icons, splash, then syncs everything
npm run android:open      # open in Android Studio   — or —
npm run android:build     # mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

Changed something in `web/`? Run `npm run android:setup` again to re-sync it into the app.

---

## 🕌 Your own azkar

**Settings → Data → إدارة الأذكار** opens the manager:

- **Add:** type the dhikr in Arabic, set its target, tap *إضافة*. Duplicates are detected even when spelled differently (e.g. with/without diacritics).
- **Change a target:** edit the number next to a dhikr.
- **Remove:** tap *حذف* — the dhikr, its count and its learned corrections are deleted.
- **Restore defaults:** brings back the 9 built-in azkar (your added ones are removed).

Tips for accurate recognition:

- **Longer is better.** Phrases of two or more words are recognised much more reliably than a single word.
- **Avoid prefixes of each other when you can.** The matcher handles "سبحان الله" vs "سبحان الله وبحمده" correctly, but very short phrases that appear inside longer ones are the most likely to be confused.
- Everything is stored on your device, so each user has their own list.

### Learning from mistakes

If your recitation wasn't counted, a red **"لم يُحتسب — اضغط للتصحيح"** button appears under the heard text. Tap it, choose the dhikr you really said, and the app adds `+1` and remembers what the model *heard* as another spelling of that dhikr. Review or delete these under **Settings → Data → التصحيحات المتعلَّمة**. Correct only utterances that contain **one** dhikr.

---

## 🖥️ Web version with a server (optional)

Prefer a PC/Raspberry Pi doing the recognition, or want to use the app from a desktop browser? The FastAPI server runs the same model with ONNX Runtime and serves the same UI.

```bash
git clone https://github.com/OWNER/REPO.git
cd REPO/server
python -m venv .venv && source .venv/bin/activate      # Windows: .venv\Scripts\Activate.ps1
pip install -r requirements.txt
python download_model.py
uvicorn main:app --host 0.0.0.0 --port 8000
```

Open **http://localhost:8000** and press the mic. (Browsers only allow the microphone on `localhost` or HTTPS.) In this mode **Settings → الخادم** is visible; leave the address empty when the page is served by the server itself.

The server is **stateless**: the app sends its azkar list and learned corrections with each request, so adding/removing azkar works here too.

---

## ⚙️ Configuration

### Recognition thresholds (Settings → التعرّف الذكي)

| Setting | Default | Meaning |
|---|---|---|
| `RESCORE_MIN` | `-2.0` | Minimum average log-probability per token for the best candidate. Closer to `0` ⇒ stricter. |
| `RESCORE_MARGIN` | `0.7` | The best candidate must beat the runner-up by this much. Larger ⇒ fewer false counts, fewer rescues. |
| Auto-correction switch | on | Turns the rescoring fallback on/off. |

- *Wrong words get counted* → stricter (`RESCORE_MIN` closer to 0 and/or larger `RESCORE_MARGIN`).
- *Real dhikr still missed* → looser, or compare with the switch off.
- **Microphone sensitivity** (1–10): raise it if quiet speech is missed, lower it if background noise triggers recording.

### Server environment variables

Defaults used when a request doesn't specify a value (the app always does).

| Variable | Default | Description |
|---|---|---|
| `RESCORE` | `1` | `0` disables rescoring. |
| `RESCORE_MIN` / `RESCORE_MARGIN` | `-2` / `0.7` | Default thresholds. |
| `RESCORE_MAX_SEC` | `3.5` | Rescoring only runs on segments up to this length. |
| `DEBUG_AUDIO` | `1` | Save every segment to `server/debug/` (`.wav` + `log.jsonl`). `0` turns it off. |

```bash
RESCORE=0 uvicorn main:app --host 0.0.0.0          # macOS / Linux
$env:RESCORE = "0"; uvicorn main:app --host 0.0.0.0   # Windows PowerShell
```

### Default azkar

The built-in list is [`web/azkar.json`](web/azkar.json) (`id`, `text`, `target`) — the single source for both apps. Users add/remove azkar in the app; edit this file only to change what a *fresh install* starts with.

### Capture tuning

Constants at the top of [`web/app.js`](web/app.js): `SILENCE_MS` (pause that ends a segment), `MIN_SPEECH_MS`, `MAX_UTTERANCE`.

---

## 🎨 Branding

The launcher icon (legacy, round and adaptive), the splash screens, the favicon and `docs/logo.png` are all generated from one image:

```bash
pip install pillow numpy scipy
python mobile/scripts/make_icons.py     # reads mobile/resources/logo-source.jpg
```

Replace `logo-source.jpg` with your own artwork (square, centred on a plain light background) and re-run the script; commit the generated files. `npm run android:setup` installs them into the Android project.

---

## 🗂️ Project structure

```text
.
├── web/                          the app UI — shared by Android and the browser (no build step)
│   ├── index.html · style.css · app.js
│   ├── backup.js                 automatic backup file, export / import of azkar + counts
│   ├── awake.js                  keep-screen-on setting + bridge to the native microphone service
│   ├── matcher.js                Arabic normalisation + fuzzy matching  (JS twin of server/azkar.py)
│   ├── engine.js                 LocalEngine (on-device ONNX) and RemoteEngine (server)
│   ├── worklet.js                AudioWorklet that captures mic samples
│   ├── azkar.json                default azkar
│   └── config.js                 engine switch ('server' here, 'local' in the Android build)
├── mobile/                       standalone Android app (Capacitor)
│   ├── scripts/
│   │   ├── prepare-web.js        assembles www/: UI + onnxruntime-web + tokenizer + fonts + model
│   │   ├── setup-android.js      creates the Android project, permissions, icons, splash, sync
│   │   └── make_icons.py         generates icons/splash from the logo
│   ├── native/                   Android code copied in by setup-android.js (the android/ folder is regenerated every build)
│   │   ├── java/                 MainActivity (registers the plugin) · AzkarMicPlugin · AzkarMicService (foreground service + wake lock)
│   │   └── res/                  notification text + icon
│   ├── signing/azkar.keystore    fixed signing key (updates install over the old app)
│   ├── resources/                logo source + generated Android icons & splash
│   └── tests/                    parity tests + offline end-to-end browser test
├── server/                       optional FastAPI backend
│   ├── main.py · asr.py · audio.py · azkar.py · download_model.py
│   └── tests/
├── docs/logo.png
└── .github/workflows/            ci.yml · android.yml
```

Generated and git-ignored: `server/models/`, `server/debug/`, `mobile/www/`, `mobile/android/`, `mobile/node_modules/`, `mobile/tests/fixtures/`.

---

## 🧪 Testing

```bash
# Python: matcher + payload
python -m unittest discover -s server/tests -v

# JavaScript vs Python + on-device engine (from mobile/)
cd mobile && npm install
npm test
```

`npm test` builds fixtures with Python (a tiny trained tokenizer, tiny synthetic ONNX encoder/decoder with the same input/output contract as Moonshine, and Python's expected results), then checks that:

- the JS **fuzzy matcher** returns exactly what Python returns on 600+ cases (default, custom and learned-alias lists) and the `difflib` ratio port matches to 1e-12;
- the JS **audio preparation** matches Python's;
- the JS **tokenizer** library reproduces Python's token ids and decoded text (Metaspace and ByteLevel);
- the **on-device engine** (greedy decoding, rescoring, thresholds, removed/custom azkar, silence, >7 s audio) works through real `onnxruntime-web`.

**Offline end-to-end** (headless Chromium): builds the offline app, serves it with deliberately wrong MIME types for `.mjs`/`.wasm` (as some WebViews do), loads the model, runs the microphone → counter loop with a synthetic voice, and adds/removes azkar in the UI.

```bash
pip install playwright && playwright install chromium
python mobile/tests/browser_e2e.py
```

**Keep screen on / screen-off listening** (headless Chromium, fake microphone and a fake native plugin): the setting is saved, the native calls are made at the right moments, the microphone turns itself off after 1 minute without a dhikr, a counted dhikr restarts the minute, a native failure never breaks the microphone.

```bash
python mobile/tests/keepawake_e2e.py
cd mobile && npm run android:setup && npm run android:check   # the generated Android project: permissions, service, plugin
```

CI runs all of this on every push. The tests use synthetic models so they run anywhere; **real-model accuracy and speed depend on your phone and voice**, so try the APK and tune the thresholds.

---

## 🩺 Troubleshooting

| Problem | Fix |
|---|---|
| **Mic button is greyed out / "جارٍ تحميل النموذج…"** | The model is still loading (a few seconds). If it says *تعذّر تحميل نموذج التعرّف*, the build is missing the model files — see below. |
| **Build fails: "Model files missing"** | Run `python server/download_model.py` first (CI does this automatically). |
| **"تعذّر الوصول للميكروفون"** | Allow the microphone permission (Android: Settings → Apps → عدّاد الأذكار → Permissions). In a browser use `http://localhost` or HTTPS. |
| **Counts too low (5 said, 4 counted)** | Pause briefly between repetitions, raise **Sensitivity** if quiet ones are cut. |
| **Wrong dhikr counted** | Make rescoring stricter and delete wrong entries in *Learned corrections*. |
| **Background noise triggers recording** | Lower **Sensitivity**. |
| **Recognition feels slow on the phone** | Recognition is CPU-bound (single-threaded WASM). Pause between repetitions so segments don't pile up; close other heavy apps. |
| **Web + server: can't connect from a phone browser** | Browsers block the mic on non-HTTPS LAN addresses — use the Android app instead. |

---

## 🔐 Privacy & security

- **Android app:** everything runs on the device; no audio or data is sent anywhere, and the app works in airplane mode.
- **Server mode:** audio goes only to the server **you** run. It has **no authentication** and allows cross-origin requests; use it on a trusted network or behind HTTPS and authentication. `server/debug/` stores recordings — disable with `DEBUG_AUDIO=0`.

---

## 🛣️ Roadmap

- [ ] Daily history, streaks and goals
- [ ] Export / import your azkar and counts
- [ ] Faster on-device inference (native ONNX Runtime plugin / multi-threading)
- [ ] Background counting with a foreground service
- [ ] Release-signed builds and Play Store listing

Ideas and pull requests are welcome.

## 🤝 Contributing

1. Fork, then `git checkout -b feature/my-change`
2. Run the [tests](#-testing)
3. Open a pull request — CI runs the tests and builds the APK.

## 🙏 Credits

- Speech model: [`Sharjeelbaig/moonshine-streaming-tiny-ar-tadabbur-onnx`](https://huggingface.co/Sharjeelbaig/moonshine-streaming-tiny-ar-tadabbur-onnx), based on [Moonshine](https://github.com/moonshine-ai/moonshine) by Useful Sensors. **The model weights are downloaded separately and are covered by their own license — review it before redistributing the APK.**
- [ONNX Runtime Web](https://onnxruntime.ai/), [Hugging Face Tokenizers (JS)](https://github.com/huggingface/tokenizers), [Capacitor](https://capacitorjs.com/), [FastAPI](https://fastapi.tiangolo.com/), [Cairo font](https://fonts.google.com/specimen/Cairo)

## 📄 License

The code in this repository is released under the [MIT License](LICENSE).
