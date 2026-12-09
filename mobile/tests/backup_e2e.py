"""Browser test of backup / restore / export / import with a simulated phone filesystem.

Serves ../web directly (no model needed) and fakes the Capacitor Filesystem + Share plugins,
so it checks the real UI code paths:  python mobile/tests/backup_e2e.py
"""
import functools, http.server, json, os, tempfile, threading
from playwright.sync_api import sync_playwright

WEB = os.path.join(os.path.dirname(__file__), '..', '..', 'web')
AUTO = 'DOCUMENTS/AzkarCounter/azkar-backup.json'

FAKE_CAPACITOR = """
// like the real Android bridge: only nativePromise() exists (no registerPlugin)
window.Capacitor = {
  isNativePlatform: () => true,
  nativePromise: async (plugin, method, o) => {
    if (plugin === 'Filesystem' && method === 'writeFile') { await window.fs_write(o.directory + '/' + o.path, o.data); return { uri: 'file:///fake/' + o.path }; }
    if (plugin === 'Filesystem' && method === 'readFile') { const d = await window.fs_read(o.directory + '/' + o.path);
                             if (d === null) throw new Error('File does not exist'); return { data: d }; }
    if (plugin === 'Filesystem' && method === 'getUri') return { uri: 'file:///fake/' + o.directory + '/' + o.path };
    if (plugin === 'Share' && method === 'share') { await window.fs_share(JSON.stringify(o)); return {}; }
    throw new Error('unexpected native call ' + plugin + '.' + method);
  },
};
"""

checks = []
def check(name, ok, extra=''):
    checks.append(ok); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{extra}]' if extra and not ok else ''))

