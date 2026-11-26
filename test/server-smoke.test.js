// Boots the REAL server (demo mode, scripted assistant, random port) and exercises the admin API.
// Unit tests can't catch a ReferenceError in a route handler; this can.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { spawn } = require("node:child_process");
const net = require("node:net");
const path = require("node:path");

let proc, base, cookie = "";
const out = [];

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => resolve(p)); });
    s.on("error", reject);
  });
}

async function call(method, url, body) {
  const res = await fetch(base + url, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) {}
  return { status: res.status, json, text };
}

before(async () => {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  proc = spawn(process.execPath, [path.join(__dirname, "..", "index.js")], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, DEMO_MODE: "true", PORT: String(port), SECRETARY_DATA: path.join(require("os").tmpdir(), `hisho-smoke-${port}.json`) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  proc.stdout.on("data", (d) => out.push(String(d)));
  proc.stderr.on("data", (d) => out.push(String(d)));
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(base + "/health")).ok) return; } catch (_) {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("server did not start:\n" + out.join(""));
});

after(() => { if (proc) proc.kill(); });

test("every admin GET endpoint answers 200 with JSON", async () => {
  const gets = ["/admin/logs", "/admin/appointments", "/admin/accounts", "/admin/cashflow", "/admin/analytics", "/admin/kb", "/admin/kb/pending",
    "/admin/instructions", "/admin/settings", "/admin/feedback", "/admin/bentos", "/admin/bentos/suggestions", "/admin/escalations", "/admin/schedule",
    "/admin/digest/preview", "/admin/models", "/admin/update", "/demo/info", "/health"];
  for (const url of gets) {
    const r = await call("GET", url);
    assert.equal(r.status, 200, `${url} → ${r.status} ${r.text.slice(0, 200)}`);
    assert.ok(r.json !== null, `${url} returned non-JSON`);
  }
});

test("Test Customer chat: greeting, booking flow pieces, escalation", async () => {
  const hi = await call("POST", "/admin/simulate", { message: "Hi!" });
  assert.equal(hi.status, 200, hi.text);
  assert.equal(hi.json.interactive.type, "buttons");
  const gift = await call("POST", "/admin/simulate", { message: "Do you sell gift cards?" });
  assert.equal(gift.json.escalated, true);
  const esc = await call("GET", "/admin/escalations");
  assert.ok(esc.json.items.some((e) => e.name === "You (Test Customer)"));
});

test("Boss Chat (the route that once referenced a removed variable) works and keeps history", async () => {
  const a = await call("POST", "/admin/chat", { message: "Track my cancellations" });
  assert.equal(a.status, 200, a.text);
  assert.match(a.json.reply, /added/i);
  const b = await call("POST", "/admin/chat", { message: "show my schedule" });
  assert.equal(b.status, 200, b.text);
  assert.match(b.json.reply, /Mon–Fri/);
  const list = await call("GET", "/admin/bentos");
  assert.ok(list.json.some((x) => /Cancellation/.test(x.title)));
});

test("write endpoints: instructions, KB gaps, bentos, escalation replies, reset", async () => {
  assert.equal((await call("POST", "/admin/instructions", { instruction: "be kind" })).status, 200);
  const gaps = await call("GET", "/admin/kb/pending");
  const gap = gaps.json.items[0];
  const draft = await call("POST", `/admin/kb/pending/${gap.id}/draft`);
  assert.equal(draft.status, 200, draft.text);
  const resolve = await call("POST", `/admin/kb/pending/${gap.id}/resolve`, { answer: "Yes, we do." });
  assert.equal(resolve.status, 200, resolve.text);
  const ai = await call("POST", "/admin/bentos/ai", { prompt: "show me revenue" });
  assert.equal(ai.status, 200, ai.text);
  const esc = (await call("GET", "/admin/escalations")).json.items.find((e) => e.status === "open");
  const reply = await call("POST", `/admin/escalations/${esc.id}/reply`, { message: "On it!" });
  assert.equal(reply.status, 200, reply.text);
  assert.equal((await call("POST", "/demo/reset")).status, 200);
  assert.ok((await call("GET", "/admin/appointments")).json.length > 100);
});

