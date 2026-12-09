/* Speech engines. Both expose:
 *   init(onStatus?)                         -> Promise (ready)
 *   recognize(pcmInt16, {azkar, aliases, rescore, rmin, rmar}) -> {text, matches, rescued}
 *
 *  - LocalEngine : runs the Moonshine ONNX model on the device (onnxruntime-web, WASM). Fully offline.
 *  - RemoteEngine: sends the audio to the FastAPI server (web version).
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AzkarEngine = api;
})(typeof self !== 'undefined' ? self : globalThis, function (root) {
  const M = typeof require === 'function' && typeof module === 'object' ? require('./matcher.js') : root.AzkarMatcher;
  const SR = 16000, MAX_SEC = 7, BOS = 1, EOS = 2, RESCORE_MAX_SEC = 3.5;

  /* Port of Recognizer.prepare_audio (server/asr.py). Throws when there is no speech. */
  function prepareAudio(f32) {
    if (!f32.length) throw new Error('Empty audio');
    let sq = 0, peak0 = 0;
    for (let i = 0; i < f32.length; i++) { sq += f32[i] * f32[i]; peak0 = Math.max(peak0, Math.abs(f32[i])); }
    if (Math.sqrt(sq / f32.length) < 0.003) throw new Error('Audio is too quiet or silent');
    const thr = Math.max(0.003, peak0 * 0.04);
    let first = -1, last = -1;
    for (let i = 0; i < f32.length; i++) if (Math.abs(f32[i]) > thr) { if (first < 0) first = i; last = i; }
    if (first < 0) throw new Error('No speech detected');
    let a = f32.slice(Math.max(0, first - 3200), Math.min(f32.length, last + 4800));
    a = a.slice(0, MAX_SEC * SR);
    let peak = 0;
    for (let i = 0; i < a.length; i++) peak = Math.max(peak, Math.abs(a[i]));
    if (peak > 0) { const g = Math.min(0.9 / peak, 20); for (let i = 0; i < a.length; i++) a[i] *= g; }
    const rem = a.length % 80;
    if (rem) { const p = new Float32Array(a.length + 80 - rem); p.set(a); a = p; }
    return a;
  }

  /* ---------------- Remote (server) ---------------- */
  class RemoteEngine {
    constructor({ getBase } = {}) { this.getBase = getBase || (() => ''); }
    async init() {}
    async recognize(pcm, ctx) {
      const azkar = ctx.azkar.map((z) => ({ id: z.id, text: z.text, aliases: (ctx.aliases || {})[z.id] || [] }));
      const meta = new TextEncoder().encode(JSON.stringify({ azkar }));
      const head = new Uint8Array(4);
      new DataView(head.buffer).setUint32(0, meta.length);
      const q = new URLSearchParams({ rescore: ctx.rescore ? 1 : 0, rmin: ctx.rmin, rmar: ctx.rmar });
      const base = this.getBase().replace(/\/+$/, '');
      const r = await fetch(`${base}/api/transcribe?${q}`, {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream' },
        body: new Blob([head, meta, pcm]),
      });
      if (!r.ok) throw new Error('server ' + r.status);
      return r.json();
    }
  }

  /* ---------------- Local (on-device) ---------------- */
  class LocalEngine {
    /* opts (all optional; used by the tests): ort, Tokenizer, modelBase, wasmDir,
     *   fetchBuffer(url), fetchJson(url), configureOrt(ort, attempt), attempts */
    constructor(opts = {}) { this.o = opts; this.ready = null; this.chain = Promise.resolve(); }

    init(onStatus) {
      if (!this.ready) this.ready = this._load(onStatus || (() => {}));
      return this.ready;
    }

    async _load(status) {
      const ort = this.o.ort || root.ort;
      const Tok = this.o.Tokenizer || (root.AzkarTokenizer && root.AzkarTokenizer.Tokenizer);
      const base = this.o.modelBase || 'models/moonshine-ar/';
      const getBuf = this.o.fetchBuffer || (async (u) => new Uint8Array(await (await okFetch(u)).arrayBuffer()));
      const getJson = this.o.fetchJson || (async (u) => (await okFetch(u)).json());
      status('loading');
      const [encBuf, decBuf, tokJson] = await Promise.all([
        getBuf(base + 'encoder_q8.onnx'), getBuf(base + 'decoder_q8.onnx'), getJson(base + 'tokenizer.json')]);
      this.tok = new Tok(tokJson, {});
      this.ort = ort;

      // Try the fastest configuration first, then progressively safer ones.
      const attempts = this.o.attempts || [{ proxy: true, blob: true }, { proxy: false, blob: true }, { proxy: false, blob: false }];
      let lastErr;
      for (const a of attempts) {
        try {
          await this._configure(ort, a);
          this.enc = await ort.InferenceSession.create(encBuf, { executionProviders: ['wasm'] });
          this.dec = await ort.InferenceSession.create(decBuf, { executionProviders: ['wasm'] });
          status('ready');
          return;
        } catch (e) { lastErr = e; console.warn('ONNX init attempt failed', a, e); }
      }
      throw lastErr;
    }

    async _configure(ort, a) {
      if (this.o.configureOrt) return this.o.configureOrt(ort, a);
      const dir = this.o.wasmDir || 'vendor/';
      ort.env.wasm.proxy = a.proxy;
      if (!a.blob) { ort.env.wasm.wasmPaths = dir; return; }
      // Blob URLs sidestep wrong MIME types for .mjs/.wasm served by the Android WebView.
      if (!this._blobs) {
        const [mjs, wasm] = await Promise.all([
          okFetch(dir + 'ort-wasm-simd-threaded.mjs').then((r) => r.text()),
          okFetch(dir + 'ort-wasm-simd-threaded.wasm').then((r) => r.arrayBuffer())]);
        this._blobs = {
          mjs: URL.createObjectURL(new Blob([mjs], { type: 'text/javascript' })),
          wasm: URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' })),
        };
      }
      ort.env.wasm.wasmPaths = this._blobs;
    }

    recognize(pcm, ctx) {
      const run = () => this._recognize(pcm, ctx);
      this.chain = this.chain.then(run, run);
      return this.chain;
    }

    async _recognize(pcm, ctx) {
      await this.init();
      const empty = { text: '', matches: [], rescued: false };
      const f = new Float32Array(pcm.length);
      for (let i = 0; i < pcm.length; i++) f[i] = pcm[i] / 32768;
      let audio;
      try { audio = prepareAudio(f); } catch (e) { return empty; }
      const duration = audio.length / SR;

      const encOut = await this.enc.run({ input_values: new this.ort.Tensor('float32', audio, [1, audio.length]) });
      const h = encOut.hidden_states || Object.values(encOut)[0];
      const hidden = { data: Float32Array.from(h.data), dims: [...h.dims] };

      const text = await this._greedy(hidden, duration);
      const azkar = (ctx.azkar || []).map((z) => ({ id: z.id, text: z.text, aliases: (ctx.aliases || {})[z.id] || [] }));
      let matches = M.matchAzkar(text, azkar), rescued = false;

      if (!matches.length && ctx.rescore && azkar.length >= 2 && duration <= RESCORE_MAX_SEC) {
        try {
          const scores = await this._score(hidden, M.scoringVariants(azkar));
          const ranked = Object.entries(scores).sort((x, y) => y[1] - x[1]);
          if (ranked[0][1] >= ctx.rmin && ranked[0][1] - ranked[1][1] >= ctx.rmar) { matches = [ranked[0][0]]; rescued = true; }
        } catch (e) { console.warn('rescoring failed', e); }
      }
      return { text, matches, rescued };
    }

    async _logits(hidden, prefix) {
      const out = await this.dec.run({
        input_ids: new this.ort.Tensor('int64', BigInt64Array.from(prefix, (x) => BigInt(x)), [1, prefix.length]),
        // fresh copy every call: ORT's worker may take ownership of the buffer
        encoder_hidden_states: new this.ort.Tensor('float32', hidden.data.slice(), hidden.dims),
      });
      const l = out.logits || Object.values(out)[0];
      const V = l.dims[l.dims.length - 1];
      return l.data.length === V ? l.data : l.data.subarray(l.data.length - V);
    }

    async _greedy(hidden, duration) {
      const tokens = [BOS];
      const steps = Math.floor(duration * 6.5) + 2;
      for (let s = 0; s < steps; s++) {
        const l = await this._logits(hidden, tokens);
        let best = 0;
        for (let i = 1; i < l.length; i++) if (l[i] > l[best]) best = i;
        if (best === EOS) break;
        tokens.push(best);
      }
      return this.tok.decode(tokens.slice(1), { skip_special_tokens: true }).trim();
    }

    /* Closed-vocabulary rescoring: mean log-prob per token of each candidate zikr. */
    async _score(hidden, variants) {
      const cache = new Map();
      const logprobs = async (prefix) => {
        const key = prefix.join(',');
        if (!cache.has(key)) {
          const l = await this._logits(hidden, prefix);
          let m = -Infinity;
          for (let i = 0; i < l.length; i++) if (l[i] > m) m = l[i];
          let sum = 0;
          for (let i = 0; i < l.length; i++) sum += Math.exp(l[i] - m);
          cache.set(key, { l: Float32Array.from(l), lse: m + Math.log(sum) });
        }
        return cache.get(key);
      };
      const out = {};
      for (const [id, texts] of Object.entries(variants)) {
        let best = -Infinity;
        for (const t of texts) {
          const ids = Array.from(this.tok.encode(t, { add_special_tokens: false }).ids, Number);
          if (!ids.length) continue;
          const prefix = [BOS];
          let total = 0;
          for (const tok of [...ids, EOS]) {
            const { l, lse } = await logprobs(prefix);
            total += l[tok] - lse;
            prefix.push(tok);
          }
          best = Math.max(best, total / (ids.length + 1));
        }
        out[id] = best;
      }
      return out;
    }
  }

  async function okFetch(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
    return r;
  }

  return { prepareAudio, RemoteEngine, LocalEngine, RESCORE_MAX_SEC };
});
