const { test } = require("node:test");
const assert = require("node:assert");
const { createToolRegistry } = require("../tools");

// Minimal deps with in-memory state; each test builds its own.
function makeDeps(overrides = {}) {
  let appts = [];
  let notes = {};
  let kb = "";
  let pending = [];
  return {
    state: { get appts() { return appts; }, set appts(v) { appts = v; }, notes, get kb() { return kb; }, pending },
    loadAppointments: () => appts,
    saveAppointments: (v) => { appts = v; },
    makeId: () => "id-" + (appts.length + 1),
    loadNotes: () => notes,
    saveNotes: (v) => { notes = v; },
    appendKB: (txt) => { kb += (kb ? "\n\n" : "") + txt; },
    replaceKB: (txt) => { kb = txt; },
    pushPending: (item) => { pending.push(item); },
    getConfig: () => ({ businessHours: "Monday-Saturday, 9AM-6PM", slotMinutes: 30, autoConfirm: true }),
    ...overrides,
  };
}

test("schemasForChannel returns only that channel's tools, schema-shaped", () => {
  const reg = createToolRegistry(makeDeps());
  const customer = reg.schemasForChannel("customer").map((t) => t.name);
  const owner = reg.schemasForChannel("owner").map((t) => t.name);
  assert.ok(customer.includes("book_appointment"));
  assert.ok(!customer.includes("add_kb"));
  assert.ok(owner.includes("add_kb"));
  assert.ok(!owner.includes("book_appointment"));
  // schema shape: only name/description/parameters exposed
  const sample = reg.schemasForChannel("customer")[0];
  assert.deepEqual(Object.keys(sample).sort(), ["description", "name", "parameters"]);
});

test("dispatch rejects unknown tool", async () => {
  const reg = createToolRegistry(makeDeps());
  const r = await reg.dispatch("nope", {}, { phone: "1", channel: "customer" });
  assert.match(r.error, /unknown tool/i);
});

test("dispatch rejects channel mismatch", async () => {
  const reg = createToolRegistry(makeDeps());
  const r = await reg.dispatch("add_kb", { fact: "x" }, { phone: "1", channel: "customer" });
  assert.match(r.error, /not available/i);
});

test("dispatch rejects args missing a required field", async () => {
  const reg = createToolRegistry(makeDeps());
  const r = await reg.dispatch("book_appointment", { name: "A" }, { phone: "1", channel: "customer" });
  assert.match(r.error, /required/i);
});

test("book_appointment (happy path) persists a booked appointment and returns it", async () => {
  const deps = makeDeps();
  const reg = createToolRegistry(deps);
  const r = await reg.dispatch(
    "book_appointment",
    { name: "Ana Cruz", service: "Haircut", date: "2026-06-12", time: "14:00", price: "$20" },
    { phone: "639170000001", channel: "customer" }
  );
  assert.equal(r.booked, true);
  assert.equal(r.appointment.customerName, "Ana Cruz");
  assert.equal(r.appointment.status, "booked");
  assert.equal(deps.loadAppointments().length, 1);
  assert.equal(deps.loadAppointments()[0].phone, "639170000001");
});

test("add_kb (happy path) appends the trimmed fact and returns saved", async () => {
  let kb = "";
  const deps = makeDeps({ appendKB: (t) => { kb += (kb ? "\n\n" : "") + t; } });
  const reg = createToolRegistry(deps);
  const r = await reg.dispatch("add_kb", { fact: "  Open on Sundays  " }, { phone: "owner", channel: "owner" });
  assert.equal(r.saved, true);
  assert.equal(kb, "Open on Sundays");
});

test("book_appointment ignores a phone passed in args (ctx wins)", async () => {
  const deps = makeDeps();
  const reg = createToolRegistry(deps);
  const r = await reg.dispatch(
    "book_appointment",
    { name: "X", service: "Y", date: "2026-06-12", time: "10:00", phone: "ATTACKER" },
    { phone: "OWNERPHONE", channel: "customer" }
  );
  assert.equal(r.appointment.phone, "OWNERPHONE");
});

