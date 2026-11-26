// ── Business hours, holidays, durations ───────────────────────────────────────
// Pure scheduling logic (no I/O, local time). A schedule looks like:
//   {
//     weekly:   { mon: [["09:00","12:00"],["13:00","18:00"]], ..., sun: [] },
//     holidays: [{ from:"2026-12-24", to:"2026-12-26", name:"Christmas" },               // closed
//                { from:"2026-12-31", to:"2026-12-31", name:"NYE", hours:[["10:00","14:00"]] }],
//     services: [{ name:"Cut", minutes:45 }],
//     bufferMinutes: 10,
//     afterHours: { mode:"ai"|"canned"|"off", message:"…{next_open}…" }
//   }
// Older installs only have a free-text BUSINESS_HOURS string; fromLegacyText()
// turns that into a weekly schedule so nothing changes until the owner edits it.

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]; // Date#getDay order
const DAY_LABEL = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };
const ACTIVE = (a) => a && a.status !== "cancelled" && a.status !== "no-show";

const p2 = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const toMin = (hhmm) => { const [h, m] = String(hhmm).split(":"); return parseInt(h, 10) * 60 + (parseInt(m, 10) || 0); };
const fmtMin = (min) => `${p2(Math.floor(min / 60))}:${p2(min % 60)}`;
const dayKey = (dateStr) => DAYS[new Date(dateStr + "T00:00:00").getDay()];
const validDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "") && !isNaN(new Date(s + "T00:00:00"));

function fmt12(min) {
  const h = Math.floor(min / 60), m = min % 60, ap = h >= 12 ? "pm" : "am";
  const h12 = h % 12 || 12;
  return m ? `${h12}:${p2(m)}${ap}` : `${h12}${ap}`;
}

// ── Legacy free text → schedule ───────────────────────────────────────────────
function parseTimeRange(text) {
  const re = /(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|–|—|to)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i;
  const m = re.exec(text || "");
  if (!m) return null;
  const to24 = (h, mm, ap) => {
    h = parseInt(h, 10); mm = mm ? parseInt(mm, 10) : 0;
    if (ap === "pm" && h !== 12) h += 12;
    if (ap === "am" && h === 12) h = 0;
    return h * 60 + mm;
  };
  const ap1 = m[3] && m[3].toLowerCase(), ap2 = m[6] && m[6].toLowerCase();
  let close = to24(m[4], m[5], ap2);
  let open;
  if (ap1) open = to24(m[1], m[2], ap1);
  else if (ap2) {
    // "9-5pm" / "10-11am": give the open time the same suffix unless that runs backwards.
    open = to24(m[1], m[2], ap2);
    if (open >= close) open = to24(m[1], m[2], ap2 === "pm" ? "am" : "pm");
  } else {
    open = to24(m[1], m[2]);
    if (close <= open && close < 12 * 60) close += 12 * 60; // "9-5" → 9am–5pm
  }
  if (close <= open) return null;
  return [open, close];
}

function daysIn(text) {
  const names = "(mon|tue|wed|thu|fri|sat|sun)[a-z]*";
  const found = new Set();
  const range = new RegExp(`${names}\\s*(?:-|–|—|to|through|thru)\\s*${names}`, "gi");
  let m, rest = String(text || "");
  while ((m = range.exec(rest))) {
    let i = DAYS.indexOf(m[1].toLowerCase().slice(0, 3));
    const end = DAYS.indexOf(m[2].toLowerCase().slice(0, 3));
    for (let n = 0; n < 7; n++) { found.add(DAYS[i]); if (i === end) break; i = (i + 1) % 7; }
  }
  rest = rest.replace(range, " ");
  const single = new RegExp(names, "gi");
  while ((m = single.exec(rest))) found.add(m[1].toLowerCase().slice(0, 3));
  return [...found];
}

function fromLegacyText(text) {
  const weekly = Object.fromEntries(DAYS.map((d) => [d, []]));
  const clauses = String(text || "").split(/[;\n]+/).map((c) => c.trim()).filter(Boolean);
  let any = false;
  for (const clause of clauses) {
    const range = parseTimeRange(clause);
    if (!range) continue;
    const days = daysIn(clause);
    for (const d of days.length ? days : DAYS) weekly[d] = [[fmtMin(range[0]), fmtMin(range[1])]];
    any = true;
  }
  if (!any) for (const d of ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]) weekly[d] = [["09:00", "18:00"]];
  return weekly;
}

function defaultSchedule(legacyText) {
  return {
    weekly: fromLegacyText(legacyText),
    holidays: [],
    services: [],
    bufferMinutes: 0,
    afterHours: { mode: "ai", message: "Thanks for your message! We're closed right now and reopen {next_open}. Leave your question and we'll get back to you." },
  };
}

