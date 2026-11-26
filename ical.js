// ── Calendar sync via iCal ────────────────────────────────────────────────────
// No OAuth, no Google/Microsoft account needed on our side — just the iCal format every calendar app speaks.
//   buildFeed()  – Hisho's bookings as a read-only .ics feed you subscribe to from Google/Apple/Outlook.
//   parseIcs()   – a calendar's .ics (Google's "secret address in iCal format", Outlook's published link…)
//                  turned into busy blocks, so Hisho never offers a time you're already booked for.
// Pure: no I/O. Times are "floating" local times (what the wall clock says), like the rest of Hisho.

const CRLF = "\r\n";
const p2 = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

// ── Writing ───────────────────────────────────────────────────────────────────
const esc = (s) => String(s ?? "").replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

// Lines longer than 75 bytes must be folded (RFC 5545), without splitting a multi-byte character.
function fold(line) {
  const out = []; let cur = "", bytes = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    if (bytes + b > 75) { out.push(cur); cur = " " + ch; bytes = 1 + b; } else { cur += ch; bytes += b; }
  }
  out.push(cur);
  return out.join(CRLF);
}

const local = (d) => `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}T${p2(d.getHours())}${p2(d.getMinutes())}00`;
const utcStamp = (d) => `${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}T${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}${p2(d.getUTCSeconds())}Z`;

// appts → .ics text. minutesFor(appt) gives each booking's length. Cancelled / no-show bookings are left out,
// so subscribed calendars drop them on their next refresh.
function buildFeed(appts, { name = "Hisho bookings", minutesFor = () => 30, now = new Date(), includePhone = true } = {}) {
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Hisho//Bookings//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    `X-WR-CALNAME:${esc(name)}`, "REFRESH-INTERVAL;VALUE=DURATION:PT15M", "X-PUBLISHED-TTL:PT15M",
  ];
  for (const a of appts) {
    if (!a || a.phone === "__preview__" || ["cancelled", "no-show"].includes(a.status)) continue;
    const start = new Date(`${a.date}T${a.time}:00`);
    if (isNaN(start)) continue;
    const end = new Date(start.getTime() + Math.max(5, minutesFor(a)) * 60000);
    const changed = Date.parse(a.rescheduledAt || a.createdAt || "") || start.getTime();
    const desc = [a.service, a.customerName && `Customer: ${a.customerName}`, includePhone && a.phone && `Phone: ${a.phone}`, a.price && `Price: ${a.price}`, a.notes, a.status === "pending" ? "Waiting for your confirmation" : null].filter(Boolean).join("\n");
    lines.push(
      "BEGIN:VEVENT",
      `UID:${a.id}@hisho`,
      `DTSTAMP:${utcStamp(now)}`,
      `LAST-MODIFIED:${utcStamp(new Date(changed))}`,
      `SEQUENCE:${Math.floor(changed / 1000)}`,                    // rises whenever a booking is moved, so clients replace the old copy
      `DTSTART:${local(start)}`, `DTEND:${local(end)}`,
      `SUMMARY:${esc(`${a.service || "Appointment"} — ${a.customerName || a.phone || "customer"}`)}`,
      `DESCRIPTION:${esc(desc)}`,
      ...(a.location ? [`LOCATION:${esc(a.location)}`] : []),
      `STATUS:${a.status === "pending" ? "TENTATIVE" : "CONFIRMED"}`,
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join(CRLF) + CRLF;
}

// ── Reading ───────────────────────────────────────────────────────────────────
const unfold = (t) => String(t).replace(/\r?\n[ \t]/g, "");
const unesc = (s) => String(s).replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1");

function parseLine(line) {
  const i = line.indexOf(":");
  if (i < 0) return null;
  const head = line.slice(0, i), value = line.slice(i + 1);
  const [name, ...params] = head.split(";");
  const p = {};
  params.forEach((x) => { const [k, v] = x.split("="); if (k) p[k.toUpperCase()] = (v || "").replace(/^"|"$/g, ""); });
  return { name: name.toUpperCase(), params: p, value };
}

// "20261207T093000Z" → Date (converted to local wall-clock), "20261207T093000" → local, "20261207" → all-day.
function parseWhen(value, params = {}) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(String(value).trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  if (h === undefined) return { date: new Date(+y, +mo - 1, +d), allDay: true };
  if (z) return { date: new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s || 0))), allDay: false };
  return { date: new Date(+y, +mo - 1, +d, +h, +mi, +(s || 0)), allDay: false, tzid: params.TZID || null };
}

