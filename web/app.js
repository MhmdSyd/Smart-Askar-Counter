const TARGET_RATE = 16000;
const MAX_UTTERANCE = 5.5 * TARGET_RATE;
const SILENCE_MS = 300;
const MIN_SPEECH_MS = 250;
const IDLE_STOP_MS = 60 * 1000;     // mic turns itself off if the total count doesn't grow for this long
const PREROLL = Math.round(0.3 * TARGET_RATE);
const $ = (s) => document.querySelector(s);
const LOCAL = window.AZKAR_ENGINE === 'local';       // Android app / offline build

// ================= State (everything lives on the device) =================
const DEFAULTS = { theme: 'auto', sens: 5, rescore: true, rmin: -2, rmar: 0.7, cols: 2, server: '', keepAwake: true };
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
let settings = { ...DEFAULTS, ...read('azkar_settings', {}) };
let counts = read('azkar_counts', {});
let azkar = read('azkar_list', []);            // [{id, text, target}] — the user's own list
let aliases = read('azkar_aliases', {});        // {id: [model spellings the user taught]}
let lastMiss = null;
let lastCountAt = Date.now(), idleTimer = null;

// True on a brand-new install (nothing stored yet) — the moment to offer restoring the phone's backup file.
const FRESH = (() => { try { return localStorage.getItem('azkar_list') === null && localStorage.getItem('azkar_counts') === null; } catch (e) { return false; } })();
let backupReady = false;           // automatic backup stays off until the restore question was answered
const snapshotState = () => ({ azkar, counts, aliases, settings });
const touch = () => { if (backupReady) AzkarBackup.scheduleAutoSave(snapshotState); };
const saveSettings = () => { localStorage.setItem('azkar_settings', JSON.stringify(settings)); touch(); };
const saveCounts = () => { localStorage.setItem('azkar_counts', JSON.stringify(counts)); touch(); };
const saveAzkar = () => { localStorage.setItem('azkar_list', JSON.stringify(azkar)); touch(); };
const saveAliases = () => { localStorage.setItem('azkar_aliases', JSON.stringify(aliases)); touch(); };
const zname = (id) => (azkar.find((z) => z.id === id) || {}).text || id;
const normKey = (t) => AzkarMatcher.normalizeWords(t).join(' ');

const engine = LOCAL
  ? new AzkarEngine.LocalEngine()
  : new AzkarEngine.RemoteEngine({ getBase: () => settings.server || '' });

// ================= Theme =================
const mq = matchMedia('(prefers-color-scheme: light)');
function applyTheme() {
  document.documentElement.dataset.theme = settings.theme === 'auto' ? (mq.matches ? 'light' : 'dark') : settings.theme;
}
mq.addEventListener('change', applyTheme);

// ================= Main: cards + total =================
function renderCards() {
  const wrap = $('#cards');
  wrap.className = 'cards cols-' + settings.cols;
  wrap.style.setProperty('--cols', settings.cols);
  wrap.innerHTML = '';
  $('#azkarCount').textContent = azkar.length;
  if (!azkar.length) {
    wrap.innerHTML = `<div class="empty" style="grid-column:1/-1;text-align:center">${
      LOCAL || settings.server ? 'لا توجد أذكار. أضف ذكراً من الإعدادات ← إدارة الأذكار.' : 'تعذّر تحميل قائمة الأذكار.'}</div>`;
    updateTotal(); return;
  }
  for (const z of azkar) {
    const b = document.createElement('button');
    b.className = 'card'; b.id = 'card-' + z.id;
    b.innerHTML = '<span class="name"></span><span class="num"><b>0</b><small></small></span><span class="bar2"><i></i></span>';
    b.querySelector('.name').textContent = z.text;
    b.onclick = () => increment(z.id);
    wrap.appendChild(b);
    updateCard(z);
  }
  updateTotal();
}

function updateCard(z) {
  const el = document.getElementById('card-' + z.id); if (!el) return;
  const c = counts[z.id] || 0;
  el.querySelector('b').textContent = c;
  el.querySelector('small').textContent = '/ ' + z.target;
  el.querySelector('.bar2 i').style.width = Math.min(100, (c / z.target) * 100) + '%';
  el.classList.toggle('done', c >= z.target);
  el.setAttribute('aria-label', `${z.text}، ${c} من ${z.target}`);
}