test("lookup_appointment returns the caller's active appts sorted by date+time", async () => {
  const deps = makeDeps();
  deps.saveAppointments([
    { id: "a", phone: "111", service: "Haircut", date: "2026-06-12", time: "10:00", status: "booked" },
    { id: "b", phone: "222", service: "Color", date: "2026-06-12", time: "11:00", status: "booked" },
    { id: "c", phone: "111", service: "Shave", date: "2026-06-13", time: "09:00", status: "cancelled" },
    { id: "d", phone: "111", service: "Trim", date: "2026-06-11", time: "09:00", status: "booked" },
  ]);
  const reg = createToolRegistry(deps);
  const r = await reg.dispatch("lookup_appointment", {}, { phone: "111", channel: "customer" });
  assert.equal(r.appointments.length, 2);          // a + d (b is other phone, c cancelled)
  assert.deepEqual(r.appointments.map((x) => x.id), ["d", "a"]); // sorted: 06-11 before 06-12
});

test("check_availability returns open slots minus booked ones, within hours", async () => {
  const deps = makeDeps({
    getConfig: () => ({ businessHours: "9AM-11AM", slotMinutes: 30, autoConfirm: true }),
  });
  deps.saveAppointments([
    { id: "a", phone: "111", date: "2026-06-12", time: "09:30", status: "booked" },
    { id: "b", phone: "222", date: "2026-06-12", time: "10:00", status: "cancelled" },
  ]);
  const reg = createToolRegistry(deps);
  const r = await reg.dispatch("check_availability", { date: "2026-06-12" }, { phone: "111", channel: "customer" });
  const times = r.slots.map((s) => s.time);
  assert.deepEqual(times, ["09:00", "10:00", "10:30"]);
});

test("check_availability falls back to default window on unparseable hours", async () => {
  const deps = makeDeps({ getConfig: () => ({ businessHours: "whenever we feel like it", slotMinutes: 60, autoConfirm: true }) });
  const reg = createToolRegistry(deps);
  const r = await reg.dispatch("check_availability", { date: "2026-06-12" }, { phone: "111", channel: "customer" });
  assert.equal(r.slots[0].time, "09:00");
  assert.equal(r.slots[r.slots.length - 1].time, "17:00");
});

test("reschedule_appointment moves the caller's appt to a new free slot", async () => {
  const deps = makeDeps();
  deps.saveAppointments([{ id: "a", phone: "111", service: "Haircut", date: "2026-06-12", time: "10:00", status: "booked" }]);
  const reg = createToolRegistry(deps);
  const r = await reg.dispatch("reschedule_appointment", { id: "a", date: "2026-06-13", time: "11:00" }, { phone: "111", channel: "customer" });
  assert.equal(r.rescheduled, true);
  assert.equal(deps.loadAppointments()[0].date, "2026-06-13");
  assert.equal(deps.loadAppointments()[0].time, "11:00");
});

test("reschedule_appointment refuses another customer's appt", async () => {
  const deps = makeDeps();
  deps.saveAppointments([{ id: "a", phone: "999", date: "2026-06-12", time: "10:00", status: "booked" }]);
  const reg = createToolRegistry(deps);
  const r = await reg.dispatch("reschedule_appointment", { id: "a", date: "2026-06-13", time: "11:00" }, { phone: "111", channel: "customer" });
  assert.match(r.error, /not found/i);
});

test("reschedule_appointment refuses an already-taken slot", async () => {
  const deps = makeDeps({ getConfig: () => ({ businessHours: "9AM-6PM", slotMinutes: 30, autoConfirm: true }) });
  deps.saveAppointments([
    { id: "a", phone: "111", date: "2026-06-12", time: "10:00", status: "booked" },
    { id: "b", phone: "222", date: "2026-06-13", time: "11:00", status: "booked" },
  ]);
  const reg = createToolRegistry(deps);
  const r = await reg.dispatch("reschedule_appointment", { id: "a", date: "2026-06-13", time: "11:00" }, { phone: "111", channel: "customer" });
  assert.match(r.error, /not available|taken/i);
});

test("cancel_appointment soft-cancels the caller's appt (row retained)", async () => {
  const deps = makeDeps();
  deps.saveAppointments([{ id: "a", phone: "111", date: "2026-06-12", time: "10:00", status: "booked" }]);
  const reg = createToolRegistry(deps);
  const r = await reg.dispatch("cancel_appointment", { id: "a" }, { phone: "111", channel: "customer" });
  assert.equal(r.cancelled, true);
  assert.equal(deps.loadAppointments().length, 1);
  assert.equal(deps.loadAppointments()[0].status, "cancelled");
});

