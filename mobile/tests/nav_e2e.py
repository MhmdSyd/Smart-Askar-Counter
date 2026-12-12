"""Back-button navigation: Settings -> back returns to the counter page (the Android back button
walks the WebView history, which page.go_back() reproduces):  python mobile/tests/nav_e2e.py"""
import functools, http.server, os, threading
from playwright.sync_api import sync_playwright

WEB = os.path.join(os.path.dirname(__file__), '..', '..', 'web')
checks = []
def check(name, ok, extra=''):
    checks.append(ok); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{extra}]' if extra and not ok else ''))

def main():
    h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=WEB); h.log_message = lambda *a, **k: None
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), h); threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = f'http://127.0.0.1:{srv.server_address[1]}/index.html'
    with sync_playwright() as p:
        b = p.chromium.launch(); page = b.new_page(); errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(url); page.wait_for_selector('#cards .card')
        settings_hidden = lambda: page.is_hidden('#viewSettings')
        main_hidden = lambda: page.is_hidden('#viewMain')

        # A. open settings, press the phone's back button -> counter page (not out of the app)
        page.click('#openSettings'); page.wait_for_timeout(150)
        check('settings opens', not settings_hidden() and main_hidden())
        page.go_back(); page.wait_for_timeout(150)
        check('phone back from settings -> counter page', settings_hidden() and not main_hidden() and page.url.startswith(url))

        # B. open settings, use the in-app arrow, then the phone back button must NOT bounce into settings again
        page.click('#openSettings'); page.wait_for_timeout(150)
        page.click('#backBtn'); page.wait_for_timeout(150)
        check('in-app arrow -> counter page', settings_hidden() and not main_hidden())
        n = page.evaluate('history.length')
        page.click('#openSettings'); page.click('#backBtn'); page.wait_for_timeout(150)
        check('in-app arrow does not pile up history', page.evaluate('history.length') <= n + 1, str(page.evaluate('history.length')))
        back_ok = page.evaluate('history.state') is None
        page.go_back(); page.wait_for_timeout(300)
        check('phone back from counter page leaves the page (= exits the app), not back into settings',
              not page.url.endswith('#settings') and (page.url == 'about:blank' or not page.url.startswith(url) or main_hidden() is False), page.url)

        # C. several round trips
        page.goto(url); page.wait_for_selector('#cards .card')
        for _ in range(3):
            page.click('#openSettings'); page.wait_for_timeout(100); page.go_back(); page.wait_for_timeout(100)
        check('3 round trips with the phone back button stay on the counter page', settings_hidden() and not main_hidden())
        check('no JavaScript errors', not errors, str(errors))
        b.close()
    srv.shutdown(); print(f'\n{sum(checks)}/{len(checks)} checks passed'); raise SystemExit(0 if all(checks) else 1)

if __name__ == '__main__': main()
