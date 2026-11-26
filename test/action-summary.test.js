const { test } = require("node:test");
const assert = require("node:assert");
const { summarizeAction: s, summarizeActions } = require("../action-summary");

test("booking, failures and pending", () => {
  assert.deepEqual(
    [s({ name: "book_appointment", args: {}, result: { booked: true, appointment: { service: "Haircut", date: "2026-12-02", time: "13:30", status: "booked" } } })].map((x) => [x.icon, x.text, x.tone])[0],
    ["✅", "Booked Haircut · Dec 2 1:30 PM", "ok"]);
  assert.match(s({ name: "book_appointment", args: {}, result: { booked: true, appointment: { service: "Color", date: "2026-12-02", time: "09:00", status: "pending" } } }).text, /\(pending\)/);
  const bad = s({ name: "book_appointment", args: {}, result: { error: "That slot is not available" } });
  assert.deepEqual([bad.icon, bad.tone], ["❌", "err"]);
  assert.match(bad.text, /not available/);
});

test("customer lookups and offers", () => {
  assert.equal(s({ name: "offer_time_slots", args: { date: "2026-12-08" }, result: { offered: true, date: "2026-12-08", slots: [1, 2, 3] } }).text, "Offered 3 times on Dec 8");
  assert.equal(s({ name: "offer_time_slots", args: { date: "2026-12-13" }, result: { offered: false, closed: true, reason: "closed on Sundays" } }).tone, "warn");
  assert.equal(s({ name: "offer_choices", args: {}, result: { offered: true, options: ["Haircut", "Color"] } }).text, "Offered options: Haircut, Color");
  assert.equal(s({ name: "check_availability", args: { date: "2026-12-08" }, result: { slots: [{}] } }).text, "Checked Dec 8 — 1 open slot");
  assert.equal(s({ name: "lookup_appointment", args: {}, result: { appointments: [] } }).text, "Looked up bookings (0)");
});

test("escalations distinguish complaints from knowledge gaps", () => {
  assert.match(s({ name: "escalate_to_human", args: { reason: "Charged twice", kind: "complaint" }, result: { escalated: true } }).text, /^Escalated to you — Charged twice$/);
  assert.match(s({ name: "escalate_to_human", args: { reason: "Not in KB", kind: "unknown" }, result: { escalated: true } }).text, /knowledge gap/);
  assert.equal(s({ name: "escalate_to_human", args: { reason: "x" }, result: {} }).tone, "warn");
});

test("owner actions, including closure conflicts", () => {
  assert.equal(s({ name: "add_bento", args: { title: "x" }, result: { title: "Revenue (30d)" } }).text, "Added bento “Revenue (30d)”");
  assert.equal(s({ name: "add_holiday", args: { from: "2026-12-24", to: "2026-12-26" }, result: { conflicts: [] } }).text, "Closed Dec 24–Dec 26");
  const c = s({ name: "add_holiday", args: { from: "2026-12-24" }, result: { conflicts: [{}, {}] } });
  assert.deepEqual([c.tone, c.text], ["warn", "Closed Dec 24 — ⚠ 2 bookings affected"]);
  assert.equal(s({ name: "set_daily_digest", args: {}, result: { DIGEST_ENABLED: "true", DIGEST_TIME: "07:30" } }).text, "Digest on · 07:30");
});

test("generic failures and unknown tools never throw", () => {
  const f = s({ name: "add_bento", args: {}, result: { error: "source must be one of …" } });
  assert.deepEqual([f.icon, f.tone], ["❌", "err"]);
  assert.equal(s({ name: "brand_new_tool", args: { a: 1 }, result: {} }).text, "brand new tool");
  assert.doesNotThrow(() => s(undefined));
  assert.doesNotThrow(() => s({ name: "book_appointment" }));
  assert.deepEqual(summarizeActions(undefined), []);
  assert.equal(summarizeActions([{ name: "get_schedule" }]).length, 1);
});

test("approval-mode requests are shown as asks, not as done", () => {
  const c = s({ name: "cancel_appointment", args: {}, result: { requested: true, pendingApproval: true, appointment: { service: "Haircut", date: "2026-12-08" } } });
  assert.deepEqual([c.icon, c.tone, c.text], ["🕐", "warn", "Asked for your OK to cancel Haircut · Dec 8"]);
  const m = s({ name: "reschedule_appointment", args: {}, result: { requested: true, proposed: { date: "2026-12-09", time: "14:00" } } });
  assert.deepEqual([m.icon, m.text], ["🕐", "Asked for your OK to move → Dec 9 2:00 PM"]);
});
