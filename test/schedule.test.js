const { test } = require("node:test");
const assert = require("node:assert");
const S = require("../schedule");

// 2026-12-07 is a Monday; 12-13 a Sunday.
const MON = "2026-12-07", SUN = "2026-12-13", TUE = "2026-12-08";
const sched = (over = {}) => ({ ...S.defaultSchedule("Mon-Sat 9AM-12PM"), ...over });
const noon = (d) => new Date(d + "T12:00:00");

test("weekly hours: closed on days without intervals", () => {
  const r = S.availableSlots(sched(), SUN, []);
  assert.equal(r.closed, true);
  assert.match(r.reason, /Sundays/);
  assert.deepEqual(S.availableSlots(sched(), MON, [], { slotMinutes: 60 }).slots.map((s) => s.time), ["09:00", "10:00", "11:00"]);
});

test("split shifts (lunch break)", () => {
  const s = sched({ weekly: { ...sched().weekly, mon: [["09:00", "11:00"], ["13:00", "15:00"]] } });
  assert.deepEqual(S.availableSlots(s, MON, [], { slotMinutes: 60 }).slots.map((x) => x.time), ["09:00", "10:00", "13:00", "14:00"]);
});

test("holidays close a range; special hours override the weekday", () => {
  const s = sched({ holidays: [
    { from: "2026-12-07", to: "2026-12-09", name: "Retreat" },
    { from: "2026-12-10", to: "2026-12-10", name: "Half day", hours: [["09:00", "10:00"]] },
  ] });
  const closed = S.availableSlots(s, TUE, []);
  assert.equal(closed.closed, true);
  assert.equal(closed.reason, "Retreat");
  assert.deepEqual(S.availableSlots(s, "2026-12-10", [], { slotMinutes: 30 }).slots.map((x) => x.time), ["09:00", "09:30"]);
});

test("service durations block overlapping slots; buffer adds gaps", () => {
  const s = sched({ services: [{ name: "Color", minutes: 90 }], bufferMinutes: 0 });
  const appts = [{ id: "a", date: MON, time: "09:00", service: "Color", status: "booked" }];
  assert.deepEqual(S.availableSlots(s, MON, appts, { slotMinutes: 30 }).slots.map((x) => x.time), ["10:30", "11:00", "11:30"]);
  const buffered = { ...s, bufferMinutes: 30 };
  assert.deepEqual(S.availableSlots(buffered, MON, appts, { slotMinutes: 30 }).slots.map((x) => x.time), ["11:00", "11:30"]);
  // a long service doesn't fit in the remaining time before close
  assert.deepEqual(S.availableSlots(s, MON, [], { service: "Color", slotMinutes: 30 }).slots.map((x) => x.time), ["09:00", "09:30", "10:00", "10:30"]);
});

test("cancelled and no-show appointments don't block", () => {
  const appts = [
    { id: "a", date: MON, time: "09:00", status: "cancelled" },
    { id: "b", date: MON, time: "09:30", status: "no-show" },
  ];
  assert.equal(S.availableSlots(sched(), MON, appts).slots.length, 6);
});

test("slots already past today are hidden", () => {
  const r = S.availableSlots(sched(), MON, [], { now: new Date(MON + "T10:15:00"), slotMinutes: 30 });
  assert.deepEqual(r.slots.map((x) => x.time), ["10:30", "11:00", "11:30"]);
});

