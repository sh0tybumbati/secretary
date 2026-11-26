const { test } = require("node:test");
const assert = require("node:assert");
const M = require("../move");
const S = require("../schedule");

// Mon–Sat 9–18 (Sun closed); 2026-12-07 is a Monday.
const sch = { ...S.defaultSchedule("Mon-Sat 9AM-6PM"), services: [{ name: "Color", minutes: 90 }], bufferMinutes: 0, holidays: [{ from: "2026-12-10", to: "2026-12-10", name: "Staff retreat" }] };
const aiko = { id: "a1", customerName: "Aiko Tanaka", phone: "1", service: "Haircut", date: "2026-12-07", time: "10:00", status: "booked" };
const ben = { id: "a2", customerName: "Ben Carter", phone: "2", service: "Color", date: "2026-12-08", time: "10:00", status: "booked" };
const appts = [aiko, ben];
const NOW = new Date("2026-12-01T08:00:00");
const check = (appt, to) => M.checkMove(sch, appts, appt, to, 30, NOW);

test("a free, in-hours slot moves without warnings", () => {
  assert.deepEqual(check(aiko, { date: "2026-12-09", time: "14:00" }), { ok: true, warnings: [] });
});

test("closed days (weekly and holiday), outside hours, clashes and the past each warn clearly", () => {
  assert.deepEqual(check(aiko, { date: "2026-12-13", time: "10:00" }).warnings.map((w) => w.type), ["closed"]);
  const hol = check(aiko, { date: "2026-12-10", time: "10:00" }).warnings[0];
  assert.equal(hol.type, "closed"); assert.match(hol.text, /Staff retreat/);
  assert.equal(check(aiko, { date: "2026-12-09", time: "19:00" }).warnings[0].type, "hours");
  assert.equal(check(ben, { date: "2026-12-09", time: "17:00" }).warnings[0].type, "hours", "a 90-min colour can't start at 17:00");
  const clash = check(aiko, { date: "2026-12-08", time: "11:00" }).warnings[0];   // inside Ben's 10:00–11:30 colour
  assert.equal(clash.type, "clash"); assert.match(clash.text, /Overlaps Ben Carter's Color at 10:00 AM/);
  const past = check(aiko, { date: "2026-11-30", time: "10:00" });
  assert.ok(past.warnings.some((w) => w.type === "past"));
});

test("a booking never clashes with itself, and cancelled bookings don't block", () => {
  assert.equal(check(aiko, { date: "2026-12-07", time: "10:30" }).ok, true, "nudging within its own slot is fine");
  const cancelled = [{ ...ben, status: "cancelled" }, aiko];
  assert.equal(M.checkMove(sch, cancelled, aiko, { date: "2026-12-08", time: "11:00" }, 30, NOW).ok, true);
});

test("moveMessage names the customer, service and both times", () => {
  assert.equal(M.moveMessage(aiko, { date: "2026-12-09", time: "14:30" }),
    "Hi Aiko! A quick change: your Haircut has moved from Mon, Dec 7 at 10:00 AM to Wed, Dec 9 at 2:30 PM. Does that still work for you? Just reply here if you'd like a different time.");
  assert.match(M.moveMessage({ service: "Cut", date: "2026-12-07", time: "09:00" }, { date: "2026-12-08", time: "09:00" }), /^Hi there!/);
});

test("helpers", () => {
  assert.equal(M.sameSlot(aiko, { date: "2026-12-07", time: "10:00" }), true);
  assert.equal(M.sameSlot(aiko, { date: "2026-12-07", time: "10:15" }), false);
  assert.equal(M.time12("00:05"), "12:05 AM");
  assert.equal(M.dayLabel("2026-12-25"), "Fri, Dec 25");
});