test("cancel_appointment refuses another customer's appt", async () => {
  const deps = makeDeps();
  deps.saveAppointments([{ id: "a", phone: "999", date: "2026-06-12", time: "10:00", status: "booked" }]);
  const reg = createToolRegistry(deps);
  const r = await reg.dispatch("cancel_appointment", { id: "a" }, { phone: "111", channel: "customer" });
  assert.match(r.error, /not found/i);
});

test("escalate_to_human pushes to the pending queue", async () => {
  const pushed = [];
  const deps = makeDeps({ pushPending: (item) => pushed.push(item) });
  const reg = createToolRegistry(deps);
  const r = await reg.dispatch("escalate_to_human", { reason: "angry customer" }, { phone: "111", channel: "customer" });
  assert.equal(r.escalated, true);
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].phone, "111");
  assert.equal(pushed[0].question, "angry customer");
});

test("save_customer_note appends a timestamped note keyed by phone", async () => {
  let store = {};
  const deps = makeDeps({ loadNotes: () => store, saveNotes: (v) => { store = v; } });
  const reg = createToolRegistry(deps);
  const r = await reg.dispatch("save_customer_note", { note: "Prefers morning slots" }, { phone: "111", channel: "customer" });
  assert.equal(r.saved, true);
  assert.equal(store["111"].length, 1);
  assert.equal(store["111"][0].note, "Prefers morning slots");
  assert.ok(store["111"][0].ts);
});

test("replace_kb overwrites the whole knowledge base; add_kb appends", async () => {
  let kb = "old";
  const deps = makeDeps({ appendKB: (t) => { kb += "\n\n" + t; }, replaceKB: (t) => { kb = t; } });
  const reg = createToolRegistry(deps);
  await reg.dispatch("add_kb", { fact: "new fact" }, { channel: "owner", phone: "owner" });
  assert.equal(kb, "old\n\nnew fact");
  const r = await reg.dispatch("replace_kb", { content: "fresh merged kb" }, { channel: "owner", phone: "owner" });
  assert.equal(r.saved, true);
  assert.equal(kb, "fresh merged kb");
});

test("book_appointment marks status 'pending' when autoConfirm is off", async () => {
  const deps = makeDeps({ getConfig: () => ({ businessHours: "9AM-6PM", slotMinutes: 30, autoConfirm: false }) });
  const reg = createToolRegistry(deps);
  const r = await reg.dispatch(
    "book_appointment",
    { name: "A", service: "S", date: "2026-06-12", time: "10:00" },
    { phone: "111", channel: "customer" }
  );
  assert.equal(r.appointment.status, "pending");
});

module.exports = { makeDeps };

test("bento tools: add validates, lists, removes; owner-only", async () => {
  let bentos = [];
  const reg = createToolRegistry(makeDeps({
    loadBentos: () => bentos, saveBentos: (v) => { bentos = v; },
    getBentoData: () => ({ appointments: [], payments: [], feedback: [], messages: [] }),
  }));
  assert.ok(!reg.schemasForChannel("customer").some((t) => t.name === "add_bento"));
  const bad = await reg.dispatch("add_bento", { title: "x", source: "bogus" }, { channel: "owner" });
  assert.match(bad.error, /source must be/);
  const ok = await reg.dispatch("add_bento", { title: "No-shows", measure: "rate", filter_status: "no-show", rangeDays: 30 }, { channel: "owner" });
  assert.equal(ok.added, true);
  assert.deepEqual(bentos[0].filter, { status: "no-show" });
  assert.equal(bentos[0].createdBy, "ai");
  const listed = await reg.dispatch("list_bentos", {}, { channel: "owner" });
  assert.equal(listed.bentos.length, 1);
  const sug = await reg.dispatch("suggest_bentos", {}, { channel: "owner" });
  assert.ok(sug.suggestions.length > 0);
  assert.equal((await reg.dispatch("remove_bento", { id: "nope" }, { channel: "owner" })).error, "Bento not found");
  assert.equal((await reg.dispatch("remove_bento", { id: ok.id }, { channel: "owner" })).removed, true);
});

