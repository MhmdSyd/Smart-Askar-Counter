"""End-to-end test of the OFFLINE build in a real (headless) Chromium.

Builds the app against the tiny synthetic models from make_fixtures.py, serves it the way the
Android WebView does (even with wrong MIME types for .mjs/.wasm), and checks:
  model loading with onnxruntime-web + the tokenizer bundle, the whole microphone → count loop
  (fake audio device), and adding / removing azkar in the UI.

    pip install playwright && playwright install chromium
    python mobile/tests/make_fixtures.py && python mobile/tests/browser_e2e.py
"""
import os
import sys
import threading
import subprocess
import http.server
import functools
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
MOBILE = os.path.abspath(os.path.join(HERE, ".."))
WWW = os.path.join(MOBILE, "www-test")

env = dict(os.environ, AZKAR_WWW_DIR=WWW, AZKAR_MODEL_DIR=os.path.join(HERE, "fixtures", "engine"))
subprocess.run(["node", "scripts/prepare-web.js"], cwd=MOBILE, env=env, check=True)


class Handler(http.server.SimpleHTTPRequestHandler):
    def guess_type(self, path):                      # emulate a server with unhelpful MIME types
        if path.endswith((".mjs", ".wasm")):
            return "application/octet-stream"
        return super().guess_type(path)

    def log_message(self, *a):
        pass


srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=WWW))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f"http://localhost:{srv.server_address[1]}/"

errors, warns = [], []
fails = 0


def check(cond, msg):
    global fails
    print(("PASS " if cond else "FAIL ") + msg)
    fails += 0 if cond else 1


with sync_playwright() as p:
    b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    ctx = b.new_context(viewport={"width": 390, "height": 900})
    page = ctx.new_page()
    # headless Chromium has no audio input device: give the app a synthetic "voice" (0.8 s bursts, 1.2 s pauses)
    page.add_init_script("""
      navigator.mediaDevices.getUserMedia = async () => {
        const ac = new AudioContext(), osc = ac.createOscillator(), g = ac.createGain(), dest = ac.createMediaStreamDestination();
        osc.frequency.value = 300; g.gain.value = 0; osc.connect(g); g.connect(dest); osc.start();
        const pulse = () => { const t = ac.currentTime; g.gain.setValueAtTime(0.6, t); g.gain.setValueAtTime(0, t + 0.8); };
        pulse(); setInterval(pulse, 2000);
        return dest.stream;
      };""")
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: (errors if m.type == "error" else warns).append(m.text) if m.type in ("error", "warning") else None)
    page.goto(URL)

    page.wait_for_function("document.querySelector('#status').textContent === 'متوقف'", timeout=60000)
    check(True, "model loaded offline (status: متوقف)")
    check(page.locator("#micBtn").is_enabled(), "mic button enabled once the engine is ready")
    check(page.locator(".card").count() == 9, "9 default azkar rendered")
    check(page.evaluate("typeof ort") == "object" and page.evaluate("typeof AzkarTokenizer") == "object", "ort + tokenizer bundles present")
    check("Cairo" in page.evaluate("getComputedStyle(document.body).fontFamily"), "Cairo font configured (bundled, no network)")

    # direct recognition through the real engine in the browser
    r = page.evaluate("""async () => {
        const pcm = Int16Array.from({length: 16000}, (_, i) => Math.sin(i / 7) * 0.3 * 32767);
        return await engine.recognize(pcm, {azkar, aliases, rescore: true, rmin: -2, rmar: 0.7});
    }""")
    check(r["text"] == "سبحان الله" and r["matches"] == ["subhanallah"], f"engine.recognize in browser -> {r}")

    # microphone -> AudioWorklet -> VAD -> engine -> counter
    page.click("#micBtn")
    page.wait_for_function("parseInt(document.querySelector('#total').textContent.replace(/,/g,'')) > 0", timeout=30000)
    total = page.inner_text("#total")
    check(True, f"mic loop counted by itself (total = {total})")
    page.click("#micBtn")

    # add / remove azkar
    page.click("#openSettings")
    page.click("#rowAzkar")
    page.fill("#newText", "ربنا آتنا في الدنيا حسنة")
    page.fill("#newTarget", "5")
    page.click("#newAdd")
    check(page.locator(".mrow").count() == 10, "custom zikr added to the manager list (10 rows)")
    page.click("#newAdd")  # duplicate / empty
    page.fill("#newText", "ربنا اتنا في الدنيا حسنه")
    page.click("#newAdd")
    check("موجود" in page.inner_text("#newErr"), "duplicate (different spelling) rejected")
    page.once("dialog", lambda d: d.accept())
    page.locator(".mrow .del").first.click()
    check(page.locator(".mrow").count() == 9, "default zikr removed (9 rows)")
    page.click("#sheetClose")
    page.click("#backBtn")
    check(page.locator(".card").count() == 9 and "ربنا آتنا" in page.inner_text("#cards"), "main page shows the custom zikr")
    page.reload()
    page.wait_for_function("document.querySelector('#status').textContent === 'متوقف'", timeout=60000)
    check("ربنا آتنا" in page.inner_text("#cards"), "custom list persisted after reload")
    page.screenshot(path="/tmp/e2e-main.png")
    b.close()

bad = [e for e in errors if "favicon" not in e]
check(not bad, "no console/page errors" + (f": {bad[:3]}" if bad else ""))
print("warnings:", [w[:120] for w in warns][:5])
srv.shutdown()
sys.exit(1 if fails else 0)
