const { test } = require("node:test");
const assert = require("node:assert");
const I = require("../ical");
const S = require("../schedule");
const M = require("../move");

const NOW = new Date("2026-12-01T09:00:00Z");
const appt = (o) => ({ id: "a1", customerName: "Aiko Tanaka", phone: "5551", service: "Haircut", date: "2026-12-08", time: "10:00", status: "booked", createdAt: "2026-12-01T08:00:00Z", ...o });

// ── writing ──
test("feed: valid calendar envelope and one well-formed event per active booking", () => {
  const f = I.buildFeed([appt(), appt({ id: "a2", status: "pending", time: "14:30", service: "Color" })], { name: "Maple, Barbers", minutesFor: (a) => (a.service === "Color" ? 90 : 45), now: NOW });
  assert.ok(f.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n") && f.endsWith("END:VCALENDAR\r\n"));
  assert.match(f, /X-WR-CALNAME:Maple\\, Barbers/);
  assert.equal((f.match(/BEGIN:VEVENT/g) || []).length, 2);
  assert.match(f, /UID:a1@hisho/); assert.match(f, /DTSTART:20261208T100000\r\n/); assert.match(f, /DTEND:20261208T104500\r\n/);
  assert.match(f, /DTEND:20261208T160000\r\n/, "90-minute colour from 14:30");
  assert.match(f, /STATUS:CONFIRMED/); assert.match(f, /STATUS:TENTATIVE/);
  assert.match(f, /SUMMARY:Haircut — Aiko Tanaka/);
  assert.match(f, /DTSTAMP:20261201T090000Z/);
  assert.ok(f.split("\r\n").every((l) => Buffer.byteLength(l) <= 75), "no line over 75 bytes");
  assert.ok(!/[^\r]\n/.test(f), "CRLF everywhere");
});

test("feed: cancelled, no-show and Test Customer bookings are left out; phone is optional; text is escaped", () => {
  const f = I.buildFeed([appt({ id: "x", status: "cancelled" }), appt({ id: "y", status: "no-show" }), appt({ id: "z", phone: "__preview__" }), appt({ id: "ok", customerName: "A;B,C\nD", notes: "line1\nline2" })], { now: NOW });
  assert.equal((f.match(/BEGIN:VEVENT/g) || []).length, 1);
  assert.match(f, /A\;B\\,C\\nD/);
  assert.match(f, /DESCRIPTION:[^\r]*line1\\nline2/);
  assert.match(I.buildFeed([appt()], { now: NOW }), /Phone: 5551/);
  assert.doesNotMatch(I.buildFeed([appt()], { now: NOW, includePhone: false }), /Phone:/);
  assert.equal((I.buildFeed([appt({ date: "nope" })], { now: NOW }).match(/VEVENT/g) || []).length, 0, "an unreadable date is skipped, not fatal");
});

test("feed: a moved booking gets a higher SEQUENCE so subscribed calendars replace the old copy; long text folds on character boundaries", () => {
  const seq = (a) => +/SEQUENCE:(\d+)/.exec(I.buildFeed([a], { now: NOW }))[1];
  assert.ok(seq(appt({ rescheduledAt: "2026-12-03T10:00:00Z" })) > seq(appt()));
  const long = I.buildFeed([appt({ notes: "日本語".repeat(40) })], { now: NOW });
  assert.ok(long.split("\r\n").every((l) => Buffer.byteLength(l) <= 75));
  const unfolded = long.replace(/\r\n /g, "");
  assert.ok(unfolded.includes("日本語".repeat(40)), "unfolding restores the text exactly");
});

// ── reading ──
const cal = (...events) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${events.map((e) => `BEGIN:VEVENT\r\n${e.join("\r\n")}\r\nEND:VEVENT`).join("\r\n")}\r\nEND:VCALENDAR\r\n`;
const win = { from: new Date(2026, 11, 1), to: new Date(2026, 11, 31) };
const parse = (...e) => I.parseIcs(cal(...e), win);

test("reads timed events (floating, UTC and TZID) and all-day events", () => {
  const r = parse(
    ["DTSTART:20261208T093000", "DTEND:20261208T103000", "SUMMARY:Dentist"],
    ["DTSTART;TZID=Asia/Manila:20261209T140000", "DTEND;TZID=Asia/Manila:20261209T150000", "SUMMARY:Call"],
    ["DTSTART;VALUE=DATE:20261210", "DTEND;VALUE=DATE:20261211", "SUMMARY:Holiday"],
  );
  assert.deepEqual(r.blocks[0], { date: "2026-12-08", start: 570, end: 630, summary: "Dentist", allDay: false });
  assert.deepEqual([r.blocks[1].date, r.blocks[1].start, r.blocks[1].end], ["2026-12-09", 840, 900]);
  assert.deepEqual([r.blocks[2].date, r.blocks[2].start, r.blocks[2].end, r.blocks[2].allDay], ["2026-12-10", 0, 1440, true]);
  assert.equal(r.approxTimezones, 1);
  const utc = parse(["DTSTART:20261208T000000Z", "DTEND:20261208T010000Z", "SUMMARY:UTC"]).blocks[0];
  const expectLocal = new Date(Date.UTC(2026, 11, 8, 0, 0)); 
  assert.equal(utc.start, expectLocal.getHours() * 60 + expectLocal.getMinutes(), "UTC converted to local wall-clock");
});

test("skips cancelled and 'free' events; handles DURATION; unfolds wrapped lines and unescapes text", () => {
  const r = parse(
    ["DTSTART:20261208T090000", "DTEND:20261208T100000", "STATUS:CANCELLED", "SUMMARY:Cancelled"],
    ["DTSTART:20261208T110000", "DTEND:20261208T120000", "TRANSP:TRANSPARENT", "SUMMARY:Free"],
    ["DTSTART:20261208T130000", "DURATION:PT1H30M", "SUMMARY:Lunch\\, with\; Sam"],
    ["DTSTART:20261208T150000", "DTEND:20261208T160000", "SUMMARY:A very long", " title that wraps"],
    ["DTSTART:20261208T170000", "SUMMARY:No end, zero length"],
  );
  assert.equal(r.blocks.length, 2);
  assert.deepEqual([r.blocks[0].start, r.blocks[0].end, r.blocks[0].summary], [780, 870, "Lunch, with; Sam"]);
  assert.equal(r.blocks[1].summary, "A very longtitle that wraps");
});

test("multi-day and overnight events split at midnight; the window clips results", () => {
  const r = parse(["DTSTART;VALUE=DATE:20261215", "DTEND;VALUE=DATE:20261218", "SUMMARY:Trip"], ["DTSTART:20261220T220000", "DTEND:20261221T020000", "SUMMARY:Night shift"],
    ["DTSTART:20261130T100000", "DTEND:20261130T110000", "SUMMARY:Before window"], ["DTSTART:20270105T100000", "DTEND:20270105T110000", "SUMMARY:After window"]);
  assert.deepEqual(r.blocks.filter((b) => b.summary === "Trip").map((b) => b.date), ["2026-12-15", "2026-12-16", "2026-12-17"]);
  const night = r.blocks.filter((b) => b.summary === "Night shift");
  assert.deepEqual(night.map((b) => [b.date, b.start, b.end]), [["2026-12-20", 1320, 1440], ["2026-12-21", 0, 120]]);
  assert.ok(!r.blocks.some((b) => /window/.test(b.summary)));
});

test("recurrence: daily and weekly (interval, BYDAY, COUNT, UNTIL, EXDATE); unsupported rules are counted, not guessed", () => {
  const base = ["DTSTART:20261201T090000", "DTEND:20261201T093000"];            // a Tuesday
  const dates = (rule, extra = []) => parse([...base, `RRULE:${rule}`, ...extra, "SUMMARY:Standup"]).blocks.map((b) => b.date);
  assert.deepEqual(dates("FREQ=DAILY;COUNT=3"), ["2026-12-01", "2026-12-02", "2026-12-03"]);
  assert.deepEqual(dates("FREQ=DAILY;INTERVAL=10"), ["2026-12-01", "2026-12-11", "2026-12-21"]);
  assert.deepEqual(dates("FREQ=DAILY;UNTIL=20261205"), ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"], "UNTIL ends the series");
  assert.deepEqual(dates("FREQ=WEEKLY"), ["2026-12-01", "2026-12-08", "2026-12-15", "2026-12-22", "2026-12-29"]);
  assert.deepEqual(dates("FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4"), ["2026-12-02", "2026-12-07", "2026-12-09", "2026-12-14"], "never before the series start (Mon 30 Nov)");
  assert.deepEqual(dates("FREQ=WEEKLY;INTERVAL=2;UNTIL=20261216"), ["2026-12-01", "2026-12-15"]);
  assert.deepEqual(dates("FREQ=WEEKLY;COUNT=3", ["EXDATE:20261208T090000"]), ["2026-12-01", "2026-12-15"], "an excluded occurrence is skipped");
  const dow = parse([...base, "RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR", "SUMMARY:x"]).blocks.map((b) => new Date(b.date + "T00:00:00").getDay());
  assert.deepEqual([...new Set(dow)].sort(), [1, 3, 5]);
  for (const rule of ["FREQ=MONTHLY;BYMONTHDAY=1", "FREQ=YEARLY", "FREQ=WEEKLY;BYSETPOS=1;BYDAY=MO", "FREQ=DAILY;BYDAY=MO"]) {
    const r = parse([...base, `RRULE:${rule}`, "SUMMARY:Rent"]);
    assert.equal(r.recurringSkipped, 1, rule);
    assert.equal(r.blocks.length, 1, rule + ": only the first occurrence is used");
  }
});

test("garbage in, nothing out — never throws", () => {
  for (const junk of ["", "hello", "BEGIN:VEVENT\nEND:VEVENT", "BEGIN:VEVENT\nDTSTART:nonsense\nEND:VEVENT", "\u0000\u0001"]) assert.deepEqual(I.parseIcs(junk).blocks, []);
});

// ── busy blocks affect availability ──
test("busy blocks become pseudo-bookings that block slots (with their own length) and trigger move warnings", () => {
  const sch = { ...S.defaultSchedule("Mon-Sat 9AM-6PM"), services: [{ name: "Haircut", minutes: 45 }], bufferMinutes: 0 };
  const busy = I.blocksToAppointments([{ date: "2026-12-08", start: 600, end: 720, summary: "Dentist", allDay: false }]);   // Tue 10:00–12:00
  assert.deepEqual(busy[0], { id: "busy-0", date: "2026-12-08", time: "10:00", minutes: 120, status: "booked", service: "__busy__", customerName: "Dentist", phone: "__busy__", external: true });
  const slots = S.availableSlots(sch, "2026-12-08", busy, { service: "Haircut", slotMinutes: 30 }).slots.map((x) => x.time);
  assert.deepEqual(slots.slice(0, 3), ["09:00", "12:00", "12:30"], "09:00 (to 09:45) fits before the block; nothing starts inside 10:00–12:00, nor in the 45 minutes before it");
  assert.ok(!slots.includes("09:30") && !slots.includes("10:00") && !slots.includes("11:30"));
  assert.equal(S.validateBooking(sch, busy, { date: "2026-12-08", time: "10:30", service: "Haircut" }).ok, false);
  assert.equal(S.validateBooking(sch, busy, { date: "2026-12-08", time: "12:00", service: "Haircut" }).ok, true);
  const w = M.checkMove(sch, busy, appt({ id: "m" }), { date: "2026-12-08", time: "11:00" }, 30, new Date("2026-12-01T00:00:00")).warnings[0];
  assert.match(w.text, /Overlaps “Dentist” in your other calendar at 10:00 AM/);
  const allDay = I.blocksToAppointments([{ date: "2026-12-09", start: 0, end: 1440, summary: "Away", allDay: true }]);
  assert.deepEqual(S.availableSlots(sch, "2026-12-09", allDay, { slotMinutes: 30 }).slots, [], "an all-day event blocks the whole day");
});

test("URL safety helpers", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.1", "192.168.1.5", "169.254.169.254", "0.0.0.0", "::1", "fd00::1", "fe80::1", "100.64.0.1", "224.0.0.1", "not-an-ip"]) assert.equal(I.isPrivateIp(ip), true, ip);
  for (const ip of ["8.8.8.8", "142.250.1.1", "172.32.0.1", "2607:f8b0::1"]) assert.equal(I.isPrivateIp(ip), false, ip);
  assert.equal(I.normalizeUrl("webcal://calendar.google.com/x.ics"), "https://calendar.google.com/x.ics");
  assert.equal(I.normalizeUrl("  https://a.b/c.ics "), "https://a.b/c.ics");
  for (const bad of ["file:///etc/passwd", "ftp://x/y", "javascript:alert(1)", "nonsense", "", null]) assert.equal(I.normalizeUrl(bad), null, String(bad));
});