function updateTotal() {
  $('#total').textContent = azkar.reduce((a, z) => a + (counts[z.id] || 0), 0).toLocaleString('en-US');
}

function increment(id) {
  const z = azkar.find((a) => a.id === id); if (!z) return;
  const before = counts[id] || 0;
  counts[id] = before + 1; saveCounts(); updateCard(z); updateTotal();
  lastCountAt = Date.now();                                  // restarts the mic idle timer
  const el = document.getElementById('card-' + id);
  el.classList.add('hit'); setTimeout(() => el.classList.remove('hit'), 350);
  if (before + 1 === z.target && navigator.vibrate) navigator.vibrate([120, 60, 120]);
}

// ================= Bottom sheet =================
function openSheet(title, fill) {
  $('#sheetTitle').textContent = title;
  const body = $('#sheetBody'); body.innerHTML = '';
  body.style.cssText = 'display:flex;flex-direction:column;gap:8px';
  fill(body);
  $('#sheet').hidden = false;
}
const closeSheet = () => { $('#sheet').hidden = true; };
$('#sheetClose').onclick = closeSheet;
$('#sheetBackdrop').onclick = closeSheet;

function optButton(label, small, onclick) {
  const b = document.createElement('button');
  b.className = 'opt';
  b.innerHTML = '<span></span><small></small>';
  b.children[0].textContent = label; b.children[1].textContent = small || '';
  b.onclick = onclick; return b;
}

// ---- correct the last unmatched utterance (teaches the app)
function addAlias(id, text) {
  const k = normKey(text); if (!k) return;
  (aliases[id] = aliases[id] || []);
  if (!aliases[id].includes(k)) aliases[id].push(k);
  saveAliases();
}
$('#fixBtn').onclick = () => {
  if (!lastMiss) return;
  openSheet('ما الذكر الذي قلته؟', (body) => {
    const p = document.createElement('div'); p.className = 'empty'; p.textContent = 'سمعتُ: ' + lastMiss;
    body.appendChild(p);
    for (const z of azkar) body.appendChild(optButton(z.text, '', () => {
      addAlias(z.id, lastMiss); increment(z.id); lastMiss = null; $('#fixBtn').hidden = true; closeSheet();
    }));
  });
};

// ================= Manage azkar (add / remove / targets) =================
function addZikr(text, target) {
  const k = normKey(text);
  if (!k) return 'اكتب الذكر بحروف عربية.';
  if (azkar.some((z) => normKey(z.text) === k)) return 'هذا الذكر موجود بالفعل.';
  azkar.push({ id: 'c_' + Date.now().toString(36), text: text.trim(), target: Math.max(1, Math.round(target) || 33) });
  saveAzkar(); renderCards();
  return '';
}

function removeZikr(z) {
  if (!confirm(`حذف «${z.text}»؟ سيُحذف عدّه أيضاً.`)) return;
  azkar = azkar.filter((a) => a.id !== z.id);
  delete counts[z.id]; delete aliases[z.id];
  saveAzkar(); saveCounts(); saveAliases(); renderCards(); openAzkarManager();
}

async function defaultAzkar() {
  return (await fetch('azkar.json')).json();
}

