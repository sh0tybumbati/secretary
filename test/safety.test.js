const { test } = require("node:test");
const assert = require("node:assert");
const { createGuard, configFrom, DEFAULTS } = require("../safety");

const MIN = 60000;
const t0 = new Date("2026-12-01T10:00:00").getTime();
const cfg = { maxMessages: 5, windowMs: 5 * MIN, floodRepeats: 4, maxChars: 100, dailyCap: 0, enabled: true };

test("normal conversation passes untouched", () => {
  const g = createGuard();
  for (let i = 0; i < 4; i++) assert.deepEqual(g.check("1", "message " + i, t0 + i * 1000, cfg), { action: "allow", text: "message " + i });
});

test("a burst is throttled once (customer + owner told), then ignored quietly, then forgiven", () => {
  const g = createGuard();
  for (let i = 0; i < 5; i++) assert.equal(g.check("1", "msg " + i, t0 + i * 500, cfg).action, "allow");
  const v = g.check("1", "msg 5", t0 + 3000, cfg);
  assert.deepEqual([v.action, v.notifyCustomer, v.notifyOwner], ["throttle", true, true]);
  assert.match(v.reason, /more than 5 messages in 5 min/);
  const again = g.check("1", "msg 6", t0 + 4000, cfg);
  assert.deepEqual([again.action, again.notifyCustomer, again.notifyOwner], ["drop", undefined, undefined], "no repeated notices");
  assert.equal(g.check("1", "msg 7", t0 + 4 * MIN, cfg).action, "drop", "still cooling down");
  assert.equal(g.check("1", "hello again", t0 + 5 * MIN + 4000, cfg).action, "allow", "recovers after the window");
  assert.equal(g.check("2", "someone else", t0 + 4000, cfg).action, "allow", "other customers are unaffected");
});

test("repeating the same text is flood even at a low rate; punctuation and case don't dodge it", () => {
  const g = createGuard();
  assert.equal(g.check("1", "BUY NOW!!!", t0, cfg).action, "allow");
  assert.equal(g.check("1", "buy now", t0 + 1000, cfg).action, "allow");
  assert.equal(g.check("1", "Buy  now...", t0 + 2000, cfg).action, "allow");
  const v = g.check("1", "buy NOW", t0 + 3000, cfg);
  assert.equal(v.action, "throttle");
  assert.match(v.reason, /repeating/);
  assert.equal(createGuard().check("1", "ok", t0, cfg).action, "allow");
  const g2 = createGuard(); for (let i = 0; i < 8; i++) assert.equal(g2.check("1", "ok", t0 + i * 10 * MIN, cfg).action, "allow", "the same word spread over time is fine");
});

test("very long messages are shortened, not refused", () => {
  const v = createGuard().check("1", "x".repeat(500), t0, cfg);
  assert.equal(v.action, "truncate");
  assert.equal(v.text.length, 100 + " …[message shortened]".length);
  assert.ok(v.text.endsWith("…[message shortened]"));
});

test("blocked numbers are dropped before anything else, without counting against limits", () => {
  const g = createGuard();
  assert.equal(g.check("1", "hi", t0, cfg, { blocked: true }).action, "blocked");
  assert.equal(g.stats().blocked, 1);
  assert.equal(g.stats().repliesToday, 0);
});

test("daily AI budget: stops AI replies, alerts the owner once, resets tomorrow; 0 means unlimited", () => {
  const g = createGuard(); const c = { ...cfg, dailyCap: 3, maxMessages: 100 };
  for (let i = 0; i < 3; i++) assert.equal(g.check("p" + i, "hello", t0 + i, c).action, "allow");
  const v = g.check("p9", "hello", t0 + 10, c);
  assert.deepEqual([v.action, v.notifyOwner, v.notifyCustomer], ["capped", true, true]);
  assert.equal(g.check("p8", "hello", t0 + 20, c).notifyOwner, false, "owner alerted once per day");
  assert.equal(g.stats().capped, 2);
  const tomorrow = t0 + 24 * 60 * MIN;
  assert.equal(g.check("p9", "hello", tomorrow, c).action, "allow");
  assert.equal(g.stats().repliesToday, 1, "counters roll over at midnight");
  const g2 = createGuard(); for (let i = 0; i < 50; i++) assert.equal(g2.check("p" + i, "hi", t0 + i, { ...cfg, dailyCap: 0, maxMessages: 100 }).action, "allow");
});

test("switched off, nothing is blocked except by the block list", () => {
  const g = createGuard(); const off = { ...cfg, enabled: false };
  for (let i = 0; i < 30; i++) assert.equal(g.check("1", "spam", t0 + i, off).action, "allow");
  assert.equal(g.check("1", "spam", t0, off, { blocked: true }).action, "blocked");
});

test("configFrom clamps settings to sane ranges and falls back for junk", () => {
  assert.deepEqual(configFrom({}), { enabled: true, maxMessages: 15, windowMs: 5 * MIN, floodRepeats: 4, maxChars: 1500, dailyCap: 1000 });
  const c = configFrom({ SAFETY_ENABLED: "false", SAFETY_RATE_MAX: "1", SAFETY_RATE_WINDOW_MIN: "9999", SAFETY_MAX_CHARS: "5", SAFETY_DAILY_CAP: "-4" });
  assert.deepEqual([c.enabled, c.maxMessages, c.windowMs, c.maxChars, c.dailyCap], [false, 3, 120 * MIN, 100, 0]);
  const j = configFrom({ SAFETY_RATE_MAX: "abc", SAFETY_DAILY_CAP: "" });
  assert.deepEqual([j.maxMessages, j.dailyCap], [DEFAULTS.maxMessages, DEFAULTS.dailyCap]);
});
