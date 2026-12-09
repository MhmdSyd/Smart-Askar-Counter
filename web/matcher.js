/* Arabic normalisation + fuzzy matching. JavaScript twin of server/azkar.py
 * (same algorithm, same results — verified by mobile/tests against Python).
 * `azkar` = [{id, text, aliases?: [string]}] */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AzkarMatcher = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  const THRESHOLD = 0.8;
  const DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;

  const stripDiacritics = (t) => t.replace(DIACRITICS, '');

  function normalizeWords(text) {
    let t = stripDiacritics(text);
    t = t.replace(/[إأآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي');
    t = t.replace(/[^\u0621-\u064A\s]/g, ' ');
    return t.split(/\s+/).filter(Boolean);
  }

  /* Port of Python's difflib.SequenceMatcher(None, a, b).ratio() (no junk heuristics needed
   * for strings this short): 2 * matched / (len(a) + len(b)). */
  function ratio(aStr, bStr) {
    const a = Array.from(aStr), b = Array.from(bStr);
    const total = a.length + b.length;
    if (!total) return 1;
    const b2j = new Map();
    b.forEach((ch, j) => { if (!b2j.has(ch)) b2j.set(ch, []); b2j.get(ch).push(j); });

    function longest(alo, ahi, blo, bhi) {
      let besti = alo, bestj = blo, bestsize = 0, j2len = new Map();
      for (let i = alo; i < ahi; i++) {
        const next = new Map();
        for (const j of b2j.get(a[i]) || []) {
          if (j < blo) continue;
          if (j >= bhi) break;
          const k = (j2len.get(j - 1) || 0) + 1;
          next.set(j, k);
          if (k > bestsize) { besti = i - k + 1; bestj = j - k + 1; bestsize = k; }
        }
        j2len = next;
      }
      return [besti, bestj, bestsize];
    }
    function matched(alo, ahi, blo, bhi) {
      const [i, j, k] = longest(alo, ahi, blo, bhi);
      if (!k) return 0;
      return k + (alo < i && blo < j ? matched(alo, i, blo, j) : 0)
               + (i + k < ahi && j + k < bhi ? matched(i + k, ahi, j + k, bhi) : 0);
    }
    return (2 * matched(0, a.length, 0, b.length)) / total;
  }

  function entriesOf(azkar) {
    const out = [];
    for (const z of azkar) {
      for (const phrase of [z.text, ...(z.aliases || [])]) {
        const words = normalizeWords(phrase);
        if (words.length) out.push({ id: z.id, words, compact: words.join('') });
      }
    }
    return out;
  }

  function scoringVariants(azkar) {
    const out = {};
    for (const z of azkar) {
      const v = new Set([stripDiacritics(z.text), normalizeWords(z.text).join(' '), ...(z.aliases || [])]);
      out[z.id] = [...v].filter(Boolean).sort();
    }
    return out;
  }

  const windowSizes = (n) => (n >= 4 ? [n, n + 1, n - 1] : [n, n + 1]);

  function matchAzkar(text, azkar) {
    const words = normalizeWords(text), entries = entriesOf(azkar), found = [];
    let i = 0;
    while (i < words.length) {
      let best = null;
      for (const e of entries) {
        const n = e.words.length;
        for (const size of windowSizes(n)) {
          if (i + size > words.length) continue;
          const r = ratio(words.slice(i, i + size).join(''), e.compact);
          if (r >= THRESHOLD) {
            const score = r + 0.01 * n;
            if (!best || score > best.score) best = { score, id: e.id, size };
          }
        }
      }
      if (best) { found.push(best.id); i += best.size; } else i += 1;
    }
    return found;
  }

  return { THRESHOLD, stripDiacritics, normalizeWords, ratio, matchAzkar, scoringVariants };
});