test("demo guardrails: read-only settings, no webhook", async () => {
  const r = await call("POST", "/admin/settings", { BUSINESS_NAME: "HACKED" });
  assert.match(r.json.message, /demo/i);
  assert.equal((await call("GET", "/admin/settings")).json.BUSINESS_NAME, "Sakura Hair Studio");
  assert.equal((await call("POST", "/webhook", {})).status, 404);
});

test("server logged no uncaught errors", () => {
  const log = out.join("");
  assert.doesNotMatch(log, /ReferenceError|TypeError|Unhandled|at .*index\.js/i, log.slice(-800));
});

test("chats report what the AI did (chips data), for customers and the owner", async () => {
  await call("POST", "/demo/reset");
  await call("POST", "/admin/simulate", { message: "I'd like to book a haircut" });
  const slots = await call("POST", "/admin/simulate", { message: "Wednesday" });
  assert.deepEqual(slots.json.actions.map((a) => a.icon), ["👆"]);
  assert.match(slots.json.actions[0].text, /^Offered \d+ times on /);
  const gift = await call("POST", "/admin/simulate", { message: "Do you sell gift cards?" });
  assert.equal(gift.json.actions[0].tone, "warn");
  assert.match(gift.json.actions[0].text, /knowledge gap/);
  const owner = await call("POST", "/admin/chat", { message: "we're closed Dec 24 to 26" });
  assert.equal(owner.json.actions[0].icon, "🗓️");
  assert.match(owner.json.actions[0].text, /^Closed Dec 24–Dec 26/);
  const plain = await call("POST", "/admin/simulate", { message: "Thanks!" });
  assert.deepEqual(plain.json.actions, []);
});

test("setup checklist is hidden in the demo and the dismiss endpoint works", async () => {
  assert.deepEqual((await call("GET", "/admin/setup")).json, { hidden: true });
  assert.equal((await call("POST", "/admin/setup/dismiss", { dismissed: true })).status, 200);
});

test("command-palette search finds customers, bookings, gaps and bentos; empty query is empty", async () => {
  const gaps = await call("GET", "/admin/search?q=bridal");
  assert.equal(gaps.status, 200, gaps.text);
  assert.ok(gaps.json.results.some((r) => r.type === "gap" && /bridal/i.test(r.title)));
  const rev = await call("GET", "/admin/search?q=revenue");
  assert.ok(rev.json.results.some((r) => r.type === "bento"));
  const aiko = await call("GET", "/admin/search?q=" + encodeURIComponent("aiko haircut"));
  assert.ok(aiko.json.results.some((r) => r.type === "appointment" && r.target.id && r.target.date));
  assert.deepEqual((await call("GET", "/admin/search?q=")).json.results, []);
  assert.deepEqual((await call("GET", "/admin/search?q=qqqqqqqq")).json.results, []);
});

test("human takeover: Test Customer goes quiet, lands in Needs you, owner reply is relayed, hand-back restores the bot", async () => {
  await call("POST", "/demo/reset");
  assert.equal((await call("GET", "/admin/takeovers")).json.takeovers.length, 0);
  assert.equal((await call("POST", "/admin/takeover", {})).status, 400);

  const on = await call("POST", "/admin/takeover", { phone: "__preview__", active: true });
  assert.equal(on.status, 200);
  assert.ok(on.json.takeover.resumesAt);
  assert.equal((await call("GET", "/admin/takeovers")).json.takeovers[0].phone, "__preview__");

  const held = await call("POST", "/admin/simulate", { message: "Hello? Anyone there?" });
  assert.equal(held.json.held, true);
  assert.equal(held.json.reply, "");
  assert.deepEqual(held.json.actions, []);

  const inbox = (await call("GET", "/admin/escalations")).json;
  const item = inbox.items.find((e) => e.phone === "__preview__" && e.status === "open");
  assert.ok(item, "held message is waiting in Needs you");
  assert.equal(item.name, "You (Test Customer)");
  assert.ok(item.takeover && item.takeover.resumesAt);
  assert.match(item.reason, /taken over/);

  const before = new Date(Date.now() - 1000).toISOString();
  assert.equal((await call("POST", `/admin/escalations/${item.id}/reply`, { message: "Hi, it's the owner — one sec!" })).status, 200);
  const relayed = (await call("GET", "/admin/preview/owner-messages?after=" + encodeURIComponent(before))).json;
  assert.deepEqual(relayed.messages.map((m) => m.content), ["Hi, it's the owner — one sec!"]);
  assert.ok(relayed.takeover, "replying keeps the takeover alive");

  const off = await call("POST", "/admin/takeover", { phone: "__preview__", active: false });
  assert.equal(off.json.takeover, null);
  const back = await call("POST", "/admin/simulate", { message: "Hi!" });
  assert.equal(back.json.held, undefined);
  assert.equal(back.json.interactive.type, "buttons", "Hisho is back");
});

