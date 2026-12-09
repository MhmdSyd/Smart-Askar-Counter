"""Browser test: keep-screen-on switch, microphone service calls and the 1-minute auto-stop.

Fakes the Android side (AzkarNative plugin), uses Chromium's fake microphone and a fake clock:
    python mobile/tests/screen_e2e.py
"""
import functools, http.server, json, os, threading
from playwright.sync_api import sync_playwright

WEB = os.path.join(os.path.dirname(__file__), '..', '..', 'web')
FAKE = """
window.Capacitor = { isNativePlatform: () => true, registerPlugin: (name) => name === 'AzkarNative'
  ? { keepScreenOn: async (o) => { await window.native_call('keepScreenOn:' + o.enabled); },
      startMic: async () => { await window.native_call('startMic'); },
      stopMic: async () => { await window.native_call('stopMic'); } }
  : { readFile: async () => { throw new Error('none'); }, writeFile: async () => ({}), getUri: async () => ({ uri: '' }), share: async () => ({}) } };
"""
checks = []
def check(name, ok, extra=''):
    checks.append(ok); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{extra}]' if extra and not ok else ''))

def main():
    h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=WEB); h.log_message = lambda *a, **k: None
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), h); threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = f'http://127.0.0.1:{srv.server_address[1]}/index.html'
    calls = []
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'])
        ctx = b.new_context(permissions=['microphone'])
        ctx.expose_function('native_call', lambda c: calls.append(c))
        ctx.add_init_script(FAKE)
        page = ctx.new_page(); errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.clock.install()
        page.goto(url); page.wait_for_selector('#cards .card')
        page.evaluate("engineReady = true; document.querySelector('#micBtn').disabled = false")   # no speech model in this test
        on = lambda: 'on' in (page.get_attribute('#micBtn', 'class') or '')
        def goto(h): page.evaluate(f"location.hash = '{h}'"); page.wait_for_timeout(100)

        # 1. default: switch is on; starting the mic starts the service and keeps the screen on
        goto('settings')
        check('switch defaults to ON', page.get_attribute('#swAwake', 'aria-checked') == 'true')
        goto(''); calls.clear()
        page.click('#micBtn'); page.wait_for_timeout(800)
        check('mic turned on', on())
        check('mic service started', 'startMic' in calls, str(calls))
        check('screen kept on (switch ON)', calls.count('keepScreenOn:true') >= 1 and 'keepScreenOn:false' not in calls, str(calls))

        # 2. switch OFF while listening: screen may sleep, mic stays on
        goto('settings'); calls.clear(); page.click('#swAwake'); page.wait_for_timeout(200)
        check('switch OFF releases the screen', calls == ['keepScreenOn:false'], str(calls))
        check('switch saved', json.loads(page.evaluate("localStorage.getItem('azkar_settings')"))['keepAwake'] is False)
        check('mic still listening with switch OFF', on())
        calls.clear(); page.click('#swAwake'); page.wait_for_timeout(200)
        check('switch ON again keeps the screen', calls == ['keepScreenOn:true'], str(calls))
        page.click('#swAwake'); page.wait_for_timeout(100)          # back to OFF for the next tests
        goto('')

        # 3. counting continues with the switch OFF, and every count restarts the 1-minute timer
        page.clock.run_for(50_000)
        check('still on after 50 s', on())
        page.locator('#cards .card').first.click()                   # a counted dhikr at t=50 s
        check('count increased', page.inner_text('#total') == '1')
        page.clock.run_for(59_000)
        check('still on 59 s after the last count', on())
        page.clock.run_for(2_000)
        check('auto-stops after 60 s without a new dhikr', not on())
        check('status says it stopped automatically', page.inner_text('#status') == 'توقف الميكروفون تلقائياً', page.inner_text('#status'))
        page.wait_for_timeout(200)
        check('auto-stop stops the service and releases the screen', 'stopMic' in calls and calls[-1] == 'keepScreenOn:false', str(calls))

        # 4. starting with the switch OFF never asks for the screen to stay on
        calls.clear(); page.click('#micBtn'); page.wait_for_timeout(800)
        check('switch OFF: service still starts', 'startMic' in calls, str(calls))
        check('switch OFF: screen is not forced on', 'keepScreenOn:true' not in calls, str(calls))

        # 5. manual stop
        calls.clear(); page.click('#micBtn'); page.wait_for_timeout(200)
        check('manual stop', not on() and 'stopMic' in calls and 'keepScreenOn:false' in calls, str(calls))

        # 6. backups carry the new setting
        snap = page.evaluate("AzkarBackup.buildSnapshot(snapshotState()).settings.keepAwake")
        check('backup includes the switch', snap is False)
        check('no JavaScript errors (native mode)', not errors, str(errors))

        # 7. plain browser: no Capacitor -> everything is a harmless no-op
        c2 = b.new_context(permissions=['microphone']); pg = c2.new_page(); e2 = []
        pg.on('pageerror', lambda e: e2.append(str(e))); pg.goto(url); pg.wait_for_selector('#cards .card')
        pg.evaluate("engineReady = true; document.querySelector('#micBtn').disabled = false")
        pg.click('#micBtn'); pg.wait_for_timeout(800)
        check('browser: mic starts', 'on' in (pg.get_attribute('#micBtn', 'class') or ''))
        pg.click('#micBtn'); pg.wait_for_timeout(200)
        check('browser: mic stops', 'on' not in (pg.get_attribute('#micBtn', 'class') or ''))
        check('no JavaScript errors (browser mode)', not e2, str(e2))
        b.close()
    srv.shutdown()
    print(f'\n{sum(checks)}/{len(checks)} checks passed'); raise SystemExit(0 if all(checks) else 1)

if __name__ == '__main__': main()
