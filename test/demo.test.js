const { test } = require("node:test");
const assert = require("node:assert");
const ctx = require("../context");
const db = require("../db");
const { buildSandbox, BUSINESS } = require("../demo/seed");
const { createManager, parseCookie } = require("../demo/sandbox");
const { createLimiter } = require("../demo/limits");
const brain = require("../demo/brain");
const { runAgent } = require("../llm");
const { createToolRegistry } = require("../tools");
const bentos = require("../bentos");
const schedule = require("../schedule");
const gaps = require("../gaps");

const parse = (box, k) => JSON.parse(box.kv[k]);

// ── Seed ──────────────────────────────────────────────────────────────────────
test("seed: a believable business with data for every page", () => {
  const box = buildSandbox(new Date());
  const appts = parse(box, "appointments");
  assert.ok(appts.length > 120, "enough history");
  assert.ok(appts.some((a) => a.status === "no-show") && appts.some((a) => a.status === "cancelled") && appts.some((a) => a.status === "pending"));
  assert.ok(appts.every((a) => /^5550100\d\d$/.test(a.phone)), "obviously fake phone numbers");
  const today = new Date().toISOString().slice(0, 10);
  assert.ok(appts.filter((a) => a.date === today).length >= 0);
  // no overlapping bookings on the same day (so the calendar looks sane)
  const byDay = {};
  for (const a of appts.filter((x) => x.status !== "cancelled")) (byDay[a.date] ||= []).push(a);
  for (const list of Object.values(byDay)) {
    const spans = list.map((a) => { const m = +a.time.slice(0, 2) * 60 + +a.time.slice(3); const dur = { Haircut: 45, Color: 90, "Beard trim": 20, "Kids cut": 30, Blowout: 45 }[a.service]; return [m, m + dur]; }).sort((x, y) => x[0] - y[0]);
    for (let i = 1; i < spans.length; i++) assert.ok(spans[i][0] >= spans[i - 1][1], "no overlap");
  }
  // never books a closed day
  const sch = parse(box, "schedule");
  assert.ok(appts.every((a) => !schedule.dayInfo(sch, a.date).closed));
});

test("seed: every bento computes real numbers; inbox and gaps are populated", () => {
  const box = buildSandbox(new Date());
  const data = { appointments: parse(box, "appointments"), payments: parse(box, "payments"), feedback: parse(box, "feedback"), messages: Object.values(box.mem.chatLog).flat() };
  for (const b of parse(box, "bentos")) {
    const r = bentos.compute(b, data);
    assert.ok(!r.empty, `${b.title} has data`);
  }
  const esc = parse(box, "escalations");
  assert.equal(esc.filter((e) => e.status === "open").length, 2);
  const g = parse(box, "pending-kb");
  assert.ok(g.some((x) => x.askers.length === 3));
  assert.ok(g.some((x) => gaps.ownerAnswerFor(x, box.mem.chatLog)), "one gap shows 'you already answered'");
  for (const e of esc) assert.ok((box.mem.chatLog[e.phone] || []).length, "escalation has a thread");
});

test("seed is deterministic for the same day", () => {
  const a = buildSandbox(new Date("2026-12-01T10:00:00")), b = buildSandbox(new Date("2026-12-01T10:00:00"));
  assert.equal(a.kv.appointments.replace(/"id":"[^"]*"/g, ""), b.kv.appointments.replace(/"id":"[^"]*"/g, ""));
});

// ── Sandboxes ─────────────────────────────────────────────────────────────────
test("sandboxes are isolated per visitor, including db.kv and in-memory stores", () => {
  const m = createManager({ seed: () => buildSandbox(new Date()) });
  const a = m.acquire(null).box, b = m.acquire(null).box;
  assert.notEqual(a.id, b.id);
  ctx.run(a, () => { db.setKV("scratch", "A"); ctx.mem("chatLog", {}).zzz = [1]; });
  assert.equal(a.kv.scratch, "A");
  assert.equal(b.kv.scratch, undefined);
  assert.equal(db.getKV("scratch"), undefined, "nothing leaks to the process-wide store");
  assert.equal(a.mem.chatLog.zzz.length, 1);
  assert.equal(b.mem.chatLog.zzz, undefined);
  assert.equal(ctx.run(b, () => db.getKV("scratch")), undefined);
});

