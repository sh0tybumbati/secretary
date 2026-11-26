// ── Human takeover ────────────────────────────────────────────────────────────
// While a takeover is active for a customer, Hisho stays silent for them: their
// messages are kept and flagged for the owner, who answers personally. To make sure a
// customer is never left in silence if the owner forgets, a takeover lapses after a period
// with no owner activity (default 12h) and Hisho resumes. Pure: no I/O.

const DEFAULT_HOURS = 12;
const HOUR = 3600000;

const lastActivity = (t) => Math.max(Date.parse(t.since) || 0, Date.parse(t.lastOwnerAt) || 0);
const expiresAt = (t, hours = DEFAULT_HOURS) => lastActivity(t) + hours * HOUR;

// The owner takes over (or re-takes over, restarting the clock).
function start(list, phone, now = new Date()) {
  const iso = now.toISOString();
  return [...list.filter((t) => t.phone !== phone), { phone, since: iso, lastOwnerAt: iso }];
}

function stop(list, phone) {
  return list.filter((t) => t.phone !== phone);
}

// The owner wrote to this customer: push the auto-resume back.
function touch(list, phone, now = new Date()) {
  return list.map((t) => (t.phone === phone ? { ...t, lastOwnerAt: now.toISOString() } : t));
}

// The active takeover for a phone (with when it lapses), or null.
function find(list, phone, now = Date.now(), hours = DEFAULT_HOURS) {
  const t = list.find((x) => x.phone === phone);
  if (!t) return null;
  const until = expiresAt(t, hours);
  return until > now ? { ...t, resumesAt: new Date(until).toISOString() } : null;
}

// Drop lapsed takeovers.
function prune(list, now = Date.now(), hours = DEFAULT_HOURS) {
  return list.filter((t) => expiresAt(t, hours) > now);
}

function hoursSetting(value) {
  const n = parseFloat(value);
  return n > 0 && n <= 24 * 14 ? n : DEFAULT_HOURS;
}

module.exports = { start, stop, touch, find, prune, hoursSetting, DEFAULT_HOURS };
