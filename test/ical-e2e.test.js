// Real server (normal mode) + a local fake calendar server.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { spawn } = require("node:child_process");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");

const procs = [], out = [], dirs = [];
let cal, calPort, calMode = "ok";
const free = () => new Promise((r, j) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); s.on("error", j); });
async function start(env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hisho-ics-")); dirs.push(dir);
  const port = await free();
  const proc = spawn(process.execPath, [path.join(__dirname, "..", "index.js")], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, DEMO_MODE: "false", PORT: String(port), SECRETARY_DATA: path.join(dir, "secretary.json"), BACKUP_AUTO: "false", HISHO_NO_BROWSER: "1", BUSY_STARTUP_DELAY_MS: "999999", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  proc.stdout.on("data", (d) => out.push(String(d))); proc.stderr.on("data", (d) => out.push(String(d))); procs.push(proc);
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + "/health")).ok) break; } catch (_) {} await new Promise((r) => setTimeout(r, 150)); }
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch (_) {}
    return { status: res.status, json, text, headers: res.headers };
  };
  return { base, call };
}

// Dates relative to today so the events always fall inside the 90-day sync window.
const ymdOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const nextDow = (dow, minDays) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + minDays); while (d.getDay() !== dow) d.setDate(d.getDate() + 1); return d; };
const wed = nextDow(3, 2), thu = new Date(wed.getTime() + 86400000), fri = new Date(wed.getTime() + 2 * 86400000);
const compact = (d) => ymdOf(d).replace(/-/g, "");
const ICS = [
  "BEGIN:VCALENDAR", "VERSION:2.0",
  "BEGIN:VEVENT", `DTSTART:${compact(wed)}T100000`, `DTEND:${compact(wed)}T120000`, "SUMMARY:Dentist", "END:VEVENT",
  "BEGIN:VEVENT", `DTSTART;VALUE=DATE:${compact(thu)}`, `DTEND;VALUE=DATE:${compact(new Date(thu.getTime() + 86400000))}`, "SUMMARY:Away", "END:VEVENT",
  "BEGIN:VEVENT", `DTSTART:${compact(fri)}T090000`, `DTEND:${compact(fri)}T093000`, "RRULE:FREQ=WEEKLY;COUNT=3", "SUMMARY:Standup", "END:VEVENT",
  "BEGIN:VEVENT", `DTSTART:${compact(wed)}T150000`, `DTEND:${compact(wed)}T160000`, "RRULE:FREQ=MONTHLY", "SUMMARY:Rent call", "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

before(async () => {
  calPort = await free();
  cal = http.createServer((req, res) => {
    if (calMode === "fail") { res.statusCode = 500; return res.end("nope"); }
    if (calMode === "html") { res.setHeader("content-type", "text/html"); return res.end("<html>not a calendar</html>"); }
    if (req.url.startsWith("/redirect")) { res.statusCode = 302; res.setHeader("location", "/cal.ics"); return res.end(); }
    res.setHeader("content-type", "text/calendar"); res.end(ICS);
  }).listen(calPort);
});
after(() => { procs.forEach((p) => p.kill()); cal && cal.close(); dirs.forEach((d) => { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) {} }); });

test("the feed: private token URL, only active bookings, wrong tokens look like missing pages, reset invalidates the old link", async () => {
  const { base, call } = await start({});
  await call("POST", "/admin/appointments", { customerName: "Aiko Tanaka", phone: "111", service: "Haircut", date: ymdOf(wed), time: "14:00", price: "$30" });
  const cancelled = (await call("POST", "/admin/appointments", { customerName: "Gone Person", phone: "222", service: "Color", date: ymdOf(wed), time: "16:00" })).json;
  await call("PUT", `/admin/appointments/${cancelled.id}`, { status: "cancelled" });
  const info = (await call("GET", "/admin/ical")).json;
  assert.match(info.feedUrl, /^http:\/\/127\.0\.0\.1:\d+\/calendar\/[0-9a-f]{48}\.ics$/);
  assert.equal(info.webcalUrl, info.feedUrl.replace("http:", "webcal:"));
  const feed = await fetch(info.feedUrl);
  assert.equal(feed.status, 200);
  assert.match(feed.headers.get("content-type"), /text\/calendar/);
  const body = await feed.text();
  assert.match(body, /SUMMARY:Haircut — Aiko Tanaka/);
  assert.doesNotMatch(body, /Gone Person/);
  assert.match(body, new RegExp(`DTSTART:${compact(wed)}T140000`));
  const token = info.feedUrl.split("/").pop();
  for (const bad of ["/calendar/" + "0".repeat(48) + ".ics", "/calendar/short.ics", "/calendar/" + token.replace(".ics", "") , "/calendar/..%2Fadmin%2Fbackup.ics", "/calendar/" + token + "x"]) {
    assert.equal((await fetch(base + bad)).status, 404, bad);
  }
  assert.equal((await call("POST", "/admin/ical/reset-link")).status, 200);
  assert.equal((await fetch(info.feedUrl)).status, 404, "the old link stops working");
  assert.notEqual((await call("GET", "/admin/ical")).json.feedUrl, info.feedUrl);
});