test("booking and rescheduling respect closed days, hours and durations", async () => {
  let saved = null;
  const sch = { weekly: { mon: [["09:00", "12:00"]], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] }, holidays: [{ from: "2026-12-14", to: "2026-12-14", name: "Training" }], services: [{ name: "Color", minutes: 90 }], bufferMinutes: 0, afterHours: { mode: "ai", message: "" } };
  const deps = makeDeps({ getSchedule: () => sch, saveSchedule: (s) => { saved = s; } });
  const reg = createToolRegistry(deps);
  const ctx = { phone: "1", channel: "customer" };
  const book = (date, time, service = "Cut") => reg.dispatch("book_appointment", { name: "A", service, date, time }, ctx);
  assert.match((await book("2026-12-08", "10:00")).error, /closed/);        // Tuesday
  assert.match((await book("2026-12-14", "10:00")).error, /Training/);       // holiday
  assert.match((await book("2026-12-07", "13:00")).error, /fit our hours/);  // after close
  assert.match((await book("2026-12-07", "11:00", "Color")).error, /fit our hours/); // 90 min overruns noon
  const ok = await book("2026-12-07", "10:00");
  assert.equal(ok.booked, true);
  assert.equal((await book("2026-12-07", "10:00")).error, "That slot is not available");
  const moved = await reg.dispatch("reschedule_appointment", { id: ok.appointment.id, date: "2026-12-08", time: "10:00" }, ctx);
  assert.match(moved.error, /closed/);
  const av = await reg.dispatch("check_availability", { date: "2026-12-14" }, ctx);
  assert.deepEqual([av.closed, av.reason], [true, "Training"]);
  const colorSlots = await reg.dispatch("check_availability", { date: "2026-12-07", service: "Color" }, ctx);
  assert.equal(colorSlots.minutesNeeded, 90);
  assert.equal(saved, null);
});

test("schedule owner tools: holiday with conflict warning, hours, durations", async () => {
  let cur = require("../schedule").defaultSchedule("Mon-Sat 9AM-6PM");
  const deps = makeDeps({ getSchedule: () => cur, saveSchedule: (s) => { cur = s; } });
  deps.saveAppointments([{ id: "x", phone: "1", customerName: "Aiko", date: "2026-12-24", time: "10:00", status: "booked" }]);
  const reg = createToolRegistry(deps);
  const o = { channel: "owner" };
  assert.ok(!reg.schemasForChannel("customer").some((t) => t.name === "add_holiday"));
  const h = await reg.dispatch("add_holiday", { from: "2026-12-24", to: "2026-12-26", name: "Christmas" }, o);
  assert.equal(h.added, true);
  assert.equal(h.conflicts.length, 1);
  assert.match(h.note, /1 existing/);
  assert.equal((await reg.dispatch("add_holiday", { from: "2026-99-99" }, o)).error.includes("Invalid"), true);
  await reg.dispatch("set_day_hours", { day: "Sat", open: "10:00", close: "14:00" }, o);
  assert.deepEqual(cur.weekly.sat, [["10:00", "14:00"]]);
  await reg.dispatch("set_day_hours", { day: "sat", closed: "true" }, o);
  assert.deepEqual(cur.weekly.sat, []);
  assert.match((await reg.dispatch("set_day_hours", { day: "funday", open: "9:00", close: "10:00" }, o)).error, /day must be/);
  assert.equal((await reg.dispatch("set_service_duration", { service: "Color", minutes: 90, bufferMinutes: 15 }, o)).updated, true);
  assert.deepEqual([cur.services[0].minutes, cur.bufferMinutes], [90, 15]);
  assert.equal((await reg.dispatch("set_service_duration", { service: "Cut", minutes: 1 }, o)).error.includes("5–720"), true);
  assert.equal((await reg.dispatch("remove_holiday", { from: "2026-12-24" }, o)).removed, true);
  assert.equal(cur.holidays.length, 0);
  assert.match((await reg.dispatch("get_schedule", {}, o)).summary, /Mon–Fri: 9am–6pm/);
});

test("set_daily_digest validates and applies settings (owner only)", async () => {
  const applied = [];
  const reg = createToolRegistry(makeDeps({ applySettings: (o) => applied.push(o) }));
  assert.ok(!reg.schemasForChannel("customer").some((t) => t.name === "set_daily_digest"));
  const o = { channel: "owner" };
  assert.deepEqual(await reg.dispatch("set_daily_digest", { enabled: "true", time: "7:30" }, o), { updated: true, DIGEST_ENABLED: "true", DIGEST_TIME: "07:30" });
  assert.match((await reg.dispatch("set_daily_digest", { time: "25:00" }, o)).error, /HH:MM/);
  assert.match((await reg.dispatch("set_daily_digest", { enabled: "yes" }, o)).error, /true/);
  assert.match((await reg.dispatch("set_daily_digest", {}, o)).error, /Provide/);
  assert.equal(applied.length, 1);
});