function openAzkarManager() {
  openSheet('إدارة الأذكار', (body) => {
    const box = document.createElement('div'); box.className = 'addbox';
    box.innerHTML = `
      <input class="field" id="newText" placeholder="اكتب الذكر الجديد بالعربية" autocomplete="off" aria-label="نص الذكر">
      <div class="line"><label for="newTarget">العدد المستهدف</label>
        <input class="field num" id="newTarget" type="number" min="1" value="33" inputmode="numeric">
        <button class="primary" id="newAdd" style="flex:1">إضافة</button></div>
      <div class="err" id="newErr"></div>
      <div class="hint">الأذكار الأطول (كلمتان فأكثر) يتعرّف عليها النموذج بدقة أكبر من الكلمة الواحدة.</div>`;
    body.appendChild(box);
    box.querySelector('#newAdd').onclick = () => {
      const err = addZikr(box.querySelector('#newText').value, +box.querySelector('#newTarget').value);
      if (err) box.querySelector('#newErr').textContent = err; else openAzkarManager();
    };
    for (const z of azkar) {
      const row = document.createElement('div'); row.className = 'mrow';
      row.innerHTML = '<span class="nm"></span><input class="field num" type="number" min="1" inputmode="numeric"><button class="opt del">حذف</button>';
      row.querySelector('.nm').textContent = z.text;
      const t = row.querySelector('input'); t.value = z.target; t.setAttribute('aria-label', 'العدد المستهدف لـ ' + z.text);
      t.onchange = () => { z.target = Math.max(1, Math.round(+t.value) || z.target); t.value = z.target; saveAzkar(); updateCard(z); };
      const d = row.querySelector('.del'); d.setAttribute('aria-label', 'حذف ' + z.text); d.onclick = () => removeZikr(z);
      body.appendChild(row);
    }
    const restore = optButton('استعادة الأذكار الافتراضية', '', async () => {
      if (!confirm('سيتم استبدال القائمة بالأذكار الافتراضية وحذف أذكارك المضافة. متابعة؟')) return;
      try { azkar = await defaultAzkar(); } catch (e) { return; }
      const ids = new Set(azkar.map((z) => z.id));
      for (const id of Object.keys(counts)) if (!ids.has(id)) delete counts[id];
      for (const id of Object.keys(aliases)) if (!ids.has(id)) delete aliases[id];
      saveAzkar(); saveCounts(); saveAliases(); renderCards(); openAzkarManager();
    });
    body.appendChild(restore);
  });
}

// ================= Settings =================
function syncSettingsUI() {
  const seg = (sel, val) => document.querySelectorAll(sel + ' button')
    .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === String(val))));
  seg('#segTheme', settings.theme); seg('#segCols', settings.cols);
  $('#server').value = settings.server || '';
  $('#sens').value = settings.sens; $('#sensV').textContent = settings.sens;
  $('#rmin').value = settings.rmin; $('#rminV').textContent = (+settings.rmin).toFixed(1);
  $('#rmar').value = settings.rmar; $('#rmarV').textContent = (+settings.rmar).toFixed(1);
  $('#swRescore').setAttribute('aria-checked', String(settings.rescore));
  $('#swKeepAwake').setAttribute('aria-checked', String(settings.keepAwake));
  $('#keepAwakeHint').textContent = settings.keepAwake
    ? 'الشاشة لا تنطفئ طالما الميكروفون يعمل. يتوقف الميكروفون تلقائياً بعد دقيقة بلا أذكار.'
    : 'يمكن للشاشة أن تنطفئ، ويستمر الميكروفون في الالتقاط والعدّ حتى يتوقف تلقائياً بعد دقيقة بلا أذكار.';
  for (const id of ['rmin', 'rmar']) $('#' + id).disabled = !settings.rescore;
  $('#aliasCount').textContent = Object.values(aliases).reduce((a, l) => a + l.length, 0);
  $('#azkarCount').textContent = azkar.length;
}

function set(key, val) { settings[key] = val; saveSettings(); syncSettingsUI(); }

$('#segTheme').onclick = (e) => { const v = e.target.dataset.v; if (v) { set('theme', v); applyTheme(); } };
$('#segCols').onclick = (e) => { const v = e.target.dataset.v; if (v) { set('cols', +v); renderCards(); } };
$('#sens').oninput = (e) => set('sens', +e.target.value);
$('#rmin').oninput = (e) => set('rmin', +e.target.value);
$('#rmar').oninput = (e) => set('rmar', +e.target.value);
$('#swRescore').onclick = () => set('rescore', !settings.rescore);
$('#swKeepAwake').onclick = () => { set('keepAwake', !settings.keepAwake); if (listening) AzkarAwake.setKeepScreenOn(settings.keepAwake); };
$('#secServer').hidden = LOCAL;                       // the offline app has no server
$('#server').onchange = (e) => { set('server', e.target.value.trim()); testServer(); };
$('#serverTest').onclick = () => testServer();
async function testServer() {
  try { const r = await fetch((settings.server || '').replace(/\/+$/, '') + '/azkar.json'); $('#serverStatus').textContent = r.ok ? 'متصل ✓' : 'تعذّر الاتصال'; }
  catch (e) { $('#serverStatus').textContent = 'تعذّر الاتصال'; }
}

