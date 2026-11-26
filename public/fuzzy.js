// Tiny fuzzy matcher for the command palette. Loaded by the dashboard as a plain <script>
// and require()'d by the tests (UMD-style export at the bottom).
//   score(query, text) → { score, marks } — score 0 means "no match"; marks are [start, end)
//   ranges of `text` to highlight. Every whitespace-separated token in the query must match.
(function () {
  const norm = (s) => String(s || "").toLowerCase();

  function scoreToken(tok, text) {
    const i = text.indexOf(tok);
    if (i >= 0) {
      const atStart = i === 0, atWord = i === 0 || /[\s\-_/·.,:(]/.test(text[i - 1]);
      const wholeWord = atWord && (i + tok.length === text.length || /[\s\-_/·.,:)]/.test(text[i + tok.length]));
      const base = wholeWord ? 100 : atWord ? 80 : 45;
      return { score: base + (atStart ? 15 : 0) - Math.min(i, 30) * 0.3, marks: [[i, i + tok.length]] };
    }
    // Loose fallback: the letters appear in order ("bkng" → "booking"). Only for longer tokens, and weak.
    if (tok.length >= 3) {
      let p = 0; const marks = [];
      for (const ch of tok) {
        const j = text.indexOf(ch, p);
        if (j < 0) return null;
        marks.push([j, j + 1]); p = j + 1;
      }
      // ...and reasonably close together, so scattered letters don't count ("sett" ≠ "reSET chaT").
      if (marks[marks.length - 1][1] - marks[0][0] > 2 * tok.length - 1) return null;
      return { score: 12, marks };
    }
    return null;
  }

  function score(query, text) {
    const q = norm(query).trim();
    const t = norm(text);
    if (!q) return { score: 1, marks: [] };
    let total = 0; const marks = [];
    for (const tok of q.split(/\s+/)) {
      const r = scoreToken(tok, t);
      if (!r) return { score: 0, marks: [] };
      total += r.score; marks.push(...r.marks);
    }
    return { score: total - t.length * 0.05, marks };
  }

  // Merge touching/overlapping ranges so highlighting renders cleanly.
  function mergeMarks(marks) {
    const out = [];
    for (const [s, e] of [...marks].sort((a, b) => a[0] - b[0])) {
      if (out.length && s <= out[out.length - 1][1]) out[out.length - 1][1] = Math.max(out[out.length - 1][1], e);
      else out.push([s, e]);
    }
    return out;
  }

  // items: anything; getText(item) → the string(s) to match (array = title first, extras weaker).
  function rank(query, items, getText) {
    const res = [];
    for (const item of items) {
      const texts = [].concat(getText(item));
      let best = null;
      texts.forEach((t, idx) => {
        const r = score(query, t);
        if (r.score > 0) {
          const s = r.score * (idx === 0 ? 1 : 0.6);
          if (!best || s > best.score) best = { item, score: s, marks: idx === 0 ? mergeMarks(r.marks) : [], via: idx };
        }
      });
      if (best) res.push(best);
    }
    return res.sort((a, b) => b.score - a.score);
  }

  const api = { score, rank, mergeMarks };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else window.Fuzzy = api;
})();