test("escalate_to_human records the customer's actual question; complaints stay out of the gap list", async () => {
  const pushed = [];
  const reg = createToolRegistry(makeDeps({ pushPending: (i) => pushed.push(i) }));
  const ctx = { phone: "111", channel: "customer", userText: "Do you do gluten free cakes?" };
  await reg.dispatch("escalate_to_human", { reason: "not in KB", kind: "unknown" }, ctx);
  assert.deepEqual([pushed[0].question, pushed[0].reason], ["Do you do gluten free cakes?", "not in KB"]);
  const r = await reg.dispatch("escalate_to_human", { reason: "angry", kind: "complaint" }, ctx);
  assert.equal(r.escalated, true);
  assert.equal(pushed.length, 1);
});

test("kb gap tools: list (with owner answer) and resolve", async () => {
  let gaps = [{ id: "g1", question: "Parking?", count: 3, askers: ["1", "2"] }, { id: "g2", question: "Gluten free?", count: 1, askers: ["3"] }];
  const deps = makeDeps({ loadGaps: () => gaps, saveGaps: (v) => { gaps = v; }, ownerAnswerFor: (g) => (g.id === "g1" ? "Free behind the shop" : null) });
  const reg = createToolRegistry(deps);
  assert.ok(!reg.schemasForChannel("customer").some((t) => t.name === "list_kb_gaps"));
  const l = await reg.dispatch("list_kb_gaps", {}, { channel: "owner" });
  assert.deepEqual([l.gaps[0].id, l.gaps[0].timesAsked, l.gaps[0].customers, l.gaps[0].ownerAlreadyAnswered], ["g1", 3, 2, "Free behind the shop"]);
  assert.equal((await reg.dispatch("resolve_kb_gap", { id: "nope", answer: "x" }, { channel: "owner" })).error, "Gap not found");
  assert.equal((await reg.dispatch("resolve_kb_gap", { id: "g1", answer: "Free parking behind the shop." }, { channel: "owner" })).saved, true);
  assert.equal(deps.state.kb, "**Q: Parking?**\nFree parking behind the shop.");
  assert.deepEqual(gaps.map((g) => g.id), ["g2"]);
});

test("offer_time_slots / offer_choices: flag what to attach, honour the buttons toggle and closures", async () => {
  const sch = { weekly: { mon: [["09:00", "11:00"]], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] }, holidays: [], services: [{ name: "Color", minutes: 60 }], bufferMinutes: 0, afterHours: { mode: "ai", message: "" } };
  const mk = (interactive = true) => createToolRegistry(makeDeps({ getSchedule: () => sch, getConfig: () => ({ businessHours: "x", slotMinutes: 30, autoConfirm: true, interactive }) }));
  const ctx = { phone: "1", channel: "customer" };
  const on = await mk().dispatch("offer_time_slots", { date: "2026-12-07", service: "Color" }, ctx);
  assert.deepEqual([on.offered, on.minutes, on.slots.map((s) => s.time)], [true, 60, ["09:00", "09:30", "10:00"]]);
  const closed = await mk().dispatch("offer_time_slots", { date: "2026-12-08" }, ctx);
  assert.deepEqual([closed.offered, closed.closed], [false, true]);
  const off = await mk(false).dispatch("offer_time_slots", { date: "2026-12-07" }, ctx);
  assert.equal(off.offered, false);
  assert.match(off.note, /Buttons are off/);

  const c = await mk().dispatch("offer_choices", { options: "Haircut | Beard trim|Both" }, ctx);
  assert.deepEqual([c.offered, c.options], [true, ["Haircut", "Beard trim", "Both"]]);
  assert.equal((await mk().dispatch("offer_choices", { options: "Only one" }, ctx)).offered, false);
  assert.equal((await mk(false).dispatch("offer_choices", { options: "A|B" }, ctx)).offered, false);
  assert.ok(!createToolRegistry(makeDeps()).schemasForChannel("owner").some((t) => t.name === "offer_choices"));
});

