// ── Moving an appointment (drag-to-reschedule) ────────────────────────────────
// Pure helpers. The owner may move a booking anywhere — these just say what to warn about
// (closed day, outside hours, clash, in the past) and draft the message to the customer.

const schedule = require("./schedule");

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const p2 = (n) => String(n).padStart(2, "0");
const toMin = (t) => { const [h, m] = String(t).split(":"); return +h * 60 + (+m || 0); };

function dayLabel(date) {
  const d = new Date(date + "T00:00:00");
  return isNaN(d) ? String(date) : `${WEEKDAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`;
}
function time12(t) {
  const [h, m] = String(t || "").split(":").map(Number);
  return isNaN(h) ? String(t || "") : `${h % 12 || 12}:${p2(m || 0)} ${h >= 12 ? "PM" : "AM"}`;
}
const when = (date, time) => `${dayLabel(date)} at ${time12(time)}`;

// → { ok, warnings: [{ type: "closed"|"hours"|"clash"|"past", text }] }
function checkMove(sch, appts, appt, to, slotMinutes = 30, now = new Date()) {
  const warnings = [];
  const day = schedule.dayInfo(sch, to.date);
  const dur = schedule.serviceMinutes(sch, appt.service, slotMinutes), start = toMin(to.time), buf = sch.bufferMinutes || 0;
  const fmt = (min) => time12(`${p2(Math.floor(min / 60))}:${p2(min % 60)}`);
  if (day.closed) {
    warnings.push({ type: "closed", text: `Closed on ${dayLabel(to.date)} — ${day.reason}` });
  } else if (!day.intervals.some(([a, b]) => start >= a && start + dur <= b)) {
    const hrs = day.intervals.map(([a, b]) => `${fmt(a)}–${fmt(b)}`).join(", ");
    warnings.push({ type: "hours", text: `Outside opening hours (${hrs}) — a ${dur}-minute ${appt.service || "appointment"} at ${time12(to.time)} wouldn't fit` });
  } else {
    const other = appts.find((a) => a.id !== appt.id && a.date === to.date && a.time && !["cancelled", "no-show"].includes(a.status) &&
      start < toMin(a.time) + (typeof a.minutes === "number" ? a.minutes : schedule.serviceMinutes(sch, a.service, slotMinutes)) + buf && toMin(a.time) < start + dur + buf);
    if (other && other.external) warnings.push({ type: "clash", text: `Overlaps “${other.customerName}” in your other calendar at ${time12(other.time)}` });
    else if (other) warnings.push({ type: "clash", text: `Overlaps ${other.customerName || "another booking"}'s ${other.service || "appointment"} at ${time12(other.time)}` });
  }
  if (new Date(`${to.date}T${to.time}:00`) < now) warnings.push({ type: "past", text: "That time is in the past" });
  return { ok: warnings.length === 0, warnings };
}

// The note offered to the customer after a move.
function moveMessage(appt, to) {
  const first = String(appt.customerName || "there").trim().split(/\s+/)[0];
  return `Hi ${first}! A quick change: your ${appt.service || "appointment"} has moved from ${when(appt.date, appt.time)} to ${when(to.date, to.time)}. Does that still work for you? Just reply here if you'd like a different time.`;
}

const sameSlot = (appt, to) => appt.date === to.date && appt.time === to.time;

module.exports = { checkMove, moveMessage, sameSlot, dayLabel, time12 };
