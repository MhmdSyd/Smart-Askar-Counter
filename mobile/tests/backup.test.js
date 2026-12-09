// Backup snapshot format + validation (web/backup.js). Run with:  node --test tests/backup.test.js
const test = require('node:test');
const assert = require('node:assert');
const B = require('../../web/backup.js');

const state = () => ({
  azkar: [{ id: 'a', text: 'سبحان الله', target: 33 }, { id: 'c_1', text: 'ذكر مضاف', target: 10 }],
  counts: { a: 12, c_1: 3 },
  aliases: { a: ['سبحان الله'] },
  settings: { theme: 'dark', cols: 3, sens: 7 },
});

test('snapshot round-trips', () => {
  const p = B.parseSnapshot(JSON.stringify(B.buildSnapshot(state())));
  assert.deepStrictEqual(p.azkar, state().azkar);
  assert.deepStrictEqual(p.counts, state().counts);
  assert.deepStrictEqual(p.aliases, state().aliases);
  assert.strictEqual(p.settings.theme, 'dark');
  assert.deepStrictEqual(B.summary(p), { azkar: 2, total: 15 });
});

test('BOM and surrounding whitespace are accepted', () => {
  const p = B.parseSnapshot('﻿  ' + JSON.stringify(B.buildSnapshot(state())) + '\n');
  assert.strictEqual(p.azkar.length, 2);
});

test('rejects things that are not backups', () => {
  for (const bad of ['', 'not json', '[]', '{}', '{"format":"other"}', JSON.stringify({ format: B.FORMAT }),
                     JSON.stringify({ format: B.FORMAT, azkar: [] }), JSON.stringify({ format: B.FORMAT, azkar: [{ id: 1 }] })]) {
    assert.throws(() => B.parseSnapshot(bad), (e) => typeof e.userMessage === 'string' && e.userMessage.length > 0, bad);
  }
});

test('cleans bad entries instead of trusting them', () => {
  const p = B.parseSnapshot(JSON.stringify({
    format: B.FORMAT,
    azkar: [{ id: 'a', text: ' س ', target: 'x' }, { id: 'a', text: 'dup', target: 5 }, { id: 'b', text: 'ب', target: -4 }, null, { text: 'no id' }],
    counts: { a: '5', b: -1, ghost: 9, c: 'abc' },
    aliases: { a: ['x', 'x', '', 3], ghost: ['y'], b: 'nope' },
    settings: 'bad',
  }));
  assert.deepStrictEqual(p.azkar, [{ id: 'a', text: 'س', target: 33 }, { id: 'b', text: 'ب', target: 1 }]);
  assert.deepStrictEqual(p.counts, { a: 5 });
  assert.deepStrictEqual(p.aliases, { a: ['x'] });
  assert.deepStrictEqual(p.settings, {});
});