test("validateBooking enforces days, hours, duration and clashes", () => {
  const s = sched({ services: [{ name: "Color", minutes: 90 }] });
  const appts = [{ id: "a", date: MON, time: "09:00", service: "Haircut", status: "booked" }];
  assert.equal(S.validateBooking(s, appts, { date: SUN, time: "10:00" }).ok, false);
  assert.equal(S.validateBooking(s, appts, { date: MON, time: "13:00" }).ok, false);
  assert.match(S.validateBooking(s, appts, { date: MON, time: "11:00", service: "Color" }).error, /fit our hours/);
  assert.match(S.validateBooking(s, appts, { date: MON, time: "09:00" }).error, /not available/);
  assert.equal(S.validateBooking(s, appts, { date: MON, time: "09:00", ignoreId: "a" }).ok, true);
  assert.equal(S.validateBooking(s, appts, { date: MON, time: "10:00" }).ok, true);
  assert.equal(S.validateBooking(s, appts, { date: "nope", time: "10:00" }).ok, false);
});

test("open now and next opening text", () => {
  const s = sched();
  assert.equal(S.isOpenNow(s, new Date(MON + "T10:00:00")), true);
  assert.equal(S.isOpenNow(s, new Date(MON + "T13:00:00")), false);
  assert.equal(S.nextOpenText(s, new Date(MON + "T13:00:00")), "tomorrow at 9am");
  assert.equal(S.nextOpenText(s, new Date(MON + "T07:00:00")), "today at 9am");
  // Saturday afternoon → skips Sunday → Monday
  assert.match(S.nextOpenText(s, new Date("2026-12-12T15:00:00")), /Monday, Dec 14 at 9am/);
  // holiday pushes the next opening out
  const h = sched({ holidays: [{ from: "2026-12-08", to: "2026-12-10", name: "x" }] });
  assert.match(S.nextOpenText(h, new Date(MON + "T13:00:00")), /Friday, Dec 11/);
});

test("validateSchedule cleans input and rejects bad dates/durations", () => {
  assert.equal(S.validateSchedule({ holidays: [{ from: "2026-13-40", name: "x" }] }).ok, false);
  assert.equal(S.validateSchedule({ holidays: [{ from: "2026-12-05", to: "2026-12-01" }] }).ok, false);
  assert.equal(S.validateSchedule({ services: [{ name: "Cut", minutes: 2 }] }).ok, false);
  const v = S.validateSchedule({ weekly: { mon: [["18:00", "09:00"], ["09:00", "12:00"]] }, bufferMinutes: 9999, afterHours: { mode: "weird" } }, "Mon-Fri 9-5");
  assert.ok(v.ok);
  assert.deepEqual(v.schedule.weekly.mon, [["09:00", "12:00"]]);
  assert.equal(v.schedule.bufferMinutes, 240);
  assert.equal(v.schedule.afterHours.mode, "ai");
  assert.deepEqual(v.schedule.weekly.tue, [["09:00", "17:00"]]); // untouched days fall back to legacy text
});

test("describe groups days and lists upcoming holidays + durations", () => {
  const s = sched({ holidays: [{ from: "2026-12-24", to: "2026-12-26", name: "Christmas" }], services: [{ name: "Cut", minutes: 45 }], bufferMinutes: 10 });
  const d = S.describe(s, new Date("2026-12-01T09:00:00"));
  assert.match(d, /Mon–Sat: 9am–12pm/);
  assert.match(d, /Sun: closed/);
  assert.match(d, /2026-12-24 to 2026-12-26: Christmas \(closed\)/);
  assert.match(d, /Cut: 45 min/);
  assert.match(d, /10 min between/);
});

test("appointmentsOnHoliday finds bookings a closure would hit", () => {
  const appts = [
    { id: "a", date: "2026-12-24", time: "10:00", status: "booked" },
    { id: "b", date: "2026-12-24", time: "11:00", status: "cancelled" },
    { id: "c", date: "2026-12-30", time: "11:00", status: "booked" },
  ];
  assert.deepEqual(S.appointmentsOnHoliday(appts, { from: "2026-12-24", to: "2026-12-26" }).map((a) => a.id), ["a"]);
  assert.deepEqual(S.appointmentsOnHoliday(appts, { from: "2026-12-24", to: "2026-12-24", hours: [["09:00", "10:30"]] }).map((a) => a.id), []);
});