$('#rowAzkar').onclick = openAzkarManager;
$('#rowResetAll').onclick = () => {
  if (!confirm('تصفير جميع العدادات؟')) return;
  counts = {}; saveCounts(); azkar.forEach(updateCard); updateTotal();
};
$('#rowResetOne').onclick = () => openSheet('تصفير أي ذكر؟', (body) => {
  for (const z of azkar) body.appendChild(optButton(z.text, String(counts[z.id] || 0), () => {
    counts[z.id] = 0; saveCounts(); updateCard(z); updateTotal(); closeSheet();
  }));
});

$('#rowAliases').onclick = function showAliases() {
  openSheet('التصحيحات المتعلَّمة', (body) => {
    const items = Object.entries(aliases).flatMap(([id, l]) => l.map((t) => [id, t]));
    if (!items.length) { body.innerHTML = '<div class="empty">لا توجد تصحيحات بعد.</div>'; return; }
    for (const [id, t] of items) {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:8px;align-items:center';
      const info = optButton(t, '→ ' + zname(id), () => {}); info.style.flex = '1'; info.style.cursor = 'default';
      const del = document.createElement('button');
      del.className = 'opt del'; del.textContent = 'حذف'; del.setAttribute('aria-label', 'حذف التصحيح ' + t);
      del.onclick = () => {
        aliases[id] = aliases[id].filter((x) => x !== t);
        if (!aliases[id].length) delete aliases[id];
        saveAliases(); syncSettingsUI(); showAliases();
      };
      row.append(info, del); body.appendChild(row);
    }
  });
};

// ================= Backup: automatic file, export, import =================
function applySnapshot(p) {
  azkar = p.azkar; counts = p.counts; aliases = p.aliases;
  const s = {};
  for (const k of Object.keys(DEFAULTS)) if (typeof p.settings[k] === typeof DEFAULTS[k]) s[k] = p.settings[k];
  if (!['auto', 'light', 'dark'].includes(s.theme)) delete s.theme;
  if (![1, 2, 3].includes(s.cols)) delete s.cols;
  if (!(s.sens >= 1 && s.sens <= 10)) delete s.sens;
  settings = { ...DEFAULTS, ...s };
  saveSettings(); saveCounts(); saveAzkar(); saveAliases();
  applyTheme(); syncSettingsUI(); renderCards();
}

const backupMsg = (t) => { $('#backupMsg').textContent = t || ''; };
const describe = (p) => { const s = AzkarBackup.summary(p); return `${s.azkar} ذكراً، ومجموع العدّ ${s.total.toLocaleString('en-US')}`; };

// Parse + ask + apply. `source` is only used in the question text.
function restoreText(text, source) {
  let p;
  try { p = AzkarBackup.parseSnapshot(text); } catch (e) { backupMsg(e.userMessage || 'تعذّرت قراءة النسخة الاحتياطية.'); return false; }
  if (!confirm(`${source}: ${describe(p)}.\nسيتم استبدال بياناتك الحالية بها. متابعة؟`)) return false;
  applySnapshot(p);
  backupMsg('تمت الاستعادة: ' + describe(p));
  return true;
}

if (AzkarBackup.isNative()) {
  $('#backupHint').innerHTML = 'تُحفظ نسخة تلقائياً بعد كل تغيير في المسار: <bdi dir="ltr"></bdi><br>للانتقال إلى جوال آخر استخدم التصدير ثم الاستيراد.';
  $('#backupHint bdi').textContent = AzkarBackup.AUTO_PATH_LABEL;
} else $('#backupHint').textContent = 'صدّر بياناتك إلى ملف ثم استوردها على أي جهاز آخر.';
$('#rowRestoreAuto').hidden = !AzkarBackup.isNative();

