const { test } = require("node:test");
const assert = require("node:assert");
const T = require("../takeover");

const t0 = new Date("2026-12-01T10:00:00Z");
const at = (h) => new Date(t0.getTime() + h * 3600000);

test("start / stop / restart keep one entry per customer", () => {
  let l = T.start([], "1", t0);
  l = T.start(l, "2", t0);
  assert.deepEqual(l.map((t) => t.phone), ["1", "2"]);
  l = T.start(l, "1", at(5));
  assert.equal(l.length, 2);
  assert.equal(l.find((t) => t.phone === "1").since, at(5).toISOString(), "re-taking over restarts the clock");
  assert.deepEqual(T.stop(l, "1").map((t) => t.phone), ["2"]);
  assert.deepEqual(T.stop(l, "nobody").length, 2);
});

test("find: active until the auto-resume window passes, with the resume time", () => {
  const l = T.start([], "1", t0);
  const a = T.find(l, "1", at(11.9).getTime(), 12);
  assert.equal(a.resumesAt, at(12).toISOString());
  assert.equal(T.find(l, "1", at(12).getTime(), 12), null);
  assert.equal(T.find(l, "1", at(30).getTime(), 12), null);
  assert.equal(T.find(l, "2", at(1).getTime(), 12), null);
  assert.ok(T.find(l, "1", at(23).getTime(), 24), "window is configurable");
});

test("touch (owner replied) pushes the resume time back, only for that customer", () => {
  let l = T.start(T.start([], "1", t0), "2", t0);
  l = T.touch(l, "1", at(10));
  assert.ok(T.find(l, "1", at(21).getTime(), 12), "still active 11h after the owner's last reply");
  assert.equal(T.find(l, "2", at(13).getTime(), 12), null, "the other takeover lapsed on schedule");
  assert.deepEqual(T.touch(l, "zzz", at(10)), l);
});

test("prune removes only lapsed takeovers", () => {
  let l = T.start([], "old", t0);
  l = T.start(l, "new", at(10));
  assert.deepEqual(T.prune(l, at(13).getTime(), 12).map((t) => t.phone), ["new"]);
});

test("hoursSetting falls back to the default for junk", () => {
  assert.equal(T.hoursSetting("6"), 6);
  assert.equal(T.hoursSetting("1.5"), 1.5);
  for (const bad of [undefined, "", "abc", "0", "-3", "99999"]) assert.equal(T.hoursSetting(bad), T.DEFAULT_HOURS);
});
