/* Backup / restore of the user's data (azkar list, counts, learned corrections, settings).
 *
 *  - Snapshot format: plain JSON text (`azkar-counter-backup`), easy to move between phones.
 *  - Automatic backup (Android app): a copy is kept in  Documents/AzkarCounter/azkar-backup.json
 *    so it survives updates / reinstalls when the OS lets the app read it back.
 *  - Export: Android share sheet (save to Files / Drive / WhatsApp ...) or a normal download in a browser.
 *  - Import: parse + validate a snapshot file. Pure functions, no DOM needed (tested from Node). */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AzkarBackup = api;
})(typeof self !== 'undefined' ? self : globalThis, function (root) {
  const FORMAT = 'azkar-counter-backup';
  const VERSION = 1;
  const AUTO_DIR = 'AzkarCounter';
  const AUTO_FILE = AUTO_DIR + '/azkar-backup.json';
  const AUTO_PATH_LABEL = 'Documents/' + AUTO_FILE;

  // ---------- snapshot ----------
  function buildSnapshot(state) {
    return {
      format: FORMAT, version: VERSION, exportedAt: new Date().toISOString(),
      azkar: state.azkar, counts: state.counts, aliases: state.aliases, settings: state.settings,
    };
  }

  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const fail = (msg) => { const e = new Error(msg); e.userMessage = msg; throw e; };

  /** text -> {azkar, counts, aliases, settings}; throws Error with an Arabic `userMessage`. */
  function parseSnapshot(text) {
    let d;
    try { d = JSON.parse(String(text).replace(/^﻿/, '')); } catch (e) { fail('الملف ليس نسخة احتياطية صالحة.'); }
    if (!isObj(d) || d.format !== FORMAT) fail('هذا الملف ليس نسخة احتياطية من عدّاد الأذكار.');
    if (!Array.isArray(d.azkar)) fail('النسخة الاحتياطية لا تحتوي قائمة أذكار.');

    const seen = new Set(), azkar = [];
    for (const z of d.azkar) {
      if (!isObj(z) || typeof z.id !== 'string' || !z.id || typeof z.text !== 'string' || !z.text.trim()) continue;
      if (seen.has(z.id)) continue;
      seen.add(z.id);
      azkar.push({ id: z.id, text: z.text.trim(), target: Math.max(1, Math.round(+z.target) || 33) });
    }
    if (!azkar.length) fail('النسخة الاحتياطية لا تحتوي أي ذكر صالح.');

    const counts = {};
    if (isObj(d.counts)) for (const [id, n] of Object.entries(d.counts)) {
      if (seen.has(id) && Number.isFinite(+n) && +n > 0) counts[id] = Math.round(+n);
    }
    const aliases = {};
    if (isObj(d.aliases)) for (const [id, list] of Object.entries(d.aliases)) {
      if (!seen.has(id) || !Array.isArray(list)) continue;
      const l = [...new Set(list.filter((t) => typeof t === 'string' && t.trim()))];
      if (l.length) aliases[id] = l;
    }
    return { azkar, counts, aliases, settings: isObj(d.settings) ? d.settings : {} };
  }

  const summary = (p) => ({ azkar: p.azkar.length, total: Object.values(p.counts).reduce((a, n) => a + n, 0) });

  // ---------- native (Capacitor) helpers ----------
  const cap = () => root.Capacitor;
  const isNative = () => { try { return !!(cap() && cap().isNativePlatform && cap().isNativePlatform()); } catch (e) { return false; } };
  // The native bridge exposes nativePromise(); registerPlugin() only exists when Capacitor's JS bundle is loaded (it is not).
  const plugin = (name) => new Proxy({}, { get: (_, method) => (opts) => cap().nativePromise(name, String(method), opts || {}) });

  // ---------- automatic backup ----------
  let timer = null, pendingGetState = null, lastSavedAt = null;

  async function writeAuto(snapshot) {
    await plugin('Filesystem').writeFile({
      path: AUTO_FILE, directory: 'DOCUMENTS', data: JSON.stringify(snapshot, null, 1), encoding: 'utf8', recursive: true });
    lastSavedAt = new Date();
  }

  /** Call after every data change. Writes at most once per `delay` ms (and on flush). Android app only. */
  function scheduleAutoSave(getState, delay = 1500) {
    if (!isNative()) return;
    pendingGetState = getState;
    if (timer) return;
    timer = setTimeout(flushAutoSave, delay);
  }
  async function flushAutoSave() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!pendingGetState) return;
    const get = pendingGetState; pendingGetState = null;
    try { await writeAuto(buildSnapshot(get())); }
    catch (e) { console.warn('auto-backup failed', e); }
  }

  /** The automatic backup file's text, or null when there is none / it can't be read. */
  async function readAuto() {
    if (!isNative()) return null;
    try {
      const r = await plugin('Filesystem').readFile({ path: AUTO_FILE, directory: 'DOCUMENTS', encoding: 'utf8' });
      return typeof r.data === 'string' ? r.data : null;
    } catch (e) { return null; }
  }

  // ---------- export ----------
  const stamp = () => new Date().toISOString().slice(0, 10);
  const fileName = () => `azkar-counter-backup-${stamp()}.json`;

  /** Hand the snapshot to the user as a file. Returns a short Arabic status line. */
  async function exportFile(snapshot) {
    const json = JSON.stringify(snapshot, null, 1), name = fileName();
    if (isNative()) {
      const fs = plugin('Filesystem');
      await fs.writeFile({ path: name, directory: 'CACHE', data: json, encoding: 'utf8' });
      const { uri } = await fs.getUri({ path: name, directory: 'CACHE' });
      try { await writeAuto(snapshot); } catch (e) { /* the share below is what matters */ }
      await plugin('Share').share({ title: 'نسخة عدّاد الأذكار', dialogTitle: 'حفظ النسخة الاحتياطية', url: uri });
      return 'تم تجهيز الملف ' + name;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    return 'تم تنزيل الملف ' + name;
  }

  const readFileText = (file) => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error('تعذّرت قراءة الملف.'));
    r.readAsText(file);
  });

  return {
    FORMAT, AUTO_PATH_LABEL, buildSnapshot, parseSnapshot, summary, isNative,
    scheduleAutoSave, flushAutoSave, readAuto, exportFile, readFileText,
    lastSavedAt: () => lastSavedAt,
  };
});