// ── Validation (UI + AI both go through this) ─────────────────────────────────
function cleanIntervals(list) {
  const out = [];
  for (const iv of Array.isArray(list) ? list : []) {
    if (!Array.isArray(iv) || iv.length < 2) continue;
    if (!/^\d{1,2}:\d{2}$/.test(iv[0]) || !/^\d{1,2}:\d{2}$/.test(iv[1])) continue;
    const a = toMin(iv[0]), b = toMin(iv[1]);
    if (a < 0 || b > 24 * 60 || b <= a) continue;
    out.push([fmtMin(a), fmtMin(b)]);
  }
  return out.sort((x, y) => toMin(x[0]) - toMin(y[0])).slice(0, 4);
}

function validateSchedule(input, fallbackLegacy = "") {
  const s = input || {};
  const base = defaultSchedule(fallbackLegacy);
  const weekly = {};
  for (const d of DAYS) weekly[d] = s.weekly && d in s.weekly ? cleanIntervals(s.weekly[d]) : base.weekly[d];
  const holidays = [];
  for (const h of Array.isArray(s.holidays) ? s.holidays : []) {
    const from = h.from || h.date, to = h.to || h.from || h.date;
    if (!validDate(from) || !validDate(to) || to < from) return { ok: false, error: `Invalid holiday dates: ${from}–${to}` };
    const item = { from, to, name: String(h.name || "Closed").slice(0, 60) };
    const hours = cleanIntervals(h.hours);
    if (hours.length) item.hours = hours;
    holidays.push(item);
  }
  holidays.sort((a, b) => a.from.localeCompare(b.from));
  const services = [];
  for (const sv of Array.isArray(s.services) ? s.services : []) {
    const name = String(sv.name || "").trim().slice(0, 60);
    const minutes = Math.round(Number(sv.minutes));
    if (!name) continue;
    if (!(minutes >= 5 && minutes <= 720)) return { ok: false, error: `Duration for "${name}" must be 5–720 minutes` };
    services.push({ name, minutes });
  }
  const bufferMinutes = Math.min(240, Math.max(0, Math.round(Number(s.bufferMinutes)) || 0));
  const ah = s.afterHours || {};
  const afterHours = {
    mode: ["off", "ai", "canned"].includes(ah.mode) ? ah.mode : base.afterHours.mode,
    message: String(ah.message || base.afterHours.message).slice(0, 500),
  };
  return { ok: true, schedule: { weekly, holidays, services, bufferMinutes, afterHours } };
}

// ── Day resolution ────────────────────────────────────────────────────────────
// → { closed, reason, intervals:[[startMin,endMin]], holiday? }
function dayInfo(schedule, dateStr) {
  const hol = (schedule.holidays || []).find((h) => dateStr >= h.from && dateStr <= h.to);
  if (hol) {
    if (hol.hours && hol.hours.length) {
      return { closed: false, holiday: hol.name, intervals: hol.hours.map(([a, b]) => [toMin(a), toMin(b)]) };
    }
    return { closed: true, reason: hol.name, holiday: hol.name, intervals: [] };
  }
  const iv = (schedule.weekly[dayKey(dateStr)] || []).map(([a, b]) => [toMin(a), toMin(b)]);
  return iv.length ? { closed: false, intervals: iv } : { closed: true, reason: "closed on " + { sun: "Sundays", mon: "Mondays", tue: "Tuesdays", wed: "Wednesdays", thu: "Thursdays", fri: "Fridays", sat: "Saturdays" }[dayKey(dateStr)], intervals: [] };
}

function serviceMinutes(schedule, service, fallback = 30) {
  const sv = (schedule.services || []).find((x) => x.name.toLowerCase() === String(service || "").trim().toLowerCase());
  return sv ? sv.minutes : fallback;
}

// An entry may carry its own length (busy time imported from another calendar); bookings use their service's.
function apptSpan(schedule, a, slotMinutes) {
  const start = toMin(a.time);
  return [start, start + (typeof a.minutes === "number" ? a.minutes : serviceMinutes(schedule, a.service, slotMinutes))];
}

function conflicts(schedule, appts, dateStr, startMin, endMin, ignoreId) {
  const buf = schedule.bufferMinutes || 0;
  return appts.some((a) => {
    if (!ACTIVE(a) || a.date !== dateStr || a.id === ignoreId || !a.time) return false;
    const [as, ae] = apptSpan(schedule, a, schedule._slot || 30);
    return startMin < ae + buf && as < endMin + buf;
  });
}

// ── Availability ──────────────────────────────────────────────────────────────
function availableSlots(schedule, dateStr, appts, { service, slotMinutes = 30, now = new Date(), ignoreId } = {}) {
  const sch = { ...schedule, _slot: slotMinutes };
  const info = dayInfo(sch, dateStr);
  if (info.closed) return { closed: true, reason: info.reason, slots: [] };
  const dur = serviceMinutes(sch, service, slotMinutes);
  const nowMin = ymd(now) === dateStr ? now.getHours() * 60 + now.getMinutes() : -1;
  const slots = [];
  for (const [open, close] of info.intervals) {
    for (let t = open; t + dur <= close; t += slotMinutes) {
      if (t <= nowMin) continue;
      if (conflicts(sch, appts, dateStr, t, t + dur, ignoreId)) continue;
      slots.push({ time: fmtMin(t), available: true });
    }
  }
  return { closed: false, holiday: info.holiday, minutes: dur, slots };
}

