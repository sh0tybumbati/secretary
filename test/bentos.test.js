const { test } = require("node:test");
const assert = require("node:assert");
const B = require("../bentos");

const NOW = new Date("2026-12-10T12:00:00");
const data = {
  appointments: [
    { phone: "1", date: "2026-12-10", time: "09:00", service: "Cut", price: "$40", status: "booked", createdAt: "2026-12-01T08:00:00" },
    { phone: "2", date: "2026-12-10", time: "09:30", service: "Cut", price: "$40", status: "no-show", createdAt: "2026-12-02T08:00:00" },
    { phone: "3", date: "2026-12-08", time: "14:00", service: "Color", price: "$100", status: "booked", createdAt: "2026-12-03T08:00:00" },
    { phone: "4", date: "2026-12-12", time: "10:00", service: "Cut", price: "$40", status: "booked", createdAt: "2026-12-09T08:00:00" },
    { phone: "__preview__", date: "2026-12-10", time: "10:00", service: "Cut", price: "$40", createdAt: "2026-12-09T08:00:00" },
    { phone: "5", date: "2026-11-20", time: "10:00", service: "Cut", price: "$40", status: "booked", createdAt: "2026-11-01T08:00:00" },
  ],
  payments: [{ date: "2026-12-09", type: "received", amount: 80 }, { date: "2026-12-09", type: "refunded", amount: 10 }],
  feedback: [{ createdAt: "2026-12-09T10:00:00", rating: 5 }, { createdAt: "2026-12-09T11:00:00", rating: 4 }],
  messages: [{ ts: "2026-12-10T08:00:00", role: "user" }, { ts: "2026-12-10T08:01:00", role: "assistant" }],
};
const run = (s) => { const v = B.validateSpec(s); assert.ok(v.ok, v.error); return B.compute(v.spec, data, NOW); };

test("count today ignores the preview customer", () => {
  assert.equal(run({ title: "t", rangeDays: 1 }).value, 2);
});

test("upcoming window looks forward", () => {
  assert.equal(run({ title: "t", when: "upcoming", rangeDays: 7 }).value, 3);
});

test("sum, avg and rate", () => {
  assert.equal(run({ title: "t", measure: "sum", rangeDays: 7 }).value, 180);
  assert.equal(run({ title: "t", source: "feedback", measure: "avg" }).value, 4.5);
  assert.equal(run({ title: "t", measure: "rate", filter: { status: "no-show" }, rangeDays: 7 }).value, 33.33);
  assert.equal(run({ title: "t", measure: "rate", filter: { status: "no-show" }, rangeDays: 7 }).unit, "%");
});

test("payments filter by type; messages count by role", () => {
  assert.equal(run({ title: "t", source: "payments", measure: "sum", filter: { status: "received" } }).value, 80);
  assert.equal(run({ title: "t", source: "messages", filter: { status: "user" }, rangeDays: 1 }).value, 1);
});

test("compare reports change vs the previous period", () => {
  const r = run({ title: "t", when: "created", rangeDays: 10, compare: true });
  assert.equal(r.value, 4); // Dec 1–10 created
  assert.equal(r.delta, 4); // nothing was created Nov 21–30
});

test("groupBy produces series; list/bar require a grouping", () => {
  const svc = run({ title: "t", groupBy: "service", rangeDays: 30, display: "list" });
  assert.deepEqual(svc.series[0], { label: "Cut", value: 3 });
  const days = run({ title: "t", groupBy: "day", rangeDays: 3, display: "line" });
  assert.equal(days.series.length, 3);
  const wk = run({ title: "t", groupBy: "weekday", rangeDays: 30 });
  assert.equal(wk.series.length, 7);
  assert.equal(B.validateSpec({ title: "t", display: "bar" }).spec.display, "number");
});

test("validateSpec rejects junk and clamps ranges", () => {
  assert.equal(B.validateSpec({}).ok, false);
  assert.equal(B.validateSpec({ title: "t", source: "bogus" }).ok, false);
  assert.equal(B.validateSpec({ title: "t", measure: "sum", source: "messages" }).ok, false);
  assert.equal(B.validateSpec({ title: "t", rangeDays: 99999 }).spec.rangeDays, 365);
  assert.equal(B.validateSpec({ title: "t", rangeDays: -4 }).spec.rangeDays, 1);
});

test("manual trackers sum their entries", () => {
  const spec = { ...B.validateSpec({ title: "Walk-ins", source: "manual" }).spec, entries: [{ date: "2026-12-10", value: 2 }, { date: "2026-12-09", value: 1 }, { date: "2026-01-01", value: 9 }] };
  assert.equal(B.compute(spec, data, NOW).value, 3);
});

test("suggestions skip existing bentos and irrelevant data", () => {
  const all = B.suggestions(data, []);
  assert.ok(all.some((s) => s.key === "revenue30"));
  const none = B.suggestions({ appointments: [{ phone: "1", date: "2026-12-10" }] }, []);
  assert.ok(!none.some((s) => s.key === "rating" || s.key === "revenue30"));
  const dup = B.suggestions(data, [{ title: "Today's bookings" }]);
  assert.ok(!dup.some((s) => s.key === "today"));
  assert.ok(B.defaultBentos(() => "x").length === 4);
});
