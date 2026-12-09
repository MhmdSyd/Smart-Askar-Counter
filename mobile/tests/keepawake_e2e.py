"""Browser test of the "keep screen on while the mic is open" feature and the 1-minute idle stop.

Serves ../web directly (no model needed). The native Capacitor plugin, the microphone and the
speech engine are faked, so the real UI / app.js code paths run:   python mobile/tests/keepawake_e2e.py
"""
import functools, http.server, json, os, tempfile, threading, wave
from playwright.sync_api import sync_playwright

WEB = os.path.join(os.path.dirname(__file__), '..', '..', 'web')
checks = []
def check(name, ok, extra=''):
    checks.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{extra}]' if extra and not ok else ''))


FAKE_NATIVE = """
window.__mic = [];
window.__micFail = false;
window.Capacitor = {
  isNativePlatform: () => true,
  registerPlugin: (name) => name === 'AzkarMic' ? new Proxy({}, { get: (_, m) => async (o, cb) => {
      if (m === 'addListener') window.__listener = cb;
      window.__mic.push([m, o || null]); if (window.__micFail) throw new Error('native failed'); return {}; } })
    : { readFile: async () => { throw new Error('File does not exist'); }, writeFile: async () => ({ uri: 'x' }), getUri: async () => ({ uri: 'x' }) },
};
"""

FAKE_WAKELOCK = """
window.__wl = { requested: 0, released: 0 };
Object.defineProperty(navigator, 'wakeLock', { value: { request: async () => {
  window.__wl.requested++;
  return { release: async () => { window.__wl.released++; }, addEventListener() {} };
} } });
"""

def silent_wav():
    path = os.path.join(tempfile.mkdtemp(), 'silence.wav')
    with wave.open(path, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000); w.writeframes(b'\x00\x00' * 16000 * 30)
    return path

def new_page(browser, init=None):
    ctx = browser.new_context(permissions=['microphone'])
    if init: ctx.add_init_script(init)
    page = ctx.new_page()
    page.errors = []
    page.on('pageerror', lambda e: page.errors.append(str(e)))
    return page

def calls(page, name=None):
    return [c for c in page.evaluate('window.__mic') if name is None or c[0] == name]

def mic_on(page):
    return 'on' in (page.get_attribute('#micBtn', 'class') or '').split()

def start_mic(page):
    page.click('#micBtn'); page.wait_for_function("document.querySelector('#micBtn').classList.contains('on')")

def serve():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=WEB)
    handler.log_message = lambda *a, **k: None
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return f'http://127.0.0.1:{srv.server_address[1]}/index.html'