function parseDuration(v) {
  const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(v).trim());
  if (!m) return null;
  return ((+m[1] || 0) * 7 * 1440 + (+m[2] || 0) * 1440 + (+m[3] || 0) * 60 + (+m[4] || 0) + (+m[5] || 0) / 60) * 60000;
}

const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

// Instances of an event inside [from, to). Supports DAILY and WEEKLY (with INTERVAL, BYDAY, COUNT, UNTIL, EXDATE).
// Anything fancier returns just the first instance and flags `unsupported`.
function instances(startDate, rrule, exdates, from, to) {
  const out = [], push = (d) => { if (!exdates.has(ymd(d) + "T" + p2(d.getHours()) + p2(d.getMinutes()))) out.push(d); };
  if (!rrule) { out.push(startDate); return { list: out, unsupported: false }; }
  const r = Object.fromEntries(rrule.split(";").map((x) => x.split("=")));
  const interval = Math.max(1, parseInt(r.INTERVAL, 10) || 1);
  const count = r.COUNT ? parseInt(r.COUNT, 10) : Infinity;
  const until = r.UNTIL ? parseWhen(r.UNTIL)?.date : null;
  if (!["DAILY", "WEEKLY"].includes(r.FREQ)) { return { list: [startDate], unsupported: true }; }
  if (r.BYMONTHDAY || r.BYSETPOS || r.BYMONTH || r.BYYEARDAY || r.BYWEEKNO) return { list: [startDate], unsupported: true };
  const byday = r.BYDAY ? r.BYDAY.split(",").map((x) => DAYS.indexOf(x.replace(/^[-+\d]+/, ""))) : null;
  if (byday && byday.some((d) => d < 0)) return { list: [startDate], unsupported: true };
  if (r.FREQ === "DAILY" && byday) return { list: [startDate], unsupported: true };

  let n = 0;
  const base = startOfDay(startDate), tod = [startDate.getHours(), startDate.getMinutes()];
  const at = (day) => { const d = new Date(day); d.setHours(tod[0], tod[1], 0, 0); return d; };
  for (let step = 0; step < 4000; step++) {
    let candidates;
    if (r.FREQ === "DAILY") candidates = [at(addDays(base, step * interval))];
    else {
      const weekStart = addDays(base, -base.getDay() + step * 7 * interval);          // weeks start on Sunday
      const days = byday || [startDate.getDay()];
      candidates = days.slice().sort((a, b) => a - b).map((dow) => at(addDays(weekStart, dow)));
    }
    for (const c of candidates) {
      if (c < startDate) continue;
      if (until && c > until) return { list: out, unsupported: false };
      if (++n > count) return { list: out, unsupported: false };
      if (c >= to) return { list: out, unsupported: false };
      if (c >= from) push(c);
    }
  }
  return { list: out, unsupported: false };
}