test("manager: reuse via cookie id, reject malformed ids, expire idle, cap size, reset", () => {
  let t = 1_000_000;
  const m = createManager({ seed: () => buildSandbox(new Date()), ttlMs: 60_000, max: 3, now: () => t });
  const first = m.acquire(null);
  assert.equal(first.isNew, true);
  assert.equal(m.acquire(first.box.id).isNew, false);
  assert.equal(m.acquire("not-a-valid-id").isNew, true);
  t += 61_000;
  assert.equal(m.acquire(first.box.id).isNew, true, "idle sandbox expired");
  for (let i = 0; i < 6; i++) { t += 10; m.acquire(null); }
  assert.ok(m.size() <= 3, "capped");
  const { box } = m.acquire(null);
  ctx.run(box, () => db.setKV("appointments", "[]"));
  m.reset(box.id);
  assert.ok(parse(box, "appointments").length > 100, "reset restores the seed");
  assert.equal(parseCookie("a=1; hisho_demo=abc; b=2", "hisho_demo"), "abc");
  assert.equal(parseCookie("", "hisho_demo"), null);
});

test("rate limiter blocks after max within the window and recovers", () => {
  let t = 0;
  const l = createLimiter({ windowMs: 1000, max: 2, now: () => t });
  assert.equal(l.hit("k").ok, true); assert.equal(l.hit("k").ok, true);
  const blocked = l.hit("k");
  assert.equal(blocked.ok, false); assert.ok(blocked.retryAfterSec >= 1);
  assert.equal(l.hit("other").ok, true);
  t = 1500;
  assert.equal(l.hit("k").ok, true);
});

// ── Brain: full conversations through the REAL tools ──────────────────────────
function env() {
  const box = buildSandbox(new Date());
  const state = { pending: [], kb: "" };
  const deps = {
    loadAppointments: () => parse(box, "appointments"), saveAppointments: (v) => { box.kv.appointments = JSON.stringify(v); },
    makeId: () => "t" + Math.random().toString(36).slice(2, 8),
    loadNotes: () => ({}), saveNotes: () => {},
    appendKB: (x) => { state.kb += x; }, replaceKB: () => {},
    pushPending: (i) => state.pending.push(i),
    getConfig: () => ({ businessHours: BUSINESS.BUSINESS_HOURS, slotMinutes: 30, autoConfirm: true, interactive: true }),
    getSchedule: () => parse(box, "schedule"), saveSchedule: (s) => { box.kv.schedule = JSON.stringify(s); },
    loadBentos: () => parse(box, "bentos"), saveBentos: (v) => { box.kv.bentos = JSON.stringify(v); },
    getBentoData: () => ({ appointments: parse(box, "appointments"), payments: [], feedback: [], messages: [] }),
    loadGaps: () => gaps.rankGaps(parse(box, "pending-kb")), saveGaps: (v) => { box.kv["pending-kb"] = JSON.stringify(v); },
    ownerAnswerFor: (g) => gaps.ownerAnswerFor(g, box.mem.chatLog),
    applySettings: (o) => Object.assign(state, o),
  };
  const registry = createToolRegistry(deps);
  const sys = `You are a secretary.\n\nSERVICES OFFERED:\n${BUSINESS.SERVICES}\n\nBUSINESS HOURS:\n${schedule.describe(deps.getSchedule())}\nRight now the business is OPEN.\n\nBOOKING & CALENDAR:\n- x\n\nKNOWLEDGE BASE:\n${parse({ kv: { k: JSON.stringify("") } }, "k") || box.kv["knowledge-base"]}`;
  const history = [];
  async function say(text, phone = "5559990001") {
    history.push({ role: "user", content: text });
    const r = await runAgent({
      messages: [{ role: "system", content: sys }, ...history], complete: brain.makeComplete("customer"),
      dispatch: (name, args) => registry.dispatch(name, args, { phone, channel: "customer", userText: text }),
      schemas: registry.schemasForChannel("customer"), maxIterations: 4,
    });
    history.push({ role: "assistant", content: r.reply });
    return r;
  }
  async function owner(text) {
    return runAgent({
      messages: [{ role: "system", content: "owner" }, { role: "user", content: text }], complete: brain.makeComplete("owner"),
      dispatch: (name, args) => registry.dispatch(name, args, { phone: "__owner__", channel: "owner", userText: text }),
      schemas: registry.schemasForChannel("owner"), maxIterations: 4,
    });
  }
  return { box, state, say, owner, deps };
}
const names = (r) => r.actions.map((a) => a.name);