def main():
    url = serve()
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
                                    '--use-file-for-fake-audio-capture=' + silent_wav()])
        page = b.new_context().new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))

        # ---- Point 2: the setting -------------------------------------------------
        page.goto(url); page.wait_for_selector('#cards .card')
        page.click('#openSettings')
        sw = page.locator('#swKeepAwake')
        try: sw.wait_for(state='visible', timeout=3000)
        except Exception: pass
        check('switch is shown in the microphone section', sw.is_visible())
        check('default: ON', sw.get_attribute('aria-checked') == 'true')
        hint_on = page.inner_text('#keepAwakeHint')
        sw.click()
        check('click turns it OFF', sw.get_attribute('aria-checked') == 'false')
        check('hint text changes with the switch', page.inner_text('#keepAwakeHint') != hint_on)
        check('saved in settings', json.loads(page.evaluate("localStorage.getItem('azkar_settings')"))['keepAwake'] is False)
        page.goto(url + '#'); page.reload(); page.wait_for_selector('#cards .card'); page.click('#openSettings')
        check('stays OFF after restart', page.locator('#swKeepAwake').get_attribute('aria-checked') == 'false')
        page.locator('#swKeepAwake').click()
        check('can be turned ON again', page.locator('#swKeepAwake').get_attribute('aria-checked') == 'true')
        check('no JavaScript errors', not errors, str(errors))

        # ---- Point 3: JS side (fake native plugin) ----------------------------------
        page = new_page(b, FAKE_NATIVE)
        page.goto(url); page.wait_for_selector('#cards .card')
        start_mic(page)
        st = calls(page, 'start')
        check('mic start -> native start() called once', len(st) == 1, str(calls(page)))
        check('setting ON -> keepScreenOn=true', st and st[0][1] == {'keepScreenOn': True}, str(st))
        page.click('#openSettings'); page.locator('#swKeepAwake').click()
        check('switch OFF while listening -> setKeepScreenOn(false)', calls(page, 'setKeepScreenOn')[-1][1] == {'keepScreenOn': False}, str(calls(page)))
        page.locator('#swKeepAwake').click()
        check('switch ON while listening -> setKeepScreenOn(true)', calls(page, 'setKeepScreenOn')[-1][1] == {'keepScreenOn': True}, str(calls(page)))
        page.click('#backBtn')
        check('mic is still open after changing the setting', mic_on(page))
        page.click('#micBtn'); page.wait_for_function("!document.querySelector('#micBtn').classList.contains('on')")
        check('manual stop -> native stop() called', len(calls(page, 'stop')) == 1, str(calls(page)))
        page.click('#openSettings'); page.locator('#swKeepAwake').click(); page.click('#backBtn')   # setting OFF
        start_mic(page)
        check('setting OFF -> start(keepScreenOn=false): service still starts, screen flag off',
              calls(page, 'start')[-1][1] == {'keepScreenOn': False}, str(calls(page)))
        check('no JavaScript errors (native)', not page.errors, str(page.errors))

        # ---- Point 3: 1 minute without a dhikr -> mic turns off by itself -------------
        page.evaluate('lastCountAt = Date.now() - 30000'); page.wait_for_timeout(2200)
        check('after 30 s without dhikr the mic is still open', mic_on(page))
        page.evaluate('lastCountAt = Date.now() - 59000')
        page.locator('#cards .card').first.click()                 # a count restarts the 60 s
        page.wait_for_timeout(2200)
        check('a counted dhikr restarts the 1-minute timer', mic_on(page))
        stops_before = len(calls(page, 'stop'))
        page.evaluate('lastCountAt = Date.now() - 61000'); page.wait_for_timeout(2200)
        check('after 60 s without dhikr the mic turns off automatically', not mic_on(page))
        check('...the status says so', 'تلقائياً' in page.inner_text('#status'), page.inner_text('#status'))
        check('...and the native service / wake lock is released', len(calls(page, 'stop')) == stops_before + 1, str(calls(page)))

        # Android may slow JS timers down with the screen off: the 1-minute rule must not depend on the timer alone
        start_mic(page)
        page.evaluate('clearInterval(idleTimer); lastCountAt = Date.now() - 61000')   # timer "frozen" + 61 s idle
        page.wait_for_function("!document.querySelector('#micBtn').classList.contains('on')", timeout=5000)
        check('timer frozen: the audio chunks still turn the mic off after 1 minute', not mic_on(page))
        start_mic(page)
        page.evaluate('''() => { clearInterval(idleTimer); node.port.onmessage = null; lastCountAt = Date.now() - 61000;
                                 Object.defineProperty(document, 'hidden', { value: false, configurable: true });
                                 document.dispatchEvent(new Event('visibilitychange')); }''')
        page.wait_for_timeout(300)
        check('timer + audio frozen: coming back to the app turns the mic off', not mic_on(page))
        start_mic(page)
        page.evaluate('''() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true });
                                 document.dispatchEvent(new Event('visibilitychange'));
                                 Object.defineProperty(document, 'hidden', { value: false, configurable: true });
                                 document.dispatchEvent(new Event('visibilitychange')); }''')
        page.wait_for_timeout(300)
        check('screen off/on while listening (recent dhikr): the mic stays open', mic_on(page))
        page.click('#micBtn')

        # the notification's "stop" button
        check('page registered the stopRequested listener', 'stopRequested' in [c[1] for c in calls(page, 'addListener')], str(calls(page, 'addListener')))
        start_mic(page)
        page.evaluate('window.__listener()')
        page.wait_for_function("!document.querySelector('#micBtn').classList.contains('on')")
        check('notification "stop" closes the microphone', not mic_on(page))
        check('...and says why', 'الإشعار' in page.inner_text('#status'), page.inner_text('#status'))

        # a failing / missing native plugin must never break the mic
        page.evaluate('window.__micFail = true')
        start_mic(page)
        check('native failure -> mic still works', mic_on(page))
        page.click('#micBtn')
        check('no JavaScript errors after native failures', not page.errors, str(page.errors))

        # ---- Point 3: plain browser, Screen Wake Lock API ----------------------------
        page = new_page(b, FAKE_WAKELOCK)
        page.goto(url); page.wait_for_selector('#cards .card')
        start_mic(page); page.wait_for_timeout(300)
        wl = page.evaluate('window.__wl')
        check('browser, setting ON: screen wake lock requested', wl['requested'] == 1, str(wl))
        page.click('#openSettings'); page.locator('#swKeepAwake').click(); page.wait_for_timeout(300)
        check('browser, switch OFF while listening: lock released', page.evaluate('window.__wl')['released'] == 1, str(page.evaluate('window.__wl')))
        page.locator('#swKeepAwake').click(); page.wait_for_timeout(300)
        check('browser, switch ON again: lock requested again', page.evaluate('window.__wl')['requested'] == 2, str(page.evaluate('window.__wl')))
        page.click('#backBtn'); page.click('#micBtn'); page.wait_for_timeout(300)
        check('browser, mic closed: lock released', page.evaluate('window.__wl')['released'] == 2, str(page.evaluate('window.__wl')))
        check('no JavaScript errors (browser)', not page.errors, str(page.errors))
        b.close()
    ok = sum(checks); print(f'\n{ok}/{len(checks)} checks passed'); raise SystemExit(0 if ok == len(checks) else 1)

if __name__ == '__main__':
    main()
