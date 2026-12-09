const TARGET_RATE = 16000;
const MAX_UTTERANCE = 5.5 * TARGET_RATE;
const SILENCE_MS = 300;
const MIN_SPEECH_MS = 250;
const PREROLL = Math.round(0.3 * TARGET_RATE);
const $ = (s) => document.querySelector(s);

// ================= State =================
const DEFAULTS = { theme: 'auto', sens: 5, rescore: true, rmin: -2, rmar: 0.7, cols: 2, server: '' };
let settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem('azkar_settings') || '{}') };
let counts = JSON.parse(localStorage.getItem('azkar_counts') || '{}');
let azkar = [];
let lastMiss = null;

const api = (p) => (settings.server || '').replace(/\/+$/, '') + p;
const saveSettings = () => localStorage.setItem('azkar_settings', JSON.stringify(settings));
const saveCounts = () => localStorage.setItem('azkar_counts', JSON.stringify(counts));
const zname = (id) => (azkar.find((z) => z.id === id) || {}).text || id;

// ================= Theme =================
const mq = matchMedia('(prefers-color-scheme: light)');
function applyTheme() {
  const t = settings.theme === 'auto' ? (mq.matches ? 'light' : 'dark') : settings.theme;
  document.documentElement.dataset.theme = t;
}
mq.addEventListener('change', applyTheme);

// ================= Main: cards + total =================
function renderCards() {
  const wrap = $('#cards');
  wrap.className = 'cards cols-' + settings.cols;
  wrap.style.setProperty('--cols', settings.cols);
  wrap.innerHTML = '';
  if (!azkar.length) {
    wrap.innerHTML = '<div class="empty" style="grid-column:1/-1;text-align:center">تعذّر الاتصال بالخادم — اضبط العنوان من الإعدادات.</div>';
    updateTotal(); return;
  }
  for (const z of azkar) {
    const b = document.createElement('button');
    b.className = 'card'; b.id = 'card-' + z.id;
    b.innerHTML = `<span class="name"></span><span class="num"><b>0</b><small>/ ${z.target}</small></span><span class="bar2"><i></i></span>`;
    b.querySelector('.name').textContent = z.text;
    b.onclick = () => increment(z.id);
    wrap.appendChild(b);
    updateCard(z);
  }
  updateTotal();
}

function updateCard(z) {
  const el = $('#card-' + z.id); if (!el) return;
  const c = counts[z.id] || 0;
  el.querySelector('b').textContent = c;
  el.querySelector('.bar2 i').style.width = Math.min(100, (c / z.target) * 100) + '%';
  el.classList.toggle('done', c >= z.target);
  el.setAttribute('aria-label', `${z.text}، ${c} من ${z.target}`);
}

function updateTotal() {
  const sum = azkar.reduce((a, z) => a + (counts[z.id] || 0), 0);
  $('#total').textContent = sum.toLocaleString('en-US');
}

function increment(id) {
  const z = azkar.find((a) => a.id === id); if (!z) return;
  const before = counts[id] || 0;
  counts[id] = before + 1; saveCounts(); updateCard(z); updateTotal();
  const el = $('#card-' + id);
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
$('#fixBtn').onclick = () => {
  if (!lastMiss) return;
  openSheet('ما الذكر الذي قلته؟', (body) => {
    const p = document.createElement('div'); p.className = 'empty'; p.textContent = 'سمعتُ: ' + lastMiss;
    body.appendChild(p);
    for (const z of azkar) body.appendChild(optButton(z.text, '', async () => {
      await fetch(api('/api/alias'), { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: z.id, text: lastMiss }) });
      increment(z.id); lastMiss = null; $('#fixBtn').hidden = true; closeSheet();
    }));
  });
};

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
  for (const id of ['rmin', 'rmar']) $('#' + id).disabled = !settings.rescore;
}

function set(key, val) { settings[key] = val; saveSettings(); syncSettingsUI(); }

$('#segTheme').onclick = (e) => { const v = e.target.dataset.v; if (v) { set('theme', v); applyTheme(); } };
$('#segCols').onclick = (e) => { const v = e.target.dataset.v; if (v) { set('cols', +v); renderCards(); } };
$('#sens').oninput = (e) => set('sens', +e.target.value);
$('#rmin').oninput = (e) => set('rmin', +e.target.value);
$('#rmar').oninput = (e) => set('rmar', +e.target.value);
$('#server').onchange = (e) => { set('server', e.target.value.trim()); loadAzkar(); };
$('#serverTest').onclick = () => loadAzkar();
$('#swRescore').onclick = () => set('rescore', !settings.rescore);

$('#rowResetAll').onclick = () => {
  if (!confirm('تصفير جميع العدادات؟')) return;
  counts = {}; saveCounts(); azkar.forEach(updateCard); updateTotal();
};
$('#rowResetOne').onclick = () => openSheet('تصفير أي ذكر؟', (body) => {
  for (const z of azkar) body.appendChild(optButton(z.text, String(counts[z.id] || 0), () => {
    counts[z.id] = 0; saveCounts(); updateCard(z); updateTotal(); closeSheet();
  }));
});