$('#rowExport').onclick = async () => {
  try { backupMsg(await AzkarBackup.exportFile(AzkarBackup.buildSnapshot(snapshotState()))); }
  catch (e) { backupMsg(/cancel/i.test(String(e && e.message)) ? '' : 'تعذّر التصدير: ' + ((e && e.message) || e)); }
};
$('#rowImport').onclick = () => $('#importFile').click();
$('#importFile').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try { restoreText(await AzkarBackup.readFileText(f), 'الملف «' + f.name + '»'); }
  catch (err) { backupMsg(err.message); }
};
$('#rowRestoreAuto').onclick = async () => {
  const text = await AzkarBackup.readAuto();
  if (!text) { backupMsg('لا توجد نسخة تلقائية يمكن قراءتها على هذا الجوال.'); return; }
  restoreText(text, 'النسخة التلقائية');
};
document.addEventListener('visibilitychange', () => { if (document.hidden) AzkarBackup.flushAutoSave(); });
addEventListener('pagehide', () => AzkarBackup.flushAutoSave());

// First launch after an (re)install: offer the backup file that is still on the phone.
async function initBackup() {
  let declined = false;
  if (FRESH && AzkarBackup.isNative()) {
    const text = await AzkarBackup.readAuto();
    if (text) declined = !restoreText(text, 'وُجدت نسخة احتياطية على هذا الجوال');
  }
  return declined;
}

// ================= Navigation (hash, so Android back works) =================
function route() {
  const s = location.hash === '#settings';
  $('#viewMain').hidden = s; $('#viewSettings').hidden = !s;
  if (s) syncSettingsUI();
  window.scrollTo(0, 0);
}
$('#openSettings').onclick = () => { location.hash = 'settings'; };
$('#backBtn').onclick = () => { location.hash = ''; };
addEventListener('hashchange', () => { closeSheet(); route(); });

// ================= Audio capture + VAD =================
let ctx, stream, node, listening = false, engineReady = false;
let resAcc = 0, resCnt = 0, resPhase = 0;
let speaking = false, buf = [], bufLen = 0, silenceMs = 0;
let preroll = [], prerollLen = 0, smoothLevel = 0;

const threshold = () => 0.044 - settings.sens * 0.004;   // slider 1..10 → 0.040 .. 0.004

function resample(chunk) {
  const ratio = ctx.sampleRate / TARGET_RATE, out = [];
  for (let i = 0; i < chunk.length; i++) {
    resAcc += chunk[i]; resCnt++; resPhase += 1;
    if (resPhase >= ratio) { out.push(resAcc / resCnt); resAcc = 0; resCnt = 0; resPhase -= ratio; }
  }
  return Float32Array.from(out);
}

function pushPreroll(c) {
  preroll.push(c); prerollLen += c.length;
  while (prerollLen - preroll[0].length >= PREROLL) prerollLen -= preroll.shift().length;
}

function onChunk(raw) {
  checkIdle(); if (!listening) return;
  const c = resample(raw); if (!c.length) return;
  let sum = 0; for (let i = 0; i < c.length; i++) sum += c[i] * c[i];
  const rms = Math.sqrt(sum / c.length);
  smoothLevel = Math.max(rms, smoothLevel * 0.9);
  $('#levelBar').style.width = Math.min(100, smoothLevel * 600) + '%';

  const ms = (c.length / TARGET_RATE) * 1000;
  if (rms > threshold()) {
    if (!speaking) { speaking = true; buf = preroll.slice(); bufLen = prerollLen; preroll = []; prerollLen = 0; setStatus('أستمع…'); }
    buf.push(c); bufLen += c.length; silenceMs = 0;
  } else if (speaking) {
    buf.push(c); bufLen += c.length; silenceMs += ms;
    const need = bufLen > 2.5 * TARGET_RATE ? 120 : SILENCE_MS;
    if (silenceMs >= need) flush();
  } else pushPreroll(c);
  if (speaking && bufLen >= MAX_UTTERANCE) flush();
}

function flush() {
  const speechMs = (bufLen / TARGET_RATE) * 1000 - silenceMs;
  const chunks = buf, total = bufLen;
  speaking = false; buf = []; bufLen = 0; silenceMs = 0;
  if (speechMs < MIN_SPEECH_MS) { setStatus('جاهز — تحدّث'); return; }
  const pcm = new Int16Array(total); let o = 0;
  for (const ch of chunks) for (let i = 0; i < ch.length; i++) {
    const v = Math.max(-1, Math.min(1, ch[i])); pcm[o++] = v < 0 ? v * 32768 : v * 32767;
  }
  enqueue(pcm);
}

