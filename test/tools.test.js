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