async function loadAliases() {
  let data = {};
  try { data = await (await fetch(api('/api/aliases'))).json(); } catch (e) { /* server offline */ }
  $('#aliasCount').textContent = Object.values(data).reduce((a, l) => a + l.length, 0);
  return data;
}
$('#rowAliases').onclick = async () => {
  const render = async () => {
    const data = await loadAliases();
    openSheet('التصحيحات المتعلَّمة', (body) => {
      const items = Object.entries(data).flatMap(([id, l]) => l.map((t) => [id, t]));
      if (!items.length) { body.innerHTML = '<div class="empty">لا توجد تصحيحات بعد.</div>'; return; }
      for (const [id, t] of items) {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;gap:8px;align-items:center';
        const info = optButton(t, '→ ' + zname(id), () => {}); info.style.flex = '1'; info.style.cursor = 'default';
        const del = document.createElement('button');
        del.className = 'opt del'; del.textContent = 'حذف'; del.setAttribute('aria-label', 'حذف التصحيح ' + t);
        del.onclick = async () => {
          await fetch(api('/api/alias/delete'), { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id, text: t }) });
          render();
        };
        row.append(info, del); body.appendChild(row);
      }
    });
  };
  render();
};

// ================= Navigation (hash, so Android back works) =================
function route() {
  const s = location.hash === '#settings';
  $('#viewMain').hidden = s; $('#viewSettings').hidden = !s;
  if (s) { syncSettingsUI(); loadAliases(); }
  window.scrollTo(0, 0);
}
$('#openSettings').onclick = () => { location.hash = 'settings'; };
$('#backBtn').onclick = () => { location.hash = ''; };
addEventListener('hashchange', route);

// ================= Audio capture + VAD =================
let ctx, stream, node, listening = false;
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

// ================= Sending =================
let queue = Promise.resolve(), pending = 0;
function enqueue(pcm) {
  pending++; setStatus('جارٍ التعرّف…');
  queue = queue.then(() => send(pcm)).finally(() => {
    pending--; if (listening && !speaking && pending === 0) setStatus('جاهز — تحدّث');
  });
}

async function send(pcm) {
  const q = new URLSearchParams({ rescore: settings.rescore ? 1 : 0, rmin: settings.rmin, rmar: settings.rmar });
  try {
    const r = await fetch(api('/api/transcribe?' + q), { method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' }, body: pcm.buffer });
    const data = await r.json();
    $('#heard').textContent = data.text || '\u00a0';
    lastMiss = data.text && !data.matches.length ? data.text : null;
    $('#fixBtn').hidden = !lastMiss;
    for (const id of data.matches) increment(id);
  } catch (e) { console.error(e); setStatus('خطأ في الاتصال بالخادم'); }
}
const setStatus = (t) => { $('#status').textContent = t; };

// ================= Mic start/stop =================
async function startListening() {
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: false, autoGainControl: true } });
  } catch (e) { setStatus('تعذّر الوصول للميكروفون — اسمح بالإذن'); return; }
  ctx = new AudioContext();
  await ctx.audioWorklet.addModule('worklet.js');
  const src = ctx.createMediaStreamSource(stream);
  node = new AudioWorkletNode(ctx, 'capture');
  node.port.onmessage = (e) => onChunk(e.data);
  const mute = ctx.createGain(); mute.gain.value = 0;
  src.connect(node); node.connect(mute); mute.connect(ctx.destination);
  listening = true; $('#micBtn').classList.add('on'); $('#micBtn').setAttribute('aria-label', 'إيقاف الاستماع');
  setStatus('جاهز — تحدّث');
}

function stopListening() {
  listening = false; speaking = false; buf = []; bufLen = 0; preroll = []; prerollLen = 0;
  if (stream) stream.getTracks().forEach((t) => t.stop());
  if (ctx) ctx.close();
  $('#micBtn').classList.remove('on'); $('#micBtn').setAttribute('aria-label', 'ابدأ الاستماع');
  $('#levelBar').style.width = '0'; setStatus('متوقف');
}
$('#micBtn').onclick = () => (listening ? stopListening() : startListening());

// ================= Load the azkar list (cached for offline start) =================
async function loadAzkar() {
  let ok = true;
  try {
    const r = await fetch(api('/api/azkar'));
    azkar = await r.json();
    localStorage.setItem('azkar_list', JSON.stringify(azkar));
  } catch (e) {
    ok = false;
    azkar = JSON.parse(localStorage.getItem('azkar_list') || '[]');
  }
  $('#serverStatus').textContent = ok ? 'متصل ✓' : 'تعذّر الاتصال';
  renderCards();
}

// ================= Init =================
applyTheme(); syncSettingsUI(); route();
loadAzkar();