def main():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=WEB)
    handler.log_message = lambda *a, **k: None
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = f'http://127.0.0.1:{srv.server_address[1]}/index.html'

    phone, shared = {}, []                      # the "phone's storage" survives page reloads / wiped app data
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(accept_downloads=True)
        ctx.expose_function('fs_write', lambda k, d: phone.__setitem__(k, d))
        ctx.expose_function('fs_read', lambda k: phone.get(k))
        ctx.expose_function('fs_share', lambda o: shared.append(json.loads(o)))
        ctx.add_init_script(FAKE_CAPACITOR)
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        dialogs = []
        mode = {'accept': True}
        def on_dialog(d):
            dialogs.append(d.message); d.accept() if mode['accept'] else d.dismiss()
        page.on('dialog', on_dialog)

        def total(): return int(page.inner_text('#total').replace(',', ''))
        def first_card_count(): return int(page.locator('#cards .card').first.locator('b').inner_text())

        # 1. brand-new install, no backup on the phone: defaults load, no restore question
        page.goto(url); page.wait_for_selector('#cards .card')
        check('fresh install: default azkar shown', page.locator('#cards .card').count() >= 5)
        check('fresh install: no restore question', not dialogs, str(dialogs))

        # 2. counting writes the automatic backup file on the "phone"
        for _ in range(3): page.locator('#cards .card').first.click()
        page.wait_for_timeout(2300)
        snap = json.loads(phone.get(AUTO, 'null') or 'null')
        check('auto backup file written to Documents/AzkarCounter', snap is not None)
        first_id = page.locator('#cards .card').first.get_attribute('id').replace('card-', '')
        check('auto backup holds the counts', bool(snap) and snap['counts'].get(first_id) == 3, str(snap and snap['counts']))

        # 3. reinstall: app data wiped, file still on the phone -> restore question -> accepted
        page.evaluate('localStorage.clear()'); dialogs.clear(); mode['accept'] = True
        page.goto(url); page.wait_for_selector('#cards .card'); page.wait_for_timeout(300)
        check('reinstall: restore question shown', len(dialogs) == 1 and 'وُجدت نسخة احتياطية' in dialogs[0], str(dialogs))
        check('reinstall: counts restored', first_card_count() == 3 and total() == 3, f'{first_card_count()} {total()}')

        # 4. reinstall but the user says no: starts at zero and the old file is NOT overwritten right away
        page.evaluate('localStorage.clear()'); dialogs.clear(); mode['accept'] = False
        page.goto(url); page.wait_for_selector('#cards .card'); page.wait_for_timeout(2300)
        check('declined restore: starts at zero', total() == 0)
        check('declined restore: old backup file kept', json.loads(phone[AUTO])['counts'].get(first_id) == 3)
        page.locator('#rowRestoreAuto').scroll_into_view_if_needed() if False else None
        mode['accept'] = True
        page.goto(url + '#settings'); page.wait_for_selector('#rowRestoreAuto'); dialogs.clear()
        page.click('#rowRestoreAuto'); page.wait_for_timeout(300)
        check('manual "restore automatic backup" works', 'النسخة التلقائية' in ''.join(dialogs), str(dialogs))
        page.goto(url + '#'); page.wait_for_selector('#cards .card')
        check('manual restore: counts back', total() == 3, str(total()))

        # 5. export -> share sheet gets a file with the whole snapshot
        page.goto(url + '#settings'); page.wait_for_selector('#rowExport'); shared.clear()
        page.click('#rowExport'); page.wait_for_timeout(500)
        exp = [v for k, v in phone.items() if k.startswith('CACHE/azkar-counter-backup-')]
        check('export: file shared', len(shared) == 1 and 'azkar-counter-backup-' in shared[0].get('url', ''), str(shared))
        check('export: file content is a valid snapshot', bool(exp) and json.loads(exp[0])['format'] == 'azkar-counter-backup')

        # 6. import a file from "another phone"
        incoming = {'format': 'azkar-counter-backup', 'version': 1,
                    'azkar': [{'id': 'x1', 'text': 'لا إله إلا الله', 'target': 100}, {'id': 'x2', 'text': 'الحمد لله', 'target': 33}],
                    'counts': {'x1': 41, 'x2': 5}, 'aliases': {}, 'settings': {'cols': 3, 'theme': 'light'}}
        tmp = tempfile.mkdtemp(); f = os.path.join(tmp, 'from-other-phone.json')
        open(f, 'w', encoding='utf-8').write(json.dumps(incoming, ensure_ascii=False))
        dialogs.clear(); page.set_input_files('#importFile', f); page.wait_for_timeout(400)
        check('import: confirmation shown with summary', len(dialogs) == 1 and '2 ذكراً' in dialogs[0] and '46' in dialogs[0], str(dialogs))
        page.goto(url + '#'); page.wait_for_selector('#cards .card')
        names = page.locator('#cards .card .name').all_inner_texts()
        check('import: azkar replaced', names == ['لا إله إلا الله', 'الحمد لله'], str(names))
        check('import: counts replaced', total() == 46, str(total()))
        check('import: settings applied', page.evaluate("document.documentElement.dataset.theme") == 'light'
              and 'cols-3' in page.get_attribute('#cards', 'class'))
        check('import: stored for next launch', json.loads(page.evaluate("localStorage.getItem('azkar_counts')")) == {'x1': 41, 'x2': 5})
        page.wait_for_timeout(2000)
        check('import: automatic backup updated', json.loads(phone[AUTO])['counts'] == {'x1': 41, 'x2': 5})

        # 7. bad files change nothing
        for name, content in [('junk.json', 'hello'), ('other.json', '{"format":"x"}')]:
            g = os.path.join(tmp, name); open(g, 'w').write(content)
            dialogs.clear(); page.goto(url + '#settings'); page.wait_for_selector('#importFile', state='attached')
            page.set_input_files('#importFile', g); page.wait_for_timeout(300)
            check(f'bad file {name}: no overwrite question, error shown', not dialogs and len(page.inner_text('#backupMsg')) > 5, str(dialogs))
        page.goto(url + '#'); page.wait_for_selector('#cards .card')
        check('bad files: counts unchanged', total() == 46)
        check('no JavaScript errors (native mode)', not errors, str(errors))

        # 8. plain browser (no Capacitor): export downloads a file, restore row hidden
        ctx2 = b.new_context(accept_downloads=True); pg = ctx2.new_page(); errs2 = []
        pg.on('pageerror', lambda e: errs2.append(str(e)))
        pg.goto(url + '#settings'); pg.wait_for_selector('#rowExport')
        check('browser: automatic-restore row hidden', pg.is_hidden('#rowRestoreAuto'))
        with pg.expect_download() as dl: pg.click('#rowExport')
        data = json.load(open(dl.value.path(), encoding='utf-8'))
        check('browser: export downloads a snapshot file', data['format'] == 'azkar-counter-backup' and dl.value.suggested_filename.endswith('.json'))
        check('no JavaScript errors (browser mode)', not errs2, str(errs2))
        b.close()

    srv.shutdown()
    print(f'\n{sum(checks)}/{len(checks)} checks passed')
    raise SystemExit(0 if all(checks) else 1)

if __name__ == '__main__':
    main()