test("takeover auto-resume hours is a setting the dashboard can read", async () => {
  assert.equal((await call("GET", "/admin/settings")).json.TAKEOVER_AUTO_RESUME_HOURS, "12");
  assert.equal((await call("GET", "/admin/takeovers")).json.autoResumeHours, 12);
});

test("drag-to-reschedule: check warns, move applies, resets reminders, notifies, and guards bad input", async () => {
  await call("POST", "/demo/reset");
  const all = (await call("GET", "/admin/appointments")).json;
  const today = new Date().toISOString().slice(0, 10);
  const appt = all.find((a) => a.status === "booked" && a.date > today && !a.reminded24h);
  assert.ok(appt);
  // a Sunday is closed in the demo schedule
  const d = new Date(appt.date + "T00:00:00"); while (d.getDay() !== 0) d.setDate(d.getDate() + 1);
  const sunday = d.toISOString().slice(0, 10);
  const q = (date, time) => `/admin/appointments/${appt.id}/move-check?date=${date}&time=${time}`;
  const warn = await call("GET", q(sunday, "10:00"));
  assert.equal(warn.status, 200, warn.text);
  assert.equal(warn.json.warnings[0].type, "closed");
  assert.match(warn.json.message, new RegExp("^Hi " + appt.customerName.split(" ")[0]));
  assert.equal(warn.json.canNotify, true);
  assert.equal((await call("GET", q(appt.date, appt.time))).json.unchanged, true);
  assert.equal((await call("GET", q("nope", "10:00"))).status, 400);
  assert.equal((await call("GET", `/admin/appointments/zzz/move-check?date=${sunday}&time=10:00`)).status, 404);

  // a genuinely free weekday slot late in the day
  const free = new Date(appt.date + "T00:00:00"); free.setDate(free.getDate() + 30); while (free.getDay() === 0 || free.getDay() === 6) free.setDate(free.getDate() + 1);
  const target = free.toISOString().slice(0, 10);
  const ok = (await call("GET", q(target, "9:00"))).json;
  assert.ok(ok.warnings.every((w) => w.type !== "closed"), JSON.stringify(ok.warnings));

  const mv = await call("POST", `/admin/appointments/${appt.id}/move`, { date: target, time: "9:00", notify: true, message: ok.message });
  assert.equal(mv.status, 200, mv.text);
  assert.equal(mv.json.notified, true);
  assert.deepEqual([mv.json.appointment.date, mv.json.appointment.time], [target, "09:00"], "time is normalised");
  assert.ok(mv.json.appointment.rescheduledAt && !mv.json.appointment.reminded24h && !mv.json.appointment.confirmedByCustomer);
  const after = (await call("GET", "/admin/appointments")).json.find((a) => a.id === appt.id);
  assert.equal(after.date, target);
  // the note landed in that customer's chat history, authored by the owner
  const acct = (await call("GET", `/admin/accounts/${appt.phone}`)).json;
  assert.ok(acct.chatHistory.some((m) => m.content === ok.message));
  // no notify when not asked; cancelled bookings can't be moved
  const quiet = await call("POST", `/admin/appointments/${appt.id}/move`, { date: target, time: "10:00", notify: false, message: "x" });
  assert.equal(quiet.json.notified, false);
  const cancelled = all.find((a) => a.status === "cancelled");
  assert.equal((await call("POST", `/admin/appointments/${cancelled.id}/move`, { date: target, time: "10:00" })).status, 400);
  assert.equal((await call("POST", `/admin/appointments/${appt.id}/move`, { date: "bad", time: "10:00" })).status, 400);
});

