// Verifies the JavaScript implementation against the Python one and against synthetic ONNX models.
// Run:  npm test   (from mobile/)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const FIX = path.join(__dirname, 'fixtures');
const read = (n) => JSON.parse(fs.readFileSync(path.join(FIX, n), 'utf8'));
const M = require('../../web/matcher.js');
const E = require('../../web/engine.js');

test('difflib ratio parity with Python', () => {
  for (const [a, b, expected] of read('matcher.json').ratios)
    assert.ok(Math.abs(M.ratio(a, b) - expected) < 1e-12, `${a} | ${b}`);
});

test('azkar matching parity with Python (default, custom and alias lists)', () => {
  const { cases } = read('matcher.json');
  for (const c of cases) assert.deepEqual(M.matchAzkar(c.text, c.azkar), c.expected, c.text);
  assert.ok(cases.length > 600);
});

test('scoring variants parity with Python', () => {
  const { variants } = read('matcher.json');
  const azkar = JSON.parse(fs.readFileSync(path.join(__dirname, '../../web/azkar.json'), 'utf8'))
    .map((z) => ({ ...z, aliases: z.id === 'istighfar' ? ['كلام غير مفهوم'] : [] }));
  const got = M.scoringVariants(azkar);
  for (const id of Object.keys(variants)) assert.deepEqual([...got[id]].sort(), [...variants[id]].sort(), id);
});

test('audio preparation parity with Python', () => {
  const a = read('audio.json');
  const bytes = Buffer.from(a.pcm, 'base64');
  const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2);
  const f = Float32Array.from(pcm, (x) => x / 32768);
  const out = E.prepareAudio(f);
  assert.equal(out.length, a.length);
  let sum = 0; for (const v of out) sum += Math.abs(v);
  assert.ok(Math.abs(sum - a.abs_sum) / a.abs_sum < 1e-4);
  a.samples.forEach((v, i) => assert.ok(Math.abs(out[i * 499] - v) < 1e-4));
  assert.throws(() => E.prepareAudio(new Float32Array(16000)));            // silence
});

test('tokenizer library: ids and decoding match Python', async () => {
  const { Tokenizer } = await import('@huggingface/tokenizers');
  const cases = read('tokenizers.json');
  for (const kind of ['metaspace', 'bytelevel']) {
    const tok = new Tokenizer(read(`tok_${kind}.json`), {});
    for (const c of cases[kind]) {
      const ids = Array.from(tok.encode(c.text, { add_special_tokens: false }).ids, Number);
      assert.deepEqual(ids, c.ids, `${kind} encode: ${c.text}`);
      assert.equal(tok.decode(c.ids, { skip_special_tokens: true }), c.decoded, `${kind} decode: ${c.text}`);
    }
  }
});

// ---------- the on-device engine, driven through real onnxruntime ----------
async function makeEngine(decoderFile) {
  const ort = require('onnxruntime-web');
  const { Tokenizer } = await import('@huggingface/tokenizers');
  const dir = path.join(FIX, 'engine');
  const files = { 'encoder_q8.onnx': 'encoder_q8.onnx', 'decoder_q8.onnx': decoderFile, 'tokenizer.json': 'tokenizer.json' };
  const pick = (u) => path.join(dir, files[path.basename(u)]);
  return new E.LocalEngine({
    ort, Tokenizer, attempts: [{}], configureOrt: () => {},
    fetchBuffer: async (u) => new Uint8Array(fs.readFileSync(pick(u))),
    fetchJson: async (u) => JSON.parse(fs.readFileSync(pick(u), 'utf8')),
  });
}
const DEFAULT = JSON.parse(fs.readFileSync(path.join(__dirname, '../../web/azkar.json'), 'utf8'));
const tone = (sec = 1, amp = 0.3) => Int16Array.from({ length: 16000 * sec }, (_, i) => Math.sin(i / 7) * amp * 32767);
const opts = (extra = {}) => ({ azkar: DEFAULT, aliases: {}, rescore: true, rmin: -2, rmar: 0.7, ...extra });

test('engine: greedy decoding + matching', async () => {
  const eng = await makeEngine('decoder_q8.onnx');
  await eng.init();
  const r = await eng.recognize(tone(), opts());
  assert.equal(r.text, 'سبحان الله');
  assert.deepEqual(r.matches, ['subhanallah']);
  assert.equal(r.rescued, false);
});

test('engine: a removed zikr is no longer counted; a custom one is', async () => {
  const eng = await makeEngine('decoder_q8.onnx');
  const without = DEFAULT.filter((z) => z.id !== 'subhanallah');
  assert.deepEqual((await eng.recognize(tone(), opts({ azkar: without, rescore: false }))).matches, []);
  const custom = [...without, { id: 'c_1', text: 'سبحان الله', target: 5 }];
  assert.deepEqual((await eng.recognize(tone(), opts({ azkar: custom }))).matches, ['c_1']);
});

test('engine: silence returns nothing', async () => {
  const eng = await makeEngine('decoder_q8.onnx');
  const r = await eng.recognize(new Int16Array(16000), opts());
  assert.deepEqual(r, { text: '', matches: [], rescued: false });
});

test('engine: rescoring rescues a mis-heard zikr (and respects the switch + thresholds)', async () => {
  const eng = await makeEngine('decoder_rescue.onnx');
  const on = await eng.recognize(tone(), opts());
  assert.equal(on.text, read('engine.json').garbage);
  assert.deepEqual(on.matches, ['subhanallah']);
  assert.equal(on.rescued, true);
  assert.deepEqual((await eng.recognize(tone(), opts({ rescore: false }))).matches, []);
  assert.deepEqual((await eng.recognize(tone(), opts({ rmin: -0.05 }))).matches, []);   // too strict
  assert.deepEqual((await eng.recognize(tone(), opts({ rmar: 50 }))).matches, []);      // margin too big
});

test('engine: audio longer than 7 s is capped, not rejected', async () => {
  const eng = await makeEngine('decoder_q8.onnx');
  const r = await eng.recognize(tone(9), opts());
  assert.deepEqual(r.matches, ['subhanallah']);
});
