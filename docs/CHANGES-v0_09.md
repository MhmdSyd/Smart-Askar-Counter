# v0.09 — keep screen on / screen-off listening

**New setting** — Settings → الميكروفون → «إبقاء الشاشة مفتوحة أثناء الاستماع» (default ON)

| Setting | Screen | Microphone & counting |
|---|---|---|
| ON  | stays on while the mic is open | works |
| OFF | may turn off | **keeps working** (foreground service + wake lock + notification) |

Both modes: the mic turns itself off after **1 minute without a counted dhikr** (a counted dhikr restarts the minute).
Closing the mic (manually, automatically or with the notification's «إيقاف» button) releases the screen flag, service, wake lock and notification.

## Files
- `web/index.html`, `web/app.js` — the switch, the setting, the idle check (timer + audio chunks + coming back to the app)
- `web/awake.js` — NEW: bridge to the native plugin (browser: Screen Wake Lock API)
- `mobile/native/java/*` — NEW: `AzkarMicPlugin`, `AzkarMicService`, `MainActivity` (copied into the generated project)
- `mobile/native/res/*` — NEW: notification text + icon
- `mobile/scripts/setup-android.js` — copies the native files; adds FOREGROUND_SERVICE, FOREGROUND_SERVICE_MICROPHONE, WAKE_LOCK, POST_NOTIFICATIONS and the `<service>`
- `mobile/tests/keepawake_e2e.py`, `mobile/tests/check_android_project.js` — NEW tests
- `.github/workflows/android.yml` — new step that checks the generated Android project