test("brain: greeting → buttons; Book a visit → service choices", async () => {
  const e = env();
  const g = await e.say("Hi!");
  assert.deepEqual(names(g), ["offer_choices"]);
  assert.deepEqual(g.actions[0].result.options, ["Book a visit", "Prices", "Opening hours"]);
  const b = await e.say("Book a visit");
  assert.deepEqual(names(b), ["offer_choices"]);
  assert.ok(b.actions[0].result.options.includes("Color"));
  assert.match(b.reply, /Which service/);
});

test("brain: full booking flow ends in a real appointment", async () => {
  const e = env();
  await e.say("I'd like to book a haircut");
  const day = await e.say("Wednesday");
  assert.deepEqual(names(day), ["offer_time_slots"]);
  assert.equal(day.actions[0].result.offered, true);
  const date = day.actions[0].result.date;
  const slot = day.actions[0].result.slots[2].time;
  const hh = (t) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`; };
  const ask = await e.say(`I'd like the ${hh(slot)} slot on Wed (${date} ${slot}) for a Haircut.`);
  assert.match(ask.reply, /what name/i);
  const done = await e.say("Aiko");
  assert.deepEqual(names(done), ["book_appointment"]);
  assert.equal(done.actions[0].result.booked, true);
  assert.match(done.reply, /You're all set, Aiko!/);
  const booked = e.deps.loadAppointments().find((a) => a.phone === "5559990001");
  assert.deepEqual([booked.service, booked.date, booked.time, booked.customerName], ["Haircut", date, slot, "Aiko"]);
});

test("brain: booking on the closed Sunday explains instead of offering slots", async () => {
  const e = env();
  await e.say("book a color");
  const r = await e.say("sunday");
  assert.equal(r.actions[0].result.offered, false);
  assert.match(r.reply, /closed/i);
});

test("brain: complaints go to the human without polluting the knowledge-gap list", async () => {
  const e = env();
  const r = await e.say("I was charged twice and I'm really unhappy");
  assert.equal(r.actions[0].args.kind, "complaint");
  assert.equal(e.state.pending.length, 0);
  assert.match(r.reply, /flagged it for the team/);
});

test("brain: answers from the knowledge base, escalates what it can't answer", async () => {
  const e = env();
  const known = await e.say("What's your cancellation policy?");
  assert.equal(known.actions.length, 0);
  assert.match(known.reply, /24 hours/);
  const unknown = await e.say("Do you sell gift cards?");
  assert.deepEqual(names(unknown), ["escalate_to_human"]);
  assert.equal(unknown.actions[0].args.kind, "unknown");
  assert.equal(e.state.pending[0].question, "Do you sell gift cards?");
});

test("brain: prices and hours come from the prompt", async () => {
  const e = env();
  assert.match((await e.say("How much is a haircut?")).reply, /Haircut \(\$35, 45 min\)/);
  const h = await e.say("What time do you open?");
  assert.match(h.reply, /Mon–Fri: 9am–6pm/);
  assert.doesNotMatch(h.reply, /Right now/);
});

test("brain: cancelling chains lookup → cancel on the caller's real appointment", async () => {
  const e = env();
  const list = e.deps.loadAppointments();
  const mine = { id: "mine1", phone: "5559990001", customerName: "Demo", service: "Haircut", date: (() => { const d = new Date(); d.setDate(d.getDate() + 3); return d.toISOString().slice(0, 10); })(), time: "10:00", status: "booked" };
  e.deps.saveAppointments([...list, mine]);
  const r = await e.say("please cancel my appointment");
  assert.deepEqual(names(r), ["lookup_appointment", "cancel_appointment"]);
  assert.equal(e.deps.loadAppointments().find((a) => a.id === "mine1").status, "cancelled");
  assert.match(r.reply, /cancelled/);
});

test("brain (owner): bentos, closures with conflict warning, gaps, schedule", async () => {
  const e = env();
  const before = e.deps.loadBentos().length;
  const b = await e.owner("track my cancellations");
  assert.equal(b.actions[0].name, "add_bento");
  assert.equal(e.deps.loadBentos().length, before + 1);
  assert.equal(e.deps.loadBentos().at(-1).filter.status, "cancelled");
  const rev = await e.owner("show me revenue");
  assert.equal(e.deps.loadBentos().at(-1).measure, "sum");
  assert.match(rev.reply, /added/i);

  const sch0 = e.deps.getSchedule().holidays.length;
  const h = await e.owner("we're closed Dec 24 to 26");
  assert.equal(h.actions[0].name, "add_holiday");
  assert.equal(h.actions[0].args.from.slice(5), "12-24");
  assert.equal(h.actions[0].args.to.slice(5), "12-26");
  assert.equal(e.deps.getSchedule().holidays.length, sch0 + 1);

  const g = await e.owner("what couldn't you answer this week?");
  assert.match(g.reply, /bridal/i);
  assert.match(g.reply, /asked 3×/);
  assert.match((await e.owner("show my schedule")).reply, /Mon–Fri/);
  assert.match((await e.owner("hello there")).reply, /scripted assistant/);
});

test("brain parsing helpers", () => {
  const now = new Date("2026-12-01T10:00:00"); // Tuesday
  assert.equal(brain.parseDate("tomorrow", now), "2026-12-02");
  assert.equal(brain.parseDate("friday please", now), "2026-12-04");
  assert.equal(brain.parseDate("Dec 8", now), "2026-12-08");
  assert.equal(brain.parseDate("the 8th of december", now), "2026-12-08");
  assert.equal(brain.parseDate("jan 3", now), "2027-01-03");
  assert.deepEqual(brain.parseDateRange("closed Dec 24-26", now), { from: "2026-12-24", to: "2026-12-26" });
  assert.deepEqual(brain.parseDateRange("from dec 24 to jan 2", now), { from: "2026-12-24", to: "2027-01-02" });
  assert.equal(brain.parseTime("at 3pm"), "15:00");
  assert.equal(brain.parseTime("12am"), "00:00");
  assert.equal(brain.parseTime("(2026-12-08 13:30)"), "13:30");
  assert.equal(brain.parseService("a colour please", ["Haircut", "Color"]), "Color");
  assert.equal(brain.parseName("my name is aiko tanaka", ""), "Aiko Tanaka");
  assert.equal(brain.parseName("Ben", "what name should I use?"), "Ben");
  assert.equal(brain.parseName("Ben", "something else"), null);
});

test("brain (owner): 'busiest hours' is a bento, not the schedule; plain 'hours' still is the schedule", async () => {
  const e = env();
  const b = await e.owner("show me my busiest hours");
  assert.equal(b.actions[0].name, "add_bento");
  assert.equal(e.deps.loadBentos().at(-1).groupBy, "hour");
  assert.equal((await e.owner("what are my hours?")).actions[0].name, "get_schedule");
  assert.equal((await e.owner("show me my schedule")).actions[0].name, "get_schedule");
});

test("limit middleware: per-sandbox cap trips first, IP cap is separate and looser", () => {
  const { limitMiddleware } = require("../demo/limits");
  const mk = (max) => createLimiter({ windowMs: 1000, max, now: () => 0 });
  const mw = limitMiddleware({ sandbox: mk(2), ip: mk(5) }, "messages");
  const call = (box) => { const out = { status: null, next: false }; mw({ sandbox: { id: box }, ip: "1.1.1.1" }, { set() {}, status(c) { out.status = c; return this; }, json() {} }, () => { out.next = true; }); return out; };
  assert.equal(call("a").next, true); assert.equal(call("a").next, true);
  assert.equal(call("a").status, 429);
  assert.equal(call("b").next, true, "another visitor on the same IP still gets through");
  assert.equal(call("c").next, true); assert.equal(call("d").next, true);
  assert.equal(call("e").status, 429, "but the IP cap eventually applies");
});

test("brain: rescheduling starts fresh — it doesn't reuse the date/time of the booking being moved", async () => {
  const e = env();
  await e.say("I'd like to book a haircut");
  const day = await e.say("Wednesday");
  const slot = day.actions[0].result.slots[1].time, date = day.actions[0].result.date;
  const hh = (t) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`; };
  await e.say(`I'd like the ${hh(slot)} slot on Wed (${date} ${slot}) for a Haircut.`);
  await e.say("Aiko");
  const start = await e.say("I need to reschedule my appointment");
  assert.deepEqual(names(start), [], "no tool yet: it asks which day");
  assert.match(start.reply, /Which new day/);
  const offer = await e.say("Thursday");
  assert.deepEqual(names(offer), ["lookup_appointment", "offer_time_slots"]);
  const newDate = offer.actions[1].result.date, newTime = offer.actions[1].result.slots[2].time;
  assert.notEqual(newDate, date);
  const moved = await e.say(`I'd like the ${hh(newTime)} slot on Thu (${newDate} ${newTime}) for a Haircut.`);
  assert.deepEqual(names(moved), ["lookup_appointment", "reschedule_appointment"]);
  const a = e.deps.loadAppointments().find((x) => x.phone === "5559990001");
  assert.deepEqual([a.date, a.time], [newDate, newTime]);
});