test("import: events become busy time, recurring ones expand, unsupported rules are reported, and booking checks respect it", async () => {
  const { call } = await start({ ICS_ALLOW_PRIVATE: "true" });
  const url = `http://127.0.0.1:${calPort}/cal.ics`;
  assert.equal((await call("POST", "/admin/ical/import", { url: "ftp://nope" })).status, 400);
  const r = await call("POST", "/admin/ical/import", { url });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.status.ok, true);
  assert.equal(r.json.status.events, 4);
  assert.equal(r.json.status.recurringSkipped, 1, "the monthly rule is flagged, not guessed");
  const busy = (await call("GET", `/admin/busy?from=${ymdOf(wed)}&to=${ymdOf(thu)}`)).json;
  assert.ok(busy.some((b) => b.summary === "Dentist" && b.start === 600 && b.end === 720));
  assert.ok(busy.some((b) => b.summary === "Away" && b.allDay && b.end === 1440));
  const standups = (await call("GET", "/admin/busy")).json.filter((b) => b.summary === "Standup");
  assert.equal(standups.length, 3, "weekly COUNT=3 expanded");

  // a booking dragged onto the dentist appointment is warned about
  await call("POST", "/admin/appointments", { customerName: "Ben", phone: "333", service: "Haircut", date: ymdOf(new Date(wed.getTime() + 7 * 86400000)), time: "13:00" });
  const b = (await call("GET", "/admin/appointments")).json.find((a) => a.customerName === "Ben");
  const chk = (await call("GET", `/admin/appointments/${b.id}/move-check?date=${ymdOf(wed)}&time=11:00`)).json;
  assert.ok(chk.warnings.some((w) => /Overlaps “Dentist” in your other calendar/.test(w.text)), JSON.stringify(chk.warnings));
  assert.equal((await call("GET", `/admin/appointments/${b.id}/move-check?date=${ymdOf(wed)}&time=13:00`)).json.warnings.length, 0, "a free slot is fine");
  const all = (await call("GET", "/admin/appointments")).json;
  assert.ok(all.every((a) => !a.external && a.phone !== "__busy__"), "imported time never appears as a booking");

  // redirects are followed; the saved address is remembered; clearing it clears the busy time
  assert.equal((await call("POST", "/admin/ical/import", { url: `http://127.0.0.1:${calPort}/redirect` })).status, 200);
  assert.equal((await call("GET", "/admin/ical")).json.importUrl, `http://127.0.0.1:${calPort}/redirect`);
  assert.equal((await call("POST", "/admin/ical/import", { url: "" })).status, 200);
  assert.deepEqual((await call("GET", "/admin/busy")).json, []);
  assert.equal((await call("POST", "/admin/ical/sync")).status, 400);
});

test("failures are explained, and the last good copy of your busy time is kept", async () => {
  const { call } = await start({ ICS_ALLOW_PRIVATE: "true" });
  const url = `http://127.0.0.1:${calPort}/cal.ics`;
  assert.equal((await call("POST", "/admin/ical/import", { url })).status, 200);
  const before = (await call("GET", "/admin/busy")).json.length;
  assert.ok(before > 0);
  calMode = "fail";
  const s = await call("POST", "/admin/ical/sync");
  assert.equal(s.json.ok, false);
  assert.match(s.json.error, /answered 500/);
  assert.equal((await call("GET", "/admin/busy")).json.length, before, "an outage doesn't forget your calendar");
  calMode = "html";
  assert.match((await call("POST", "/admin/ical/sync")).json.error, /didn't return a calendar/);
  const imp = await call("POST", "/admin/ical/import", { url: url + "?again" });
  assert.equal(imp.status, 422);
  assert.ok(imp.json.error && imp.json.status);
  calMode = "ok";
  assert.equal((await call("POST", "/admin/ical/sync")).json.ok, true);
});

test("the importer refuses addresses on this computer or private networks", async () => {
  const { call } = await start({});          // ICS_ALLOW_PRIVATE not set
  for (const u of [`http://127.0.0.1:${calPort}/cal.ics`, "http://localhost/cal.ics", "http://192.168.1.10/cal.ics", "http://169.254.169.254/latest/meta-data", "http://[::1]/x.ics", "http://printer.local/x.ics"]) {
    const r = await call("POST", "/admin/ical/import", { url: u });
    assert.equal(r.status, 422, u + " → " + r.status);
    assert.match(r.json.error, /private network|this computer/, u);
  }
  const st = (await call("GET", "/admin/ical")).json.status;
  assert.equal(st.blocks, 0);
});

test("the servers stayed healthy", () => {
  assert.doesNotMatch(out.join(""), /ReferenceError|TypeError|Unhandled/);
});
