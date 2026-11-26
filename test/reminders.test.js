const { test } = require("node:test");
const assert = require("node:assert");
const R = require("../reminders");

const NOW = new Date("2026-12-01T09:00:00").getTime();
const H = 3600000;
function appt(hoursAhead, extra = {}) {
  const d = new Date(NOW + hoursAhead * H);
  const p = (n) => String(n).padStart(2, "0");
  return {
    id: "a", phone: "123", customerName: "Aiko Tanaka", service: "Cut",
    date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`,
    time: `${p(d.getHours())}:${p(d.getMinutes())}`,
    createdAt: new Date(NOW - 72 * H).toISOString(), status: "booked", ...extra,
  };
}

test("24h reminder is due inside the window and catches up after downtime", () => {
  assert.deepEqual(R.dueReminders(appt(30), NOW), []);
  assert.deepEqual(R.dueReminders(appt(24), NOW), ["24h"]);
  assert.deepEqual(R.dueReminders(appt(10), NOW), ["24h"]); // missed while offline
  assert.deepEqual(R.dueReminders(appt(2), NOW), []);       // too close; 1h covers it
});

test("1h reminder window", () => {
  assert.deepEqual(R.dueReminders(appt(1), NOW), ["1h"]);
  assert.deepEqual(R.dueReminders(appt(0.05), NOW), []);
  assert.deepEqual(R.dueReminders(appt(-1), NOW), []);
});

test("sent flags, toggles, and statuses suppress reminders", () => {
  assert.deepEqual(R.dueReminders(appt(20, { reminded24h: true }), NOW), []);
  assert.deepEqual(R.dueReminders(appt(20), NOW, { h24: false }), []);
  for (const status of ["cancelled", "no-show", "pending"]) {
    assert.deepEqual(R.dueReminders(appt(20, { status }), NOW), []);
  }
  assert.deepEqual(R.dueReminders(appt(20, { phone: "__preview__" }), NOW), []);
});

test("bookings made inside a window skip that reminder", () => {
  const late = appt(20, { createdAt: new Date(NOW - H).toISOString() });
  assert.deepEqual(R.dueReminders(late, NOW), []);
  const soon = appt(0.7, { createdAt: new Date(NOW - 10 * 60000).toISOString() });
  assert.deepEqual(R.dueReminders(soon, NOW), []);
});

test("rescheduling resets reminders for the new time", () => {
  const moved = R.resetReminderState(appt(20, { reminded24h: true, confirmedByCustomer: true }), new Date(NOW - 72 * H).toISOString());
  assert.equal(moved.reminded24h, undefined);
  assert.equal(moved.confirmedByCustomer, undefined);
  assert.deepEqual(R.dueReminders(moved, NOW), ["24h"]);
  const movedNow = R.resetReminderState(appt(20), new Date(NOW).toISOString());
  assert.deepEqual(R.dueReminders(movedNow, NOW), []);
});

test("renderTemplate fills placeholders and leaves unknown ones", () => {
  const out = R.renderTemplate("Hi {name}, {service} at {time} {nope}", appt(1), "Biz");
  assert.match(out, /^Hi Aiko, Cut at \d\d:\d\d \{nope\}$/);
});

test("parseReminderReply only matches whole-message quick replies", () => {
  assert.equal(R.parseReminderReply("C"), "confirm");
  assert.equal(R.parseReminderReply(" Yes! "), "confirm");
  assert.equal(R.parseReminderReply("x"), "cancel");
  assert.equal(R.parseReminderReply("Cancel."), "cancel");
  assert.equal(R.parseReminderReply("can I cancel my appointment?"), null);
  assert.equal(R.parseReminderReply("c u tomorrow"), null);
});

test("findReminderTarget picks the soonest reminded upcoming appointment", () => {
  const list = [
    appt(30, { id: "far", reminded24h: true }),
    appt(10, { id: "near", reminded24h: true }),
    appt(5, { id: "unreminded" }),
    appt(8, { id: "other", reminded24h: true, phone: "999" }),
  ];
  assert.equal(R.findReminderTarget(list, "123", NOW).id, "near");
  assert.equal(R.findReminderTarget(list, "000", NOW), null);
});
