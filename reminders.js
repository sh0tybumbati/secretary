// ── Appointment reminders ─────────────────────────────────────────────────────
// Pure scheduling logic (no I/O) so it can be unit-tested. index.js owns sending
// and persistence; this module decides *what* is due and how messages read.

const HOUR = 3600000;
const MINUTE = 60000;

const DEFAULT_TEMPLATES = {
  "24h": "Hi {name}! Reminder: your {service} is tomorrow at {time}. Reply C to confirm or X to cancel — or message me here to reschedule.",
  "1h": "Hi {name}! Your {service} is in about 1 hour ({time}). See you soon! 👋",
};
// Used instead of the text default when the reminder carries Confirm / Reschedule / Cancel buttons.
const BUTTON_TEMPLATE_24H = "Hi {name}! Reminder: your {service} is tomorrow at {time}.";

function parseApptDateTime(appt) {
  if (!appt || !appt.date || !appt.time) return null;
  const d = new Date(`${appt.date}T${appt.time}:00`);
  return isNaN(d.getTime()) ? null : d;
}

// {name} {service} {date} {time} {location} {business} → values.
function renderTemplate(tpl, appt, businessName = "") {
  const vars = {
    name: (appt.customerName || "there").split(" ")[0],
    service: appt.service || "appointment",
    date: appt.date || "",
    time: appt.time || "",
    location: appt.location || "",
    business: businessName || "",
  };
  return String(tpl).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)).replace(/ {2,}/g, " ").trim();
}

// Should this appointment receive reminders at all?
function isRemindable(appt) {
  if (!appt || !appt.phone || appt.phone === "__preview__") return false;
  return !["cancelled", "no-show", "pending"].includes(appt.status);
}

// When the customer last learned of / changed the time. A reminder window that
// opened before this moment is skipped (no "see you tomorrow" for a booking made
// 30 minutes ago).
function baselineMs(appt) {
  const t = Math.max(Date.parse(appt.createdAt || "") || 0, Date.parse(appt.rescheduledAt || "") || 0);
  return t;
}

// Returns the reminder windows that are due now, e.g. ["24h"]. Tolerant of the
// app having been offline: a window stays due until shortly before it stops
// making sense, rather than only inside a narrow minute-wide slot.
function dueReminders(appt, nowMs, opts = {}) {
  if (!isRemindable(appt)) return [];
  const dt = parseApptDateTime(appt);
  if (!dt) return [];
  const ms = dt.getTime() - nowMs;
  if (ms <= 0) return [];
  const base = baselineMs(appt);
  const due = [];

  // 24h: from 24h out until 3h out (after that the 1h reminder covers it).
  if (opts.h24 !== false && !appt.reminded24h && ms <= 24 * HOUR && ms > 3 * HOUR && base <= dt.getTime() - 24 * HOUR) {
    due.push("24h");
  }
  // 1h: from 1h out until 5 minutes out.
  if (opts.h1 !== false && !appt.reminded1h && ms <= HOUR && ms > 5 * MINUTE && base <= dt.getTime() - HOUR) {
    due.push("1h");
  }
  return due;
}

// Clear reminder state when an appointment moves, so the new time is reminded.
function resetReminderState(appt, nowIso = new Date().toISOString()) {
  const next = { ...appt, rescheduledAt: nowIso };
  delete next.reminded24h;
  delete next.reminded1h;
  delete next.confirmedByCustomer;
  return next;
}

// Whole-message quick replies to a reminder.
function parseReminderReply(text) {
  const t = String(text || "").trim().toLowerCase().replace(/[.!?\s]+$/g, "");
  if (["c", "confirm", "confirmed", "yes", "y"].includes(t)) return "confirm";
  if (["x", "cancel"].includes(t)) return "cancel";
  return null;
}

// The appointment a quick reply refers to: the soonest upcoming one that has
// actually been reminded.
function findReminderTarget(appts, phone, nowMs) {
  return appts
    .filter((a) => a.phone === phone && isRemindable(a) && (a.reminded24h || a.reminded1h))
    .map((a) => ({ a, dt: parseApptDateTime(a) }))
    .filter((x) => x.dt && x.dt.getTime() > nowMs)
    .sort((x, y) => x.dt - y.dt)[0]?.a || null;
}

module.exports = {
  DEFAULT_TEMPLATES, BUTTON_TEMPLATE_24H, parseApptDateTime, renderTemplate, isRemindable,
  dueReminders, resetReminderState, parseReminderReply, findReminderTarget,
};