test("manual appointments need a real date and a 24-hour time", async () => {
  const ok = { customerName: "Valid", phone: "5559", service: "Cut", date: "2026-12-20", time: "09:30" };
  assert.equal((await call("POST", "/admin/appointments", { ...ok, time: "00" })).status, 400);
  assert.equal((await call("POST", "/admin/appointments", { ...ok, time: "9:30" })).status, 400);
  assert.equal((await call("POST", "/admin/appointments", { ...ok, time: "25:00" })).status, 400);
  assert.match((await call("POST", "/admin/appointments", { ...ok, date: "20-12-2026" })).json.error, /YYYY-MM-DD/);
  const made = await call("POST", "/admin/appointments", ok);
  assert.equal(made.status, 200);
  assert.equal((await call("PUT", `/admin/appointments/${made.json.id}`, { time: "noon" })).status, 400);
  assert.equal((await call("PUT", `/admin/appointments/${made.json.id}`, { time: "10:15", notes: "ok" })).status, 200);
});

// ── owner approval for the AI's cancellations and reschedules (the demo runs with it on) ──
async function bookViaChat(name = "Aiko") {
  await call("POST", "/admin/simulate/reset");
  await call("POST", "/admin/simulate", { message: "I'd like to book a haircut" });
  const slots = (await call("POST", "/admin/simulate", { message: "Wednesday" })).json.interactive.rows;
  const row = slots[1], [, date, time] = row.id.split("|");
  const d = new Date(date + "T00:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  await call("POST", "/admin/simulate", { message: `I'd like the ${row.title} slot on ${d} (${date} ${time}) for a Haircut.` });
  const done = await call("POST", "/admin/simulate", { message: name });
  assert.equal(done.json.bookings.length, 1, done.text);
  return done.json.bookings[0];
}
const approvals = async () => (await call("GET", "/admin/escalations")).json.items.filter((e) => e.approval);

test("approval mode: the AI asks instead of cancelling; the owner approves and the customer is told", async () => {
  await call("POST", "/demo/reset");
  const appt = await bookViaChat();
  const r = await call("POST", "/admin/simulate", { message: "please cancel my appointment" });
  assert.match(r.json.reply, /not cancelled yet/);
  assert.equal(r.json.actions.find((a) => a.icon === "🕐").tone, "warn");
  const live = () => call("GET", "/admin/appointments").then((x) => x.json.find((a) => a.id === appt.id));
  assert.equal((await live()).status, "booked", "nothing changed yet");

  const [req] = await approvals();
  assert.equal(req.approval.status, "pending");
  assert.equal(req.approval.kind, "cancel");
  assert.match(req.reason, /Wants to cancel: Haircut/);
  assert.equal(req.name, "You (Test Customer)");
  assert.equal((await call("POST", `/admin/escalations/${req.id}/handle`)).status, 409, "can't be waved through as 'handled'");
  await call("POST", "/admin/reply", { to: "__preview__", message: "one moment!" });            // chatting to them doesn't decide it
  assert.equal((await approvals()).filter((e) => e.status === "open").length, 1);
  assert.match((await call("GET", "/admin/digest/preview")).json.text, /1 change request waiting for your approval/);

  const before = new Date(Date.now() - 1000).toISOString();
  const ok = await call("POST", `/admin/escalations/${req.id}/approve`, {});
  assert.equal(ok.status, 200, ok.text);
  assert.equal((await live()).status, "cancelled");
  const note = (await call("GET", "/admin/preview/owner-messages?after=" + encodeURIComponent(before))).json.messages.map((m) => m.content);
  assert.ok(note.some((m) => /is cancelled/.test(m)), "the customer was told: " + note.join(" | "));
  const handled = (await approvals()).find((e) => e.id === req.id);
  assert.deepEqual([handled.status, handled.approval.status], ["handled", "approved"]);
  assert.equal((await call("POST", `/admin/escalations/${req.id}/approve`, {})).status, 409, "a decision is final");
  assert.equal((await call("POST", `/admin/escalations/${req.id}/reopen`)).status, 200);
  assert.equal((await approvals()).find((e) => e.id === req.id).status, "handled", "…and can't be reopened");
});

test("approval mode: decline leaves the booking alone and tells the customer why", async () => {
  await call("POST", "/demo/reset");
  const appt = await bookViaChat("Ben");
  await call("POST", "/admin/simulate", { message: "cancel my appointment" });
  await call("POST", "/admin/simulate", { message: "cancel my appointment" });            // asking again doesn't duplicate the request
  const open = (await approvals()).filter((e) => e.status === "open");
  assert.equal(open.length, 1);
  const before = new Date(Date.now() - 1000).toISOString();
  assert.equal((await call("POST", `/admin/escalations/${open[0].id}/decline`, { message: "it's inside our 24-hour window" })).status, 200);
  const a = (await call("GET", "/admin/appointments")).json.find((x) => x.id === appt.id);
  assert.equal(a.status, "booked");
  const msgs = (await call("GET", "/admin/preview/owner-messages?after=" + encodeURIComponent(before))).json.messages.map((m) => m.content);
  assert.ok(msgs.some((m) => /couldn't cancel your appointment: it's inside our 24-hour window/.test(m) && /stays as it was/.test(m)), msgs.join(" | "));
  assert.equal((await approvals()).find((e) => e.id === open[0].id).approval.status, "declined");
  assert.equal((await call("POST", `/admin/escalations/${open[0].id}/decline`, {})).status, 409);
  assert.equal((await call("POST", "/admin/escalations/nope/approve", {})).status, 404);
  assert.equal((await call("POST", "/admin/escalations/nope/decline", {})).status, 404);
});

test("approval mode: a reschedule request is re-checked at approval time, can be forced, and resets reminders", async () => {
  await call("POST", "/demo/reset");
  const appt = await bookViaChat("Chie");
  await call("POST", "/admin/simulate", { message: "I need to reschedule my appointment" });
  const slots = (await call("POST", "/admin/simulate", { message: "Thursday" })).json.interactive.rows;
  const row = slots[2], [, date, time] = row.id.split("|");
  const d = new Date(date + "T00:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  const asked = await call("POST", "/admin/simulate", { message: `I'd like the ${row.title} slot on ${d} (${date} ${time}) for a Haircut.` });
  assert.match(asked.json.reply, /not changed yet/, asked.text);
  const live = () => call("GET", "/admin/appointments").then((x) => x.json.find((a) => a.id === appt.id));
  assert.equal((await live()).date, appt.date, "not moved yet");
  const [req] = (await approvals()).filter((e) => e.status === "open");
  assert.equal(req.approval.kind, "reschedule");
  assert.deepEqual(req.approval.to, { date, time });
  assert.match(req.reason, /Wants to move: Haircut/);

  // meanwhile the owner books that very slot for someone else → approving now would clash
  await call("POST", "/admin/appointments", { customerName: "Someone Else", phone: "5559", service: "Haircut", date, time, status: "booked" });
  const clash = await call("POST", `/admin/escalations/${req.id}/approve`, {});
  assert.equal(clash.status, 409);
  assert.equal(clash.json.needsForce, true);
  assert.equal(clash.json.warnings[0].type, "clash");
  assert.equal((await live()).date, appt.date, "a refused approval changes nothing");
  assert.equal((await approvals()).find((e) => e.id === req.id).status, "open", "and stays waiting");

  const forced = await call("POST", `/admin/escalations/${req.id}/approve`, { force: true, message: "See you then!" });
  assert.equal(forced.status, 200, forced.text);
  const moved = await live();
  assert.deepEqual([moved.date, moved.time], [date, time]);
  assert.ok(moved.rescheduledAt && !moved.reminded24h, "reminders start over for the new time");
});

test("approval mode: approving a request for a booking that has since gone is handled gracefully", async () => {
  await call("POST", "/demo/reset");
  const appt = await bookViaChat("Dev");
  await call("POST", "/admin/simulate", { message: "cancel my appointment" });
  const [req] = (await approvals()).filter((e) => e.status === "open");
  await call("PUT", `/admin/appointments/${appt.id}`, { status: "cancelled" });                 // the owner already cancelled it
  const r = await call("POST", `/admin/escalations/${req.id}/approve`, {});
  assert.equal(r.status, 200);
  assert.equal(r.json.stale, true);
  assert.equal((await approvals()).find((e) => e.id === req.id).status, "handled");
});
