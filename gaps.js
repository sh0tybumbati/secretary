// ── Knowledge-base gap finder ─────────────────────────────────────────────────
// Pure helpers (no I/O). A "gap" is something customers asked that the bot could
// not answer from the knowledge base. Gaps are de-duplicated (same question from
// several customers becomes one item with a count), ranked by how many people
// asked, and can be turned into a KB entry — ideally from the answer the owner
// already gave the customer.

const STOP = new Set("a an the is are was were be do does did can could would will you your we our i me my to of in on at for and or but if it its this that these those with about what whats how when where who which there any have has get got please hi hello hey just".split(" "));

function tokens(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9À-￿\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !STOP.has(w))
    .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w)); // crude plural folding
}

// Jaccard overlap of meaningful words, 0..1.
function similarity(a, b) {
  const A = new Set(tokens(a)), B = new Set(tokens(b));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}

const SAME_QUESTION = 0.6;

// Add a gap or fold it into a matching open one. Returns { list, item, created }.
function recordGap(list, { question, reason, phone, id, now = new Date() }) {
  const iso = now.toISOString();
  const q = String(question || "").trim();
  const match = list.find((g) => similarity(g.question, q) >= SAME_QUESTION);
  if (match) {
    const askers = match.askers && match.askers.length ? match.askers : [match.phone].filter(Boolean);
    const item = {
      ...match,
      count: (match.count || 1) + 1,
      askers: phone && !askers.includes(phone) ? [...askers, phone] : askers,
      lastAt: iso,
    };
    return { list: list.map((g) => (g === match ? item : g)), item, created: false };
  }
  const item = {
    id, question: q, reason: reason || "", phone: phone || "",
    askers: phone ? [phone] : [], count: 1,
    firstAt: iso, lastAt: iso, timestamp: iso,
  };
  return { list: [...list, item], item, created: true };
}

// Older stored items had no id/count/askers; fill them in without losing data.
function normalizeGaps(list, makeId) {
  let changed = false;
  const out = list.map((g) => {
    if (g.id && g.askers && g.count) return g;
    changed = true;
    const ts = g.timestamp || new Date().toISOString();
    return { ...g, id: g.id || makeId(), count: g.count || 1, askers: g.askers || (g.phone ? [g.phone] : []), firstAt: g.firstAt || ts, lastAt: g.lastAt || ts, timestamp: ts };
  });
  return { list: out, changed };
}

// Most-asked first (distinct customers, then total asks), then most recent.
function rankGaps(list) {
  return [...list].sort((a, b) =>
    (b.askers?.length || 1) - (a.askers?.length || 1) ||
    (b.count || 1) - (a.count || 1) ||
    Date.parse(b.lastAt || 0) - Date.parse(a.lastAt || 0));
}

// The owner's own reply to one of the askers, sent after the question first came in.
// chatLog: { phone: [{ role, content, ts, by? }] }. Returns the text or null.
function ownerAnswerFor(gap, chatLog) {
  const since = Date.parse(gap.firstAt || gap.timestamp || 0);
  let best = null;
  for (const phone of gap.askers && gap.askers.length ? gap.askers : [gap.phone]) {
    for (const m of chatLog[phone] || []) {
      if (m.by === "owner" && m.content && Date.parse(m.ts) >= since) {
        if (!best || Date.parse(m.ts) > Date.parse(best.ts)) best = m;   // latest reply wins
      }
    }
  }
  return best ? best.content.trim() : null;
}

// KB entries use the same "**Q: …**\nanswer" shape the pending-question flow always used.
function formatEntry(question, answer) {
  return `**Q: ${String(question).trim()}**\n${String(answer).trim()}`;
}

function removeGap(list, id) {
  const next = list.filter((g) => g.id !== id);
  return { list: next, removed: next.length !== list.length };
}

module.exports = { similarity, recordGap, normalizeGaps, rankGaps, ownerAnswerFor, formatEntry, removeGap, SAME_QUESTION };