// → { blocks:[{ date, start, end, summary, allDay }], events, recurringSkipped, approxTimezones }
//    start/end are minutes from midnight on `date` (a block never crosses midnight).
function parseIcs(text, { from = startOfDay(new Date()), to = addDays(startOfDay(new Date()), 90) } = {}) {
  const lines = unfold(text).split(/\r?\n/);
  const events = [];
  let cur = null;
  for (const raw of lines) {
    if (raw === "BEGIN:VEVENT") { cur = []; continue; }
    if (raw === "END:VEVENT") { if (cur) events.push(cur); cur = null; continue; }
    if (cur) { const p = parseLine(raw); if (p) cur.push(p); }
  }
  const stats = { blocks: [], events: 0, recurringSkipped: 0, approxTimezones: 0 };
  for (const props of events) {
    const get = (n) => props.find((p) => p.name === n);
    if ((get("STATUS")?.value || "").toUpperCase() === "CANCELLED") continue;
    if ((get("TRANSP")?.value || "").toUpperCase() === "TRANSPARENT") continue;      // marked "free": doesn't block
    const ds = get("DTSTART"); if (!ds) continue;
    const s = parseWhen(ds.value, ds.params); if (!s) continue;
    let endMs;
    const de = get("DTEND"), dur = get("DURATION");
    if (de) { const e = parseWhen(de.value, de.params); if (e) endMs = e.date.getTime() - s.date.getTime(); }
    else if (dur) endMs = parseDuration(dur.value);
    if (endMs === undefined || endMs === null) endMs = s.allDay ? 86400000 : 0;
    if (endMs <= 0) continue;
    if (s.tzid) stats.approxTimezones++;
    stats.events++;
    const summary = unesc(get("SUMMARY")?.value || "Busy").slice(0, 80);
    const exd = new Set(props.filter((p) => p.name === "EXDATE").flatMap((p) => p.value.split(",")).map((v) => { const w = parseWhen(v); return w ? ymd(w.date) + "T" + p2(w.date.getHours()) + p2(w.date.getMinutes()) : null; }).filter(Boolean));
    const { list, unsupported } = instances(s.date, get("RRULE")?.value, exd, startOfDay(addDays(from, -1)), addDays(to, 1));
    if (unsupported) stats.recurringSkipped++;
    for (const st of list) {
      const en = new Date(st.getTime() + endMs);
      for (let day = startOfDay(st); day < en; day = addDays(day, 1)) {         // split across midnights
        if (day < from || day >= to) continue;
        const dayEnd = addDays(day, 1);
        const a = Math.max(st.getTime(), day.getTime()), b = Math.min(en.getTime(), dayEnd.getTime());
        if (b <= a) continue;
        stats.blocks.push({ date: ymd(day), start: Math.round((a - day.getTime()) / 60000), end: Math.round((b - day.getTime()) / 60000), summary, allDay: s.allDay });
      }
    }
  }
  stats.blocks.sort((x, y) => x.date.localeCompare(y.date) || x.start - y.start);
  return stats;
}

// Busy blocks as pseudo-bookings the availability logic already understands.
function blocksToAppointments(blocks) {
  return blocks.map((b, i) => ({
    id: `busy-${i}`, date: b.date, time: `${p2(Math.floor(b.start / 60))}:${p2(b.start % 60)}`, minutes: b.end - b.start,
    status: "booked", service: "__busy__", customerName: b.summary || "Busy", phone: "__busy__", external: true,
  }));
}

// ── Safety for fetching a URL the owner typed ─────────────────────────────────
function isPrivateIp(ip) {
  const v = String(ip).toLowerCase();
  if (v.includes(":")) return v === "::1" || v === "::" || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || v.startsWith("::ffff:127.") || v.startsWith("::ffff:10.") || v.startsWith("::ffff:192.168.");
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(v);
  if (!m) return true;
  const [a, b] = [+m[1], +m[2]];
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

// webcal:// is just https:// for calendar apps.
function normalizeUrl(u) {
  const s = String(u || "").trim().replace(/^webcal:\/\//i, "https://");
  try { const url = new URL(s); return /^https?:$/.test(url.protocol) ? url.toString() : null; } catch (_) { return null; }
}

module.exports = { buildFeed, parseIcs, blocksToAppointments, isPrivateIp, normalizeUrl, fold, esc };
