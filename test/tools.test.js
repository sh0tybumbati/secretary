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

module.exports = { makeDeps };
