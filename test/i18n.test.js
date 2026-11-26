const { test } = require("node:test");
const assert = require("node:assert");
const { createTranslator } = require("../public/i18n");

const T = createTranslator({
  pairs: [["Settings", "設定"], ["Reset chat", "チャットをリセット"], ["Why:", "理由:"], ["Add holiday", "休業日を追加"], ["Needs you", "要対応"], ["It's fine", "大丈夫"]],
  patterns: [[/^(\d+) waiting for you$/, (_, n) => `${n}件が対応待ち`], [/^Moved (.+) to (.+)$/, (_, who, when) => `${who}さんを${when}に変更しました`]],
});

test("exact whole-phrase matches only; data that merely contains a UI word is left alone", () => {
  assert.equal(T.translate("Settings"), "設定");
  assert.equal(T.translate("Reset chat"), "チャットをリセット");
  assert.equal(T.translate("Settings for Aiko"), "Settings for Aiko");
  assert.equal(T.translate("Aiko Tanaka"), "Aiko Tanaka");
  assert.equal(T.translate("settings"), "settings", "case-sensitive: lowercase isn't the same phrase");
  assert.equal(T.translate(""), "");
  assert.equal(T.translate(null), null);
  assert.equal(T.translate(undefined), undefined);
});

test("whitespace is normalised for matching and preserved around the result", () => {
  assert.equal(T.translate("  Settings  "), "  設定  ");
  assert.equal(T.translate("\n      Reset\n   chat\n    "), "\n      チャットをリセット\n    ");
  assert.equal(T.translate("   "), "   ");
});

test("decorations (icons, plus signs, arrows, colons, ellipses) are kept; the words are translated", () => {
  assert.equal(T.translate("✓ Settings"), "✓ 設定");
  assert.equal(T.translate("⚠ Settings…"), "⚠ 設定…");
  assert.equal(T.translate("+ Add holiday"), "+ 休業日を追加");
  assert.equal(T.translate("Why:"), "理由:");
  assert.equal(T.translate("🧹 Reset chat"), "🧹 チャットをリセット");
  assert.equal(T.translate("Settings →"), "設定 →");
  assert.equal(T.translate("It's fine!"), "大丈夫!", "an apostrophe inside the phrase isn't an edge");
});

test("patterns translate dynamic wording, with captured parts passed through", () => {
  assert.equal(T.translate("3 waiting for you"), "3件が対応待ち");
  assert.equal(T.translate("✓ Moved Aiko to Fri, Dec 4"), "✓ AikoさんをFri, Dec 4に変更しました");
  assert.equal(T.translate("3 waiting for them"), "3 waiting for them");
});

test("has() says whether a string would change", () => {
  assert.equal(T.has("Settings"), true);
  assert.equal(T.has("Hello"), false);
});

test("an untranslated string comes back byte-for-byte identical (nothing is mangled by the edge handling)", () => {
  for (const s of ["  Hello, world!  ", "$4,095", "▲ $255 (6.64%) vs prev 30d", "12/7/2026", "— ", "…"]) assert.equal(T.translate(s), s);
});

test("Japanese dictionary: no duplicate or empty entries; core navigation is covered", () => {
  const ja = require("../public/i18n-ja");
  const seen = new Map();
  for (const [en, tr] of ja.pairs) {
    assert.ok(en && tr && tr.trim(), `empty entry for "${en}"`);
    const k = en.replace(/\s+/g, " ").trim();
    if (seen.has(k) && seen.get(k) !== tr) assert.fail(`"${k}" has conflicting translations`);
    seen.set(k, tr);
  }
  const T = createTranslator(ja);
  for (const w of ["Inbox", "Settings", "Calendar", "Knowledge Base", "Bentos", "Save", "Cancel"]) assert.ok(T.has(w), w);
  assert.equal(T.translate("3 waiting for you"), "3件が対応待ち");
});

test("Japanese: calendar overflow and KB hint wording", () => {
  const T = createTranslator(require("../public/i18n-ja"));
  assert.equal(T.translate("+2 more"), "ほか2件");
  assert.equal(T.translate("Recent messages (5)"), "最近のメッセージ(5)");
  assert.equal(T.translate("💡 You already answered this:"), "💡 すでに回答済みです:");
});