// ================= Recognition queue =================
let queue = Promise.resolve(), pending = 0;
function enqueue(pcm) {
  pending++; setStatus('جارٍ التعرّف…');
  queue = queue.then(() => send(pcm)).finally(() => {
    pending--; if (listening && !speaking && pending === 0) setStatus('جاهز — تحدّث');
  });
}

async function send(pcm) {
  try {
    const data = await engine.recognize(pcm, { azkar, aliases, rescore: settings.rescore, rmin: settings.rmin, rmar: settings.rmar });
    $('#heard').textContent = data.text || '\u00a0';
    lastMiss = data.text && !data.matches.length ? data.text : null;
    $('#fixBtn').hidden = !lastMiss;
    for (const id of data.matches) increment(id);
  } catch (e) { console.error(e); setStatus(LOCAL ? 'خطأ في التعرّف' : 'خطأ في الاتصال بالخادم'); }
}
const setStatus = (t) => { $('#status').textContent = t; };

// ================= Mic start/stop =================
async function startListening() {
  if (!engineReady) return;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: false, autoGainControl: true } });
  } catch (e) { setStatus('تعذّر الوصول للميكروفون — اسمح بالإذن'); return; }
  ctx = new AudioContext();
  await ctx.audioWorklet.addModule('worklet.js');
  ctx.onstatechange = () => { if (listening && ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => {}); };
  const src = ctx.createMediaStreamSource(stream);
  node = new AudioWorkletNode(ctx, 'capture');
  node.port.onmessage = (e) => onChunk(e.data);
  const mute = ctx.createGain(); mute.gain.value = 0;
  src.connect(node); node.connect(mute); mute.connect(ctx.destination);
  listening = true; $('#micBtn').classList.add('on'); $('#micBtn').setAttribute('aria-label', 'إيقاف الاستماع');
  setStatus('جاهز — تحدّث');
  // Auto-stop: if no new dhikr is counted for IDLE_STOP_MS, turn the mic off (see checkIdle).
  lastCountAt = Date.now();
  clearInterval(idleTimer);
  idleTimer = setInterval(checkIdle, 1000);
  AzkarAwake.begin(settings.keepAwake);                  // foreground service + wake lock (+ keep screen on if the setting is ON)
}

// Turns the mic off when the total count hasn't grown for IDLE_STOP_MS. Waits while a recognition is still
// running, since it may still add a count. It is called from a timer, from every audio chunk and when the app
// comes back to the front, because timers can be slowed down by Android while the screen is off.
function checkIdle() {
  if (!listening || pending > 0) return;
  if (Date.now() - lastCountAt >= IDLE_STOP_MS) { stopListening(); setStatus('توقف الميكروفون تلقائياً'); }
}

function stopListening() {
  clearInterval(idleTimer); idleTimer = null;
  AzkarAwake.end();
  listening = false; speaking = false; buf = []; bufLen = 0; preroll = []; prerollLen = 0;
  if (stream) stream.getTracks().forEach((t) => t.stop());
  if (ctx) ctx.close();
  $('#micBtn').classList.remove('on'); $('#micBtn').setAttribute('aria-label', 'ابدأ الاستماع');
  $('#levelBar').style.width = '0'; setStatus('متوقف');
}
$('#micBtn').onclick = () => (listening ? stopListening() : startListening());
AzkarAwake.onStopRequested(() => { if (listening) { stopListening(); setStatus('أُوقف الميكروفون من الإشعار'); } });
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !listening) return;
  checkIdle();
  if (listening && ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
});

// ================= Init =================
async function start() {
  applyTheme(); syncSettingsUI(); route();
  const declined = await initBackup();
  if (!azkar.length) {                                   // first launch: start from the default list
    try { azkar = await defaultAzkar(); saveAzkar(); } catch (e) { /* offline server */ }
  }
  renderCards();
  backupReady = true;                                    // automatic backup starts only now (defaults never overwrite an old backup)
  if (!declined) touch();                                // if the user said no, the old file stays until they change something
  $('#micBtn').disabled = true; setStatus('جارٍ تحميل النموذج…');
  try { await engine.init(); engineReady = true; $('#micBtn').disabled = false; setStatus('متوقف'); }
  catch (e) { console.error(e); setStatus('تعذّر تحميل نموذج التعرّف'); }
}
start();