test("busy time from another calendar blocks offering and booking (but is never saved as a booking)", async () => {
  const sch = { weekly: { mon: [["09:00", "17:00"]], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] }, holidays: [], services: [], bufferMinutes: 0, afterHours: { mode: "ai", message: "" } };
  const busy = [{ id: "busy-0", date: "2026-12-07", time: "10:00", minutes: 120, status: "booked", service: "__busy__", customerName: "Dentist", phone: "__busy__", external: true }];
  const deps = makeDeps({ getSchedule: () => sch, loadBusyAwareAppointments: () => [...deps.loadAppointments(), ...busy] });
  const reg = createToolRegistry(deps);
  const ctx = { phone: "1", channel: "customer" };
  const slots = (await reg.dispatch("check_availability", { date: "2026-12-07" }, ctx)).slots.map((s) => s.time);
  assert.ok(slots.includes("09:00") && slots.includes("12:00") && !slots.includes("10:00") && !slots.includes("11:30"), slots.join(","));
  const offered = (await reg.dispatch("offer_time_slots", { date: "2026-12-07" }, ctx)).slots.map((s) => s.time);
  assert.ok(!offered.includes("10:30"));
  assert.match((await reg.dispatch("book_appointment", { name: "A", service: "Cut", date: "2026-12-07", time: "10:30" }, ctx)).error, /not available/);
  const ok = await reg.dispatch("book_appointment", { name: "A", service: "Cut", date: "2026-12-07", time: "12:00" }, ctx);
  assert.equal(ok.booked, true);
  assert.ok(deps.loadAppointments().every((a) => !a.external && a.phone !== "__busy__"), "busy entries are never persisted as appointments");
  const mv = await reg.dispatch("reschedule_appointment", { id: ok.appointment.id, date: "2026-12-07", time: "11:00" }, ctx);
  assert.match(mv.error, /not available/);
});

test("approval mode: cancel and reschedule become requests (nothing changes yet); off by default; asking twice is flagged", async () => {
  const requests = [];
  const mk = (requireApproval) => {
    const deps = makeDeps({
      getConfig: () => ({ businessHours: "Monday-Saturday, 9AM-6PM", slotMinutes: 30, autoConfirm: true, requireApproval }),
      requestApproval: (r) => { const dup = requests.some((x) => x.appt.id === r.appt.id && x.kind === r.kind); requests.push(r); return { created: !dup }; },
    });
    deps.saveAppointments([{ id: "a", phone: "111", customerName: "Aiko", service: "Haircut", date: "2026-12-08", time: "10:00", status: "booked" }]);
    return { deps, reg: createToolRegistry(deps) };
  };
  const ctx = { phone: "111", channel: "customer" };

  const on = mk(true);
  const c = await on.reg.dispatch("cancel_appointment", { id: "a" }, ctx);
  assert.deepEqual([c.requested, c.pendingApproval, c.kind, c.cancelled], [true, true, "cancel", undefined]);
  assert.match(c.note, /NOT happened yet/);
  assert.equal(on.deps.loadAppointments()[0].status, "booked", "still booked");
  const m = await on.reg.dispatch("reschedule_appointment", { id: "a", date: "2026-12-09", time: "14:00" }, ctx);
  assert.deepEqual([m.requested, m.kind, m.proposed], [true, "reschedule", { date: "2026-12-09", time: "14:00" }]);
  assert.deepEqual([on.deps.loadAppointments()[0].date, on.deps.loadAppointments()[0].time], ["2026-12-08", "10:00"], "not moved");
  assert.equal((await on.reg.dispatch("cancel_appointment", { id: "a" }, ctx)).alreadyPending, true);
  // an impossible target is still refused straight away, not queued for the owner
  const bad = await on.reg.dispatch("reschedule_appointment", { id: "a", date: "2026-12-13", time: "10:00" }, ctx);   // a Sunday
  assert.match(bad.error, /closed/);
  assert.equal(requests.filter((r) => r.kind === "reschedule").length, 1);
  // somebody else's booking is still off limits
  assert.match((await on.reg.dispatch("cancel_appointment", { id: "a" }, { phone: "999", channel: "customer" })).error, /not found/);

  const off = mk(false);
  assert.equal((await off.reg.dispatch("cancel_appointment", { id: "a" }, ctx)).cancelled, true, "default behaviour is unchanged");
  assert.equal(off.deps.loadAppointments()[0].status, "cancelled");
  // a host that turns the setting on but can't queue requests falls back to acting directly rather than doing nothing
  const bare = makeDeps({ getConfig: () => ({ businessHours: "Monday-Saturday, 9AM-6PM", slotMinutes: 30, autoConfirm: true, requireApproval: true }) });
  bare.saveAppointments([{ id: "a", phone: "111", service: "Haircut", date: "2026-12-08", time: "10:00", status: "booked" }]);
  assert.equal((await createToolRegistry(bare).dispatch("cancel_appointment", { id: "a" }, ctx)).cancelled, true);
});