// Can this exact booking happen? (used by the bot's book/reschedule tools)
function validateBooking(schedule, appts, { date, time, service, ignoreId }, slotMinutes = 30) {
  if (!validDate(date) || !/^\d{1,2}:\d{2}$/.test(time || "")) return { ok: false, error: "Date must be YYYY-MM-DD and time HH:MM" };
  const sch = { ...schedule, _slot: slotMinutes };
  const info = dayInfo(sch, date);
  if (info.closed) return { ok: false, error: `We're closed on ${date} (${info.reason}). Offer another day.` };
  const start = toMin(time), dur = serviceMinutes(sch, service, slotMinutes), end = start + dur;
  if (!info.intervals.some(([a, b]) => start >= a && end <= b)) {
    const hrs = info.intervals.map(([a, b]) => `${fmtMin(a)}–${fmtMin(b)}`).join(", ");
    return { ok: false, error: `${time} doesn't fit our hours on ${date} (open ${hrs}; this service takes ${dur} min). Use check_availability.` };
  }
  if (conflicts(sch, appts, date, start, end, ignoreId)) return { ok: false, error: "That slot is not available" };
  return { ok: true };
}

// ── Open now / next opening ───────────────────────────────────────────────────
function nextOpening(schedule, now = new Date(), horizonDays = 60) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const nowMin = now.getHours() * 60 + now.getMinutes();
  for (let i = 0; i <= horizonDays; i++, d.setDate(d.getDate() + 1)) {
    const date = ymd(d);
    const info = dayInfo(schedule, date);
    for (const [a] of info.intervals) {
      if (i > 0 || a > nowMin) return { date, time: fmtMin(a), dayOffset: i };
    }
  }
  return null;
}

function isOpenNow(schedule, now = new Date()) {
  const info = dayInfo(schedule, ymd(now));
  const m = now.getHours() * 60 + now.getMinutes();
  return info.intervals.some(([a, b]) => m >= a && m < b);
}

function nextOpenText(schedule, now = new Date()) {
  const n = nextOpening(schedule, now);
  if (!n) return "at our next opening";
  const dt = new Date(n.date + "T00:00:00");
  const t = fmt12(toMin(n.time));
  if (n.dayOffset === 0) return `today at ${t}`;
  if (n.dayOffset === 1) return `tomorrow at ${t}`;
  return `${dt.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })} at ${t}`;
}

// ── Human-readable summary (prompt + UI) ──────────────────────────────────────
function describe(schedule, now = new Date(), holidayHorizonDays = 90) {
  const order = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  const label = (d) => (schedule.weekly[d] || []).map(([a, b]) => `${fmt12(toMin(a))}–${fmt12(toMin(b))}`).join(", ") || "closed";
  // Group consecutive days with identical hours.
  const lines = [];
  for (let i = 0; i < order.length; ) {
    let j = i;
    while (j + 1 < order.length && label(order[j + 1]) === label(order[i])) j++;
    lines.push(`${i === j ? DAY_LABEL[order[i]] : DAY_LABEL[order[i]] + "–" + DAY_LABEL[order[j]]}: ${label(order[i])}`);
    i = j + 1;
  }
  const today = ymd(now), end = ymd(new Date(now.getTime() + holidayHorizonDays * 86400000));
  const hols = (schedule.holidays || []).filter((h) => h.to >= today && h.from <= end).map((h) => {
    const span = h.from === h.to ? h.from : `${h.from} to ${h.to}`;
    const what = h.hours ? "special hours " + h.hours.map(([a, b]) => `${fmt12(toMin(a))}–${fmt12(toMin(b))}`).join(", ") : "closed";
    return `${span}: ${h.name} (${what})`;
  });
  let out = lines.join("\n");
  if (hols.length) out += "\nUPCOMING HOLIDAYS / EXCEPTIONS:\n" + hols.join("\n");
  const sv = (schedule.services || []).map((s) => `${s.name}: ${s.minutes} min`);
  if (sv.length) out += "\nSERVICE DURATIONS:\n" + sv.join("\n");
  if (schedule.bufferMinutes) out += `\nWe leave ${schedule.bufferMinutes} min between appointments.`;
  return out;
}

// Existing active appointments that a closure/holiday would collide with.
function appointmentsOnHoliday(appts, holiday) {
  return appts.filter((a) => ACTIVE(a) && a.date >= holiday.from && a.date <= holiday.to &&
    (!holiday.hours || !holiday.hours.some(([s, e]) => toMin(a.time) >= toMin(s) && toMin(a.time) < toMin(e))));
}

module.exports = {
  DAYS, defaultSchedule, fromLegacyText, validateSchedule, dayInfo, serviceMinutes,
  availableSlots, validateBooking, nextOpening, isOpenNow, nextOpenText, describe, appointmentsOnHoliday,
  parseTimeRange, fmt12,
};
