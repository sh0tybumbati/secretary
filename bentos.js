// ── Bentos: small metric widgets ──────────────────────────────────────────────
// A bento is a declarative *spec* (never code), so the AI can safely create new
// ones: it picks a data source, a measure, filters and a display, and this module
// validates and computes it. Pure functions, no I/O — index.js loads the data.

const SOURCES = ["appointments", "payments", "feedback", "messages", "manual"];
const MEASURES = ["count", "sum", "avg", "rate"];
const WHENS = ["past", "upcoming", "created"];
const GROUPS = ["day", "weekday", "hour", "service", "status"];
const DISPLAYS = ["number", "bar", "line", "list"];
const SIZES = ["s", "m", "l"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const parsePrice = (s) => parseFloat(String(s ?? "").replace(/[^0-9.]/g, "")) || 0;
const p2 = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const isoDate = (iso) => { const d = new Date(iso); return isNaN(d) ? null : ymd(d); };

// Clean + clamp a user/AI supplied spec. Returns { ok, spec } or { ok:false, error }.
function validateSpec(input) {
  const s = input || {};
  const pick = (v, allowed, dflt) => (allowed.includes(v) ? v : dflt);
  const title = String(s.title || "").trim().slice(0, 60);
  if (!title) return { ok: false, error: "title is required" };
  if (s.source !== undefined && !SOURCES.includes(s.source)) return { ok: false, error: `source must be one of ${SOURCES.join(", ")}` };
  const source = pick(s.source, SOURCES, "appointments");
  if (s.measure !== undefined && !MEASURES.includes(s.measure)) return { ok: false, error: `measure must be one of ${MEASURES.join(", ")}` };
  const measure = pick(s.measure, MEASURES, "count");
  if (s.groupBy && !GROUPS.includes(s.groupBy)) return { ok: false, error: `groupBy must be one of ${GROUPS.join(", ")}` };
  const rangeDays = Math.min(365, Math.max(1, Math.round(Number(s.rangeDays)) || 30));
  const spec = {
    title,
    emoji: String(s.emoji || "").slice(0, 4),
    source,
    measure,
    when: pick(s.when, WHENS, "past"),
    rangeDays,
    filter: {},
    groupBy: s.groupBy && measure !== "rate" ? s.groupBy : null,
    display: pick(s.display, DISPLAYS, "number"),
    size: pick(s.size, SIZES, "s"),
    compare: s.compare === true || s.compare === "true",
  };
  const f = s.filter || {};
  if (f.status) spec.filter.status = String(f.status).slice(0, 40);
  if (f.service) spec.filter.service = String(f.service).slice(0, 80);
  // sum/avg need a numeric source; counts and rates work anywhere.
  if ((measure === "sum" || measure === "avg") && source === "messages") return { ok: false, error: "messages can only be counted" };
  // Groupings that only make sense for some sources.
  if (spec.groupBy === "service" && source !== "appointments") spec.groupBy = null;
  // A series needs a chart display; a single number needs "number".
  if (spec.groupBy && spec.display === "number") spec.display = "bar";
  if (!spec.groupBy && spec.display !== "number") spec.display = "number";
  if (source === "manual") {
    spec.measure = measure === "avg" ? "avg" : "sum";
    spec.when = "past";
  }
  return { ok: true, spec };
}

// Normalise any source into rows { date, hour, weekday, service, status, value }.
function rowsFor(spec, data) {
  const out = [];
  const add = (date, o) => {
    if (!date) return;
    const d = new Date(date + "T00:00:00");
    out.push({ date, hour: o.hour ?? null, weekday: (d.getDay() + 6) % 7, service: o.service || "", status: o.status || "", value: o.value ?? 1 });
  };
  switch (spec.source) {
    case "appointments":
      for (const a of data.appointments || []) {
        if (!a || a.phone === "__preview__") continue;
        const date = spec.when === "created" ? isoDate(a.createdAt) : a.date;
        const hour = a.time ? parseInt(String(a.time).slice(0, 2), 10) : null;
        add(date, { hour, service: a.service, status: a.status || "booked", value: parsePrice(a.price) });
      }
      break;
    case "payments":
      for (const p of data.payments || []) add(p.date || isoDate(p.createdAt), { status: p.type, value: Number(p.amount) || 0 });
      break;
    case "feedback":
      for (const f of data.feedback || []) add(isoDate(f.createdAt), { value: Number(f.rating) || 0 });
      break;
    case "messages":
      for (const m of data.messages || []) add(isoDate(m.ts), { hour: new Date(m.ts).getHours(), status: m.role });
      break;
    case "manual":
      for (const e of spec.entries || []) add(e.date, { value: Number(e.value) || 0 });
      break;
  }
  return out;
}

function windowFor(spec, today) {
  const n = spec.rangeDays;
  const upcoming = spec.source === "appointments" && spec.when === "upcoming";
  const start = upcoming ? today : addDays(today, -(n - 1));
  const end = upcoming ? addDays(today, n - 1) : today;
  return { start, end, n, upcoming };
}

function measureOf(rows, spec, allInWindow) {
  const matches = rows.filter((r) =>
    (!spec.filter.status || r.status === spec.filter.status) &&
    (!spec.filter.service || r.service.toLowerCase() === spec.filter.service.toLowerCase()));
  switch (spec.measure) {
    case "sum": return matches.reduce((s, r) => s + r.value, 0);
    case "avg": return matches.length ? matches.reduce((s, r) => s + r.value, 0) / matches.length : null;
    case "rate": return allInWindow.length ? (matches.length / allInWindow.length) * 100 : null;
    default: return matches.length;
  }
}

function unitFor(spec) {
  if (spec.measure === "rate") return "%";
  if (spec.measure === "sum" && (spec.source === "payments" || spec.source === "appointments")) return "$";
  if (spec.measure === "avg" && spec.source === "feedback") return "★";
  return "";
}

const round = (v) => (v === null ? null : Math.round(v * 100) / 100);

// compute(spec, data, now) → { value, unit, delta?, series?, empty }
function compute(spec, data, now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const w = windowFor(spec, today);
  const all = rowsFor(spec, data);
  const inRange = (rows, start, end) => rows.filter((r) => r.date >= ymd(start) && r.date <= ymd(end));
  const cur = inRange(all, w.start, w.end);
  const result = { unit: unitFor(spec), empty: cur.length === 0 };

  if (spec.groupBy) {
    let groups = [];
    if (spec.groupBy === "day") {
      for (let i = 0; i < w.n; i++) groups.push({ key: ymd(addDays(w.start, i)), label: ymd(addDays(w.start, i)).slice(5) });
      groups.forEach((g) => (g.rows = cur.filter((r) => r.date === g.key)));
    } else if (spec.groupBy === "weekday") {
      groups = WEEKDAYS.map((label, i) => ({ key: i, label, rows: cur.filter((r) => r.weekday === i) }));
    } else if (spec.groupBy === "hour") {
      const hours = [...new Set(cur.map((r) => r.hour).filter((h) => h !== null))].sort((a, b) => a - b);
      groups = hours.map((h) => ({ key: h, label: `${p2(h)}:00`, rows: cur.filter((r) => r.hour === h) }));
    } else {
      const field = spec.groupBy; // service | status
      const keys = [...new Set(cur.map((r) => r[field] || "(none)"))];
      groups = keys.map((k) => ({ key: k, label: k, rows: cur.filter((r) => (r[field] || "(none)") === k) }));
    }
    let series = groups.map((g) => ({ label: g.label, value: round(measureOf(g.rows, spec, g.rows)) ?? 0 }));
    if (spec.groupBy === "service" || spec.groupBy === "status") series = series.sort((a, b) => b.value - a.value).slice(0, 8);
    result.series = series;
    result.value = round(series.reduce((s, x) => s + x.value, 0));
    result.empty = cur.length === 0;
    return result;
  }

  result.value = round(measureOf(cur, spec, cur));
  if (spec.compare && !w.upcoming) {
    const prev = inRange(all, addDays(w.start, -w.n), addDays(w.start, -1));
    const pv = round(measureOf(prev, spec, prev));
    if (pv !== null && result.value !== null) {
      result.delta = round(result.value - pv);
      result.deltaPct = pv ? round(((result.value - pv) / Math.abs(pv)) * 100) : null;
    }
  }
  return result;
}

// Ready-made bentos. `relevant(data)` keeps suggestions grounded in what exists.
const PRESETS = [
  { key: "today", why: "What's on the schedule right now.", spec: { title: "Today's bookings", emoji: "📅", source: "appointments", measure: "count", rangeDays: 1, display: "number" } },
  { key: "upcoming7", why: "How full the next week looks.", spec: { title: "Next 7 days", emoji: "🗓️", source: "appointments", when: "upcoming", rangeDays: 7, display: "number" } },
  { key: "bookings30", why: "Booking momentum vs the previous 30 days.", spec: { title: "Bookings (30d)", emoji: "📈", source: "appointments", when: "created", rangeDays: 30, compare: true } },
  { key: "revenue30", why: "Value of appointments in the last 30 days.", relevant: (d) => (d.appointments || []).some((a) => parsePrice(a.price) > 0), spec: { title: "Revenue (30d)", emoji: "💰", source: "appointments", measure: "sum", rangeDays: 30, compare: true } },
  { key: "received30", why: "Cash actually received.", relevant: (d) => (d.payments || []).length > 0, spec: { title: "Cash received (30d)", emoji: "💵", source: "payments", measure: "sum", filter: { status: "received" }, rangeDays: 30, compare: true } },
  { key: "noshow", why: "Spot no-show problems early.", spec: { title: "No-show rate (90d)", emoji: "🙈", source: "appointments", measure: "rate", filter: { status: "no-show" }, rangeDays: 90 } },
  { key: "cancel", why: "How many bookings fall through.", spec: { title: "Cancellation rate (90d)", emoji: "❌", source: "appointments", measure: "rate", filter: { status: "cancelled" }, rangeDays: 90 } },
  { key: "rating", why: "Customer satisfaction.", relevant: (d) => (d.feedback || []).length > 0, spec: { title: "Avg rating (90d)", emoji: "⭐", source: "feedback", measure: "avg", rangeDays: 90 } },
  { key: "services", why: "Which services earn their keep.", spec: { title: "Top services (90d)", emoji: "🏆", source: "appointments", rangeDays: 90, groupBy: "service", display: "list", size: "m" } },
  { key: "weekday", why: "Which days are busiest.", spec: { title: "Busiest weekdays (90d)", emoji: "📊", source: "appointments", rangeDays: 90, groupBy: "weekday", display: "bar", size: "m" } },
  { key: "hours", why: "Which hours to staff.", spec: { title: "Busiest hours (90d)", emoji: "⏰", source: "appointments", rangeDays: 90, groupBy: "hour", display: "bar", size: "m" } },
  { key: "msgs", why: "Inbound message volume.", relevant: (d) => (d.messages || []).length > 0, spec: { title: "Messages per day (14d)", emoji: "💬", source: "messages", filter: { status: "user" }, rangeDays: 14, groupBy: "day", display: "line", size: "m" } },
  { key: "walkins", why: "A counter you tick yourself — e.g. walk-ins.", spec: { title: "Walk-ins (30d)", emoji: "🚶", source: "manual", measure: "sum", rangeDays: 30 } },
];

function titleKey(t) { return String(t || "").trim().toLowerCase(); }

// Presets that fit the data and aren't already on the board.
function suggestions(data, existing = []) {
  const have = new Set(existing.map((b) => titleKey(b.title)));
  return PRESETS
    .filter((p) => !p.relevant || p.relevant(data))
    .map((p) => ({ key: p.key, why: p.why, ...validateSpec(p.spec) }))
    .filter((p) => p.ok && !have.has(titleKey(p.spec.title)))
    .map((p) => ({ key: p.key, why: p.why, spec: p.spec }));
}

const DEFAULT_KEYS = ["today", "upcoming7", "bookings30", "noshow"];
function defaultBentos(makeId) {
  return DEFAULT_KEYS.map((k) => {
    const p = PRESETS.find((x) => x.key === k);
    return { id: makeId(), createdBy: "default", ...validateSpec(p.spec).spec };
  });
}

module.exports = { validateSpec, compute, suggestions, defaultBentos, PRESETS, SOURCES, MEASURES, WHENS, GROUPS, DISPLAYS, SIZES };
