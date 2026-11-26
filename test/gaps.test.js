const { test } = require("node:test");
const assert = require("node:assert");
const G = require("../gaps");

const t0 = new Date("2026-12-01T10:00:00Z");
const min = (n) => new Date(t0.getTime() + n * 60000);

test("similar questions are recognised, unrelated ones aren't", () => {
  assert.ok(G.similarity("Do you offer gluten free options?", "do you have gluten-free options") >= G.SAME_QUESTION);
  assert.ok(G.similarity("what are your prices for haircuts", "How much are haircut prices?") >= 0.4);
  assert.ok(G.similarity("Do you do bridal makeup?", "Where can I park?") < 0.2);
  assert.equal(G.similarity("", "hello"), 0);
});

test("recordGap folds repeats into one item and counts distinct askers", () => {
  let r = G.recordGap([], { question: "Do you offer gluten free options?", phone: "1", id: "g1", reason: "not in KB", now: t0 });
  assert.equal(r.created, true);
  r = G.recordGap(r.list, { question: "gluten free options?", phone: "2", id: "g2", now: min(5) });
  assert.equal(r.created, false);
  assert.equal(r.list.length, 1);
  assert.deepEqual([r.item.count, r.item.askers], [2, ["1", "2"]]);
  r = G.recordGap(r.list, { question: "do you do gluten free options", phone: "2", id: "g3", now: min(9) });
  assert.deepEqual([r.item.count, r.item.askers.length], [3, 2]);
  r = G.recordGap(r.list, { question: "Where can I park?", phone: "3", id: "g4", now: min(10) });
  assert.equal(r.created, true);
  assert.equal(r.list.length, 2);
});

test("normalizeGaps upgrades legacy items in place", () => {
  let n = 0;
  const legacy = [{ question: "Parking?", phone: "5", timestamp: "2026-11-01T00:00:00Z" }];
  const { list, changed } = G.normalizeGaps(legacy, () => "id" + ++n);
  assert.equal(changed, true);
  assert.deepEqual([list[0].id, list[0].count, list[0].askers, list[0].firstAt], ["id1", 1, ["5"], "2026-11-01T00:00:00Z"]);
  assert.equal(G.normalizeGaps(list, () => "x").changed, false);
});

test("rankGaps: more distinct askers first, then count, then recency", () => {
  const list = [
    { id: "a", askers: ["1"], count: 5, lastAt: "2026-12-01T00:00:00Z" },
    { id: "b", askers: ["1", "2", "3"], count: 3, lastAt: "2026-12-01T00:00:00Z" },
    { id: "c", askers: ["1"], count: 5, lastAt: "2026-12-02T00:00:00Z" },
    { id: "d", askers: ["1"], count: 1, lastAt: "2026-12-03T00:00:00Z" },
  ];
  assert.deepEqual(G.rankGaps(list).map((g) => g.id), ["b", "c", "a", "d"]);
});

test("ownerAnswerFor finds the owner's later reply, ignoring bot messages and earlier ones", () => {
  const gap = { askers: ["1", "2"], firstAt: "2026-12-01T10:00:00Z" };
  const chatLog = {
    "1": [
      { role: "assistant", content: "bot says hi", ts: "2026-12-01T10:01:00Z" },
      { role: "assistant", content: "old owner msg", ts: "2026-12-01T09:00:00Z", by: "owner" },
      { role: "assistant", content: "We have gluten-free bread, +$2.", ts: "2026-12-01T10:30:00Z", by: "owner" },
    ],
    "2": [{ role: "assistant", content: "Yes, GF bread is $2 extra", ts: "2026-12-01T11:00:00Z", by: "owner" }],
    "9": [{ role: "assistant", content: "unrelated", ts: "2026-12-01T12:00:00Z", by: "owner" }],
  };
  assert.equal(G.ownerAnswerFor(gap, chatLog), "Yes, GF bread is $2 extra");
  assert.equal(G.ownerAnswerFor({ askers: ["1"], firstAt: "2026-12-02T00:00:00Z" }, chatLog), null);
  assert.equal(G.ownerAnswerFor({ askers: [], phone: "9", firstAt: "2026-12-01T00:00:00Z" }, chatLog), "unrelated");
});

test("formatEntry and removeGap", () => {
  assert.equal(G.formatEntry(" Parking? ", " Free behind the shop. "), "**Q: Parking?**\nFree behind the shop.");
  const r = G.removeGap([{ id: "a" }, { id: "b" }], "a");
  assert.deepEqual([r.removed, r.list.map((g) => g.id)], [true, ["b"]]);
  assert.equal(G.removeGap([{ id: "a" }], "zz").removed, false);
});
