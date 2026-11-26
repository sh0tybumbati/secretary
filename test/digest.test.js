const { test } = require("node:test");
const assert = require("node:assert");
const D = require("../digest");
const S = require("../schedule");

// Tuesday 2026-12-08, 08:00. Sunday 12-13 closed in the default Mon–Sat schedule.
const NOW = new Date("2026-12-08T08:00:00");
const sch = S.defaultSchedule("Mon-Sat 9AM-5PM");
const base = { appointments: [], escalations: [], pendingKb: [], messages: [], feedback: [], schedule: sch, businessName: "Test Salon" };

test("quiet day", () => {
  const r = D.buildDigest(base, NOW);
  assert.equal(r.quiet, true);
  assert.match(r.text, /Tuesday, Dec 8 · Test Salon/);
  assert.match(r.text, /Today: no bookings yet/);
  assert.match(r.text, /Tomorrow: open 9am–5pm · no bookings yet/);
});

test("lists today's bookings sorted, with revenue, pending and confirmed marks; ignores cancelled and preview", () => {
  const appointments = [
    { id: "b", phone: "2", customerName: "Ben Carter", service: "Color", date: "2026-12-08", time: "10:30", price: "$100", status: "pending" },
    { id: "a", phone: "1", customerName: "Aiko", service: "Cut", date: "2026-12-08", time: "09:00", price: "$40", status: "booked", confirmedByCustomer: true },
    { id: "c", phone: "3", customerName: "X", service: "Cut", date: "2026-12-08", time: "11:00", status: "cancelled" },
    { id: "d", phone: "__preview__", customerName: "T", service: "Cut", date: "2026-12-08", time: "12:00", status: "booked" },
  ];
  const t = D.buildDigest({ ...base, appointments }, NOW).text;
  assert.match(t, /Today: 2 bookings \(~\$140\) · 1 confirmed by customer/);
  assert.ok(t.indexOf("09:00 Aiko") < t.indexOf("10:30 Ben C."));
  assert.match(t, /• 09:00 Aiko — Cut ✅/);
  assert.match(t, /• 10:30 Ben C\. — Color ⏳ pending/);
  assert.doesNotMatch(t, /11:00|12:00/);
  assert.match(t, /1 booking awaiting your confirmation/);
});

test("long lists are capped", () => {
  const appointments = Array.from({ length: 13 }, (_, i) => ({ id: "x" + i, phone: "1", customerName: "C" + i, service: "Cut", date: "2026-12-08", time: `${String(8 + (i % 9)).padStart(2, "0")}:${i < 9 ? "00" : "30"}`, status: "booked" }));
  const t = D.buildDigest({ ...base, appointments }, NOW).text;
  assert.match(t, /Today: 13 bookings/);
  assert.match(t, /…and 3 more/);
});

test("attention section: escalations (oldest wait), unanswered questions", () => {
  const escalations = [
    { id: "1", status: "open", createdAt: "2026-12-08T05:00:00" },
    { id: "2", status: "open", createdAt: "2026-12-08T07:30:00" },
    { id: "3", status: "handled", createdAt: "2026-12-01T00:00:00" },
  ];
  const r = D.buildDigest({ ...base, escalations, pendingKb: [{}, {}, {}] }, NOW);
  assert.match(r.text, /2 conversations waiting for you \(oldest 3h\)/);
  assert.match(r.text, /3 unanswered questions/);
  assert.equal(r.quiet, false);
});

test("yesterday recap counts only that day", () => {
  const data = {
    ...base,
    messages: [
      { ts: "2026-12-07T10:00:00", role: "user" }, { ts: "2026-12-07T10:01:00", role: "assistant" },
      { ts: "2026-12-07T11:00:00", role: "user" }, { ts: "2026-12-06T11:00:00", role: "user" },
    ],
    appointments: [
      { id: "n", phone: "1", date: "2026-12-07", time: "10:00", status: "no-show", createdAt: "2026-12-01T00:00:00" },
      { id: "m", phone: "2", date: "2026-12-20", time: "10:00", status: "booked", createdAt: "2026-12-07T09:00:00" },
      { id: "k", phone: "3", date: "2026-12-20", time: "11:00", status: "cancelled", createdAt: "2026-12-02T09:00:00", cancelledAt: "2026-12-07T15:00:00" },
    ],
    feedback: [{ createdAt: "2026-12-07T12:00:00", rating: 5 }, { createdAt: "2026-12-07T13:00:00", rating: 4 }],
  };
  assert.match(D.buildDigest(data, NOW).text, /Yesterday: 2 messages · 1 new booking · 1 cancelled · 1 no-show · ⭐ 4\.5 avg/);
});

test("closed today / holiday and tomorrow warnings", () => {
  const sun = new Date("2026-12-13T08:00:00");
  assert.match(D.buildDigest(base, sun).text, /Today: closed/);
  assert.match(D.buildDigest(base, sun).text, /Tomorrow: open/);
  const withHoliday = { ...base, schedule: { ...sch, holidays: [{ from: "2026-12-09", to: "2026-12-09", name: "Staff retreat" }] },
    appointments: [{ id: "a", phone: "1", date: "2026-12-09", time: "10:00", status: "booked" }] };
  assert.match(D.buildDigest(withHoliday, NOW).text, /Tomorrow: closed \(Staff retreat\) — ⚠️ but 1 booking scheduled/);
  const hol = { ...base, schedule: { ...sch, holidays: [{ from: "2026-12-08", to: "2026-12-08", name: "Founders Day" }] } };
  assert.match(D.buildDigest(hol, NOW).text, /Today: closed \(Founders Day\)/);
});

test("isDue: at/after the time, once per day, within the catch-up window", () => {
  const cfg = { enabled: true, time: "08:00", lastSent: "2026-12-07" };
  assert.equal(D.isDue(cfg, new Date("2026-12-08T07:59:00")), false);
  assert.equal(D.isDue(cfg, new Date("2026-12-08T08:00:00")), true);
  assert.equal(D.isDue(cfg, new Date("2026-12-08T12:30:00")), true);   // catch-up after downtime
  assert.equal(D.isDue(cfg, new Date("2026-12-08T14:30:00")), false);  // too late; skip today
  assert.equal(D.isDue({ ...cfg, lastSent: "2026-12-08" }, new Date("2026-12-08T08:05:00")), false);
  assert.equal(D.isDue({ ...cfg, enabled: false }, new Date("2026-12-08T08:05:00")), false);
  assert.equal(D.isDue({ ...cfg, time: "nope" }, new Date("2026-12-08T08:05:00")), false);
});

test("pending approval requests get their own line, separate from conversations waiting", () => {
  const escalations = [
    { id: "1", status: "open", createdAt: "2026-12-08T05:00:00" },
    { id: "2", status: "open", createdAt: "2026-12-08T06:00:00", approval: { kind: "cancel", status: "pending" } },
    { id: "3", status: "open", createdAt: "2026-12-08T06:30:00", approval: { kind: "reschedule", status: "pending" } },
  ];
  const t = D.buildDigest({ ...base, escalations }, NOW).text;
  assert.match(t, /🕐 2 change requests waiting for your approval/);
  assert.match(t, /⚠️ 1 conversation waiting for you \(oldest 3h\)/);
  const only = D.buildDigest({ ...base, escalations: [escalations[1]] }, NOW).text;
  assert.match(only, /1 change request waiting/);
  assert.doesNotMatch(only, /conversation waiting/);
});
