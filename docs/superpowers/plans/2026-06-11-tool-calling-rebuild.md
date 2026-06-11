# Tool-Calling Rebuild Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Secretary's brittle `[TAG]` scraping with a real tool-execution loop that works across all providers (native function-calling where supported, a prompted JSON-action fallback for local models), and ship the full secretary toolkit.

**Architecture:** A provider-agnostic `runAgent` loop sits above two transports that both normalize to one internal shape. Tools live in a dependency-injected `tools.js` registry (pure, unit-testable with in-memory fakes). The three current call sites (`/admin/simulate`, `/webhook`, `/admin/chat`) swap their `callLLM` + regex-scrape blocks for `runAgent`. The simulator is wired first as a safe harness.

**Tech Stack:** Node 18 (CommonJS), Express, axios. Tests use the built-in `node:test` runner + `node:assert` (no new dependencies — bundles cleanly with `@yao-pkg/pkg`).

---

## Canonical contracts (used by every task — keep consistent)

**Internal message shapes** (the `messages` array threaded through the loop):
```js
{ role: "system",    content: "..." }
{ role: "user",      content: "..." }
{ role: "assistant", content: "...", toolCalls?: [{ id, name, args }] }  // args is an object
{ role: "tool",      toolCallId: "...", name: "...", content: "..." }     // content is JSON string
```

**`complete(messages, toolSchemas)` → `{ text: string|null, toolCalls: [{ id, name, args }] }`**
where `toolSchemas` is `[{ name, description, parameters }]` (JSON Schema in `parameters`).

**Tool definition** (in `tools.js`):
```js
{ name, description, parameters /* JSON Schema */, channels: ["customer"|"owner"], handler: async (args, ctx) => result }
```
`ctx = { phone, channel }`. Handlers return a plain object (the tool result the model sees).

**Registry** from `createToolRegistry(deps)`:
```js
{
  defs,                              // all tool defs
  schemasForChannel(channel),        // [{name, description, parameters}]
  dispatch(name, args, ctx),         // validates args vs schema, runs handler, returns result or {error}
}
```

**`deps` injected into `createToolRegistry`:**
```js
{
  loadAppointments, saveAppointments, makeId,   // appointment persistence
  loadNotes, saveNotes,                         // customer-notes persistence
  appendKB, replaceKB,                          // knowledge-base writes
  pushPending,                                  // escalation queue
  getConfig,                                    // () => { businessHours, slotMinutes, autoConfirm }
}
```

---

## File structure

```
test/
  tools.test.js          # registry + every handler (in-memory fakes)
  agent-loop.test.js     # runAgent with mock complete/dispatch
  transports.test.js     # each transport normalizes canned responses to internal shape
tools.js                 # createToolRegistry(deps): defs + dispatch + schema validation
llm/
  index.js               # runAgent() — the provider-agnostic loop
  transport-json.js      # prompted JSON-action transport (fallback)
  transport-native.js    # native function-calling (openai-family / anthropic / gemini)
  capability.js          # per-(provider,model) native|json decision + downgrade cache
  factory.js             # makeComplete(): routes to a transport, applies downgrade
index.js                 # MODIFIED: inject deps, wire runAgent at 3 call sites, delete tag-scraping, memory injection, settings
public/index.html        # MODIFIED: AUTO_CONFIRM / SLOT_MINUTES / MAX_TOOL_ITERATIONS settings fields
_.env.example.txt        # MODIFIED: document new settings
```

---

## Task 1: Test harness

**Files:**
- Modify: `package.json` (add `test` script)
- Create: `test/smoke.test.js`

- [ ] **Step 1: Add the test script**

In `package.json`, add to `"scripts"`:
```json
    "test": "node --test test/",
```

- [ ] **Step 2: Write a smoke test**

Create `test/smoke.test.js`:
```js
const { test } = require("node:test");
const assert = require("node:assert");

test("test runner works", () => {
  assert.equal(1 + 1, 2);
});
```

- [ ] **Step 3: Run it**

Run: `npm test`
Expected: `tests 1` / `pass 1` / `fail 0`.

- [ ] **Step 4: Commit**

```bash
git add package.json test/smoke.test.js
git commit -m "test: add node:test harness"
```

---

## Task 2: Tool registry core (`createToolRegistry`, schema validation, dispatch)

**Files:**
- Create: `tools.js`
- Test: `test/tools.test.js`

- [ ] **Step 1: Write the failing test**

Create `test/tools.test.js`:
```js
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
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test`
Expected: FAIL — `Cannot find module '../tools'`.

- [ ] **Step 3: Implement the registry core**

Create `tools.js`:
```js
// Lightweight JSON-Schema check: required keys present + primitive types.
// Sufficient for our flat tool schemas; avoids a dependency.
function validateArgs(schema, args) {
  if (!schema || schema.type !== "object") return null;
  const props = schema.properties || {};
  for (const key of schema.required || []) {
    if (args[key] === undefined || args[key] === null || args[key] === "") {
      return `Missing required field: ${key}`;
    }
  }
  for (const [key, val] of Object.entries(args)) {
    const spec = props[key];
    if (!spec) continue; // ignore unknown extras
    if (spec.type === "string" && typeof val !== "string") return `Field ${key} must be a string`;
    if (spec.type === "number" && typeof val !== "number") return `Field ${key} must be a number`;
  }
  return null;
}

function createToolRegistry(deps) {
  const defs = buildToolDefs(deps); // defined in later tasks; starts with book + add_kb

  const byName = new Map(defs.map((d) => [d.name, d]));

  function schemasForChannel(channel) {
    return defs
      .filter((d) => d.channels.includes(channel))
      .map((d) => ({ name: d.name, description: d.description, parameters: d.parameters }));
  }

  async function dispatch(name, args, ctx) {
    const def = byName.get(name);
    if (!def) return { error: `Unknown tool: ${name}` };
    if (!def.channels.includes(ctx.channel)) return { error: `Tool ${name} is not available here` };
    const bad = validateArgs(def.parameters, args || {});
    if (bad) return { error: bad };
    try {
      return await def.handler(args || {}, ctx);
    } catch (err) {
      return { error: err.message };
    }
  }

  return { defs, schemasForChannel, dispatch };
}

// Tool definitions are assembled here; tasks 3-10 add entries.
function buildToolDefs(deps) {
  return [
    bookAppointmentDef(deps),
    addKbDef(deps),
  ];
}

// ── book_appointment ───────────────────────────────────────────────────────
function bookAppointmentDef(deps) {
  return {
    name: "book_appointment",
    description: "Create a new appointment after the customer has confirmed the details.",
    channels: ["customer"],
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "Customer full name" },
        service: { type: "string", description: "Service requested" },
        date: { type: "string", description: "YYYY-MM-DD" },
        time: { type: "string", description: "HH:MM 24-hour" },
        price: { type: "string", description: "Price like $50, or empty" },
        location: { type: "string", description: "Optional location" },
      },
      required: ["name", "service", "date", "time"],
    },
    handler: async (args, ctx) => {
      const appt = {
        id: deps.makeId(),
        customerName: args.name,
        phone: ctx.phone,
        service: args.service || "",
        date: args.date || "",
        time: args.time || "",
        location: args.location || "",
        price: args.price || "",
        notes: "",
        bookedByBot: true,
        status: "booked",
        createdAt: new Date().toISOString(),
      };
      const list = deps.loadAppointments();
      list.push(appt);
      deps.saveAppointments(list);
      return { booked: true, appointment: appt };
    },
  };
}

// ── add_kb (owner) ─────────────────────────────────────────────────────────
function addKbDef(deps) {
  return {
    name: "add_kb",
    description: "Append a new standalone fact to the knowledge base.",
    channels: ["owner"],
    parameters: {
      type: "object",
      properties: { fact: { type: "string", description: "Raw fact, no conversational text" } },
      required: ["fact"],
    },
    handler: async (args) => {
      deps.appendKB(args.fact.trim());
      return { saved: true };
    },
  };
}

module.exports = { createToolRegistry, validateArgs };
```

- [ ] **Step 4: Run it to verify it passes**

Run: `npm test`
Expected: PASS (the 4 registry tests + smoke).

- [ ] **Step 5: Commit**

```bash
git add tools.js test/tools.test.js
git commit -m "feat: tool registry core with schema validation and channel scoping"
```

---

## Task 3: `book_appointment` behavior test (lock the contract)

**Files:**
- Modify: `test/tools.test.js`

- [ ] **Step 1: Add the failing test**

Append to `test/tools.test.js`:
```js
test("book_appointment creates a phone-scoped, booked appointment", async () => {
  const deps = makeDeps();
  const reg = createToolRegistry(deps);
  const r = await reg.dispatch(
    "book_appointment",
    { name: "Ana Cruz", service: "Haircut", date: "2026-06-12", time: "14:00", price: "$20" },
    { phone: "639170000001", channel: "customer" }
  );
  assert.equal(r.booked, true);
  assert.equal(r.appointment.phone, "639170000001"); // phone comes from ctx, never args
  assert.equal(r.appointment.status, "booked");
  assert.equal(deps.loadAppointments().length, 1);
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
```

- [ ] **Step 2: Run it**

Run: `npm test`
Expected: PASS (handler already implemented in Task 2; this locks the phone-scoping contract).

- [ ] **Step 3: Commit**

```bash
git add test/tools.test.js
git commit -m "test: lock book_appointment phone-scoping contract"
```

---

## Task 4: `lookup_appointment` (phone-scoped)

**Files:**
- Modify: `tools.js`
- Test: `test/tools.test.js`

- [ ] **Step 1: Write the failing test**

Append to `test/tools.test.js`:
```js
test("lookup_appointment returns only the caller's upcoming, non-cancelled appts", async () => {
  const deps = makeDeps();
  deps.saveAppointments([
    { id: "a", phone: "111", service: "Haircut", date: "2026-06-12", time: "10:00", status: "booked" },
    { id: "b", phone: "222", service: "Color", date: "2026-06-12", time: "11:00", status: "booked" },
    { id: "c", phone: "111", service: "Shave", date: "2026-06-13", time: "09:00", status: "cancelled" },
  ]);
  const reg = createToolRegistry(deps);
  const r = await reg.dispatch("lookup_appointment", {}, { phone: "111", channel: "customer" });
  assert.equal(r.appointments.length, 1);
  assert.equal(r.appointments[0].id, "a");
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test`
Expected: FAIL — `Unknown tool: lookup_appointment`.

- [ ] **Step 3: Implement**

In `tools.js`, add to the `buildToolDefs` array (after `bookAppointmentDef(deps)`): `lookupAppointmentDef(deps),`. Then add the function:
```js
function lookupAppointmentDef(deps) {
  return {
    name: "lookup_appointment",
    description: "Find the current customer's existing upcoming appointments. Use before rescheduling or cancelling.",
    channels: ["customer"],
    parameters: { type: "object", properties: {}, required: [] },
    handler: async (_args, ctx) => {
      const mine = deps.loadAppointments()
        .filter((a) => a.phone === ctx.phone && a.status !== "cancelled")
        .sort((a, b) => `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`));
      return { appointments: mine };
    },
  };
}
```

- [ ] **Step 4: Run it to verify it passes**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add tools.js test/tools.test.js
git commit -m "feat: lookup_appointment tool (phone-scoped)"
```

---

## Task 5: `check_availability` (business-hours parse + slot subtraction)

**Files:**
- Modify: `tools.js`
- Test: `test/tools.test.js`

- [ ] **Step 1: Write the failing test**

Append to `test/tools.test.js`:
```js
test("check_availability returns open slots minus booked ones, within hours", async () => {
  const deps = makeDeps({
    getConfig: () => ({ businessHours: "9AM-11AM", slotMinutes: 30, autoConfirm: true }),
  });
  deps.saveAppointments([
    { id: "a", phone: "111", date: "2026-06-12", time: "09:30", status: "booked" },
    { id: "b", phone: "222", date: "2026-06-12", time: "10:00", status: "cancelled" }, // cancelled -> slot free
  ]);
  const reg = createToolRegistry(deps);
  const r = await reg.dispatch("check_availability", { date: "2026-06-12" }, { phone: "111", channel: "customer" });
  const times = r.slots.map((s) => s.time);
  // 9-11 at 30min => 09:00, 09:30, 10:00, 10:30 ; 09:30 is booked -> removed
  assert.deepEqual(times, ["09:00", "10:00", "10:30"]);
});

test("check_availability falls back to default window on unparseable hours", async () => {
  const deps = makeDeps({ getConfig: () => ({ businessHours: "whenever we feel like it", slotMinutes: 60, autoConfirm: true }) });
  const reg = createToolRegistry(deps);
  const r = await reg.dispatch("check_availability", { date: "2026-06-12" }, { phone: "111", channel: "customer" });
  assert.equal(r.slots[0].time, "09:00");
  assert.equal(r.slots[r.slots.length - 1].time, "17:00"); // default 09:00-18:00, last start 17:00
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test`
Expected: FAIL — `Unknown tool: check_availability`.

- [ ] **Step 3: Implement**

In `tools.js`, add `checkAvailabilityDef(deps),` to `buildToolDefs`, then add these functions:
```js
// Parse a "9AM-6PM"-style window out of free text. Returns [openMin, closeMin] in
// minutes-from-midnight, or null if not found.
function parseHours(text) {
  const re = /(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*[-–to]+\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i;
  const m = re.exec(text || "");
  if (!m) return null;
  const to24 = (h, mm, ap) => {
    h = parseInt(h, 10); mm = mm ? parseInt(mm, 10) : 0;
    if (ap) { ap = ap.toLowerCase(); if (ap === "pm" && h !== 12) h += 12; if (ap === "am" && h === 12) h = 0; }
    return h * 60 + mm;
  };
  const open = to24(m[1], m[2], m[3]);
  const close = to24(m[4], m[5], m[6]);
  if (close <= open) return null;
  return [open, close];
}

function fmtMin(min) {
  const h = String(Math.floor(min / 60)).padStart(2, "0");
  const m = String(min % 60).padStart(2, "0");
  return `${h}:${m}`;
}

function checkAvailabilityDef(deps) {
  return {
    name: "check_availability",
    description: "List open appointment time slots for a given date. Use before offering or booking a time.",
    channels: ["customer"],
    parameters: {
      type: "object",
      properties: {
        date: { type: "string", description: "YYYY-MM-DD" },
        service: { type: "string", description: "Optional service name" },
      },
      required: ["date"],
    },
    handler: async (args) => {
      const cfg = deps.getConfig();
      const [open, close] = parseHours(cfg.businessHours) || [9 * 60, 18 * 60];
      const step = cfg.slotMinutes || 30;
      const taken = new Set(
        deps.loadAppointments()
          .filter((a) => a.date === args.date && a.status !== "cancelled")
          .map((a) => a.time)
      );
      const slots = [];
      for (let t = open; t <= close - step; t += step) {
        const time = fmtMin(t);
        if (!taken.has(time)) slots.push({ time, available: true });
      }
      return { date: args.date, slots };
    },
  };
}
```

- [ ] **Step 4: Run it to verify it passes**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add tools.js test/tools.test.js
git commit -m "feat: check_availability tool (business-hours parse + slot subtraction)"
```

---

## Task 6: `reschedule_appointment`

**Files:**
- Modify: `tools.js`
- Test: `test/tools.test.js`

- [ ] **Step 1: Write the failing test**

Append to `test/tools.test.js`:
```js
test("reschedule_appointment moves the caller's appt to a new free slot", async () => {
  const deps = makeDeps({ getConfig: () => ({ businessHours: "9AM-6PM", slotMinutes: 30, autoConfirm: true }) });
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
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test`
Expected: FAIL — `Unknown tool: reschedule_appointment`.

- [ ] **Step 3: Implement**

In `tools.js`, add `rescheduleAppointmentDef(deps),` to `buildToolDefs`, then:
```js
function rescheduleAppointmentDef(deps) {
  return {
    name: "reschedule_appointment",
    description: "Move the customer's existing appointment to a new date/time. Check availability first.",
    channels: ["customer"],
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "Appointment id from lookup_appointment" },
        date: { type: "string", description: "New date YYYY-MM-DD" },
        time: { type: "string", description: "New time HH:MM 24h" },
      },
      required: ["id", "date", "time"],
    },
    handler: async (args, ctx) => {
      const list = deps.loadAppointments();
      const idx = list.findIndex((a) => a.id === args.id && a.phone === ctx.phone && a.status !== "cancelled");
      if (idx === -1) return { error: "Appointment not found for this customer" };
      const clash = list.some((a) => a.id !== args.id && a.status !== "cancelled" && a.date === args.date && a.time === args.time);
      if (clash) return { error: "That slot is not available" };
      list[idx] = { ...list[idx], date: args.date, time: args.time };
      deps.saveAppointments(list);
      return { rescheduled: true, appointment: list[idx] };
    },
  };
}
```

- [ ] **Step 4: Run it to verify it passes**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add tools.js test/tools.test.js
git commit -m "feat: reschedule_appointment tool (phone-scoped, conflict-checked)"
```

---

## Task 7: `cancel_appointment` (soft cancel)

**Files:**
- Modify: `tools.js`
- Test: `test/tools.test.js`

- [ ] **Step 1: Write the failing test**

Append to `test/tools.test.js`:
```js
test("cancel_appointment soft-cancels the caller's appt (row retained)", async () => {
  const deps = makeDeps();
  deps.saveAppointments([{ id: "a", phone: "111", date: "2026-06-12", time: "10:00", status: "booked" }]);
  const reg = createToolRegistry(deps);
  const r = await reg.dispatch("cancel_appointment", { id: "a" }, { phone: "111", channel: "customer" });
  assert.equal(r.cancelled, true);
  assert.equal(deps.loadAppointments().length, 1);            // retained
  assert.equal(deps.loadAppointments()[0].status, "cancelled");
});

test("cancel_appointment refuses another customer's appt", async () => {
  const deps = makeDeps();
  deps.saveAppointments([{ id: "a", phone: "999", date: "2026-06-12", time: "10:00", status: "booked" }]);
  const reg = createToolRegistry(deps);
  const r = await reg.dispatch("cancel_appointment", { id: "a" }, { phone: "111", channel: "customer" });
  assert.match(r.error, /not found/i);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test`
Expected: FAIL — `Unknown tool: cancel_appointment`.

- [ ] **Step 3: Implement**

In `tools.js`, add `cancelAppointmentDef(deps),` to `buildToolDefs`, then:
```js
function cancelAppointmentDef(deps) {
  return {
    name: "cancel_appointment",
    description: "Cancel the customer's existing appointment.",
    channels: ["customer"],
    parameters: {
      type: "object",
      properties: { id: { type: "string", description: "Appointment id from lookup_appointment" } },
      required: ["id"],
    },
    handler: async (args, ctx) => {
      const list = deps.loadAppointments();
      const idx = list.findIndex((a) => a.id === args.id && a.phone === ctx.phone && a.status !== "cancelled");
      if (idx === -1) return { error: "Appointment not found for this customer" };
      list[idx] = { ...list[idx], status: "cancelled", cancelledAt: new Date().toISOString() };
      deps.saveAppointments(list);
      return { cancelled: true, appointment: list[idx] };
    },
  };
}
```

- [ ] **Step 4: Run it to verify it passes**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add tools.js test/tools.test.js
git commit -m "feat: cancel_appointment tool (soft cancel, phone-scoped)"
```

---

## Task 8: `escalate_to_human`

**Files:**
- Modify: `tools.js`
- Test: `test/tools.test.js`

- [ ] **Step 1: Write the failing test**

Append to `test/tools.test.js`:
```js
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
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test`
Expected: FAIL — `Unknown tool: escalate_to_human`.

- [ ] **Step 3: Implement**

In `tools.js`, add `escalateDef(deps),` to `buildToolDefs`, then:
```js
function escalateDef(deps) {
  return {
    name: "escalate_to_human",
    description: "Hand the conversation to a human team member when the customer is upset or the request is beyond you.",
    channels: ["customer"],
    parameters: {
      type: "object",
      properties: { reason: { type: "string", description: "Short reason for escalation" } },
      required: ["reason"],
    },
    handler: async (args, ctx) => {
      deps.pushPending({ question: args.reason, phone: ctx.phone, timestamp: new Date().toISOString() });
      return { escalated: true };
    },
  };
}
```

- [ ] **Step 4: Run it to verify it passes**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add tools.js test/tools.test.js
git commit -m "feat: escalate_to_human tool"
```

---

## Task 9: `save_customer_note` + notes store

**Files:**
- Modify: `tools.js`
- Test: `test/tools.test.js`

- [ ] **Step 1: Write the failing test**

Append to `test/tools.test.js`:
```js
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
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test`
Expected: FAIL — `Unknown tool: save_customer_note`.

- [ ] **Step 3: Implement**

In `tools.js`, add `saveNoteDef(deps),` to `buildToolDefs`, then:
```js
function saveNoteDef(deps) {
  return {
    name: "save_customer_note",
    description: "Save a short note about this customer's preferences for future conversations.",
    channels: ["customer"],
    parameters: {
      type: "object",
      properties: { note: { type: "string", description: "Preference or fact about this customer" } },
      required: ["note"],
    },
    handler: async (args, ctx) => {
      const notes = deps.loadNotes();
      if (!notes[ctx.phone]) notes[ctx.phone] = [];
      notes[ctx.phone].push({ ts: new Date().toISOString(), note: args.note.trim() });
      deps.saveNotes(notes);
      return { saved: true };
    },
  };
}
```

- [ ] **Step 4: Run it to verify it passes**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add tools.js test/tools.test.js
git commit -m "feat: save_customer_note tool"
```

---

## Task 10: `replace_kb` (owner) — complete the toolkit

**Files:**
- Modify: `tools.js`
- Test: `test/tools.test.js`

- [ ] **Step 1: Write the failing test**

Append to `test/tools.test.js`:
```js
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
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test`
Expected: FAIL — `Unknown tool: replace_kb`.

- [ ] **Step 3: Implement**

In `tools.js`, add `replaceKbDef(deps),` to `buildToolDefs`, then:
```js
function replaceKbDef(deps) {
  return {
    name: "replace_kb",
    description: "Replace the entire knowledge base with a clean merged version (use when new info updates or conflicts with existing content).",
    channels: ["owner"],
    parameters: {
      type: "object",
      properties: { content: { type: "string", description: "The complete updated knowledge base" } },
      required: ["content"],
    },
    handler: async (args) => {
      deps.replaceKB(args.content.trim());
      return { saved: true };
    },
  };
}
```

- [ ] **Step 4: Run it to verify it passes**

Run: `npm test`
Expected: PASS — full toolkit registered.

- [ ] **Step 5: Commit**

```bash
git add tools.js test/tools.test.js
git commit -m "feat: replace_kb tool — toolkit complete"
```

---

## Task 11: `runAgent` loop (provider-agnostic)

**Files:**
- Create: `llm/index.js`
- Test: `test/agent-loop.test.js`

- [ ] **Step 1: Write the failing test**

Create `test/agent-loop.test.js`:
```js
const { test } = require("node:test");
const assert = require("node:assert");
const { runAgent } = require("../llm");

test("loop runs a requested tool, threads the result, then returns text", async () => {
  const calls = [];
  // complete: first turn asks for a tool, second turn returns plain text.
  let turn = 0;
  const complete = async (messages) => {
    calls.push(messages.length);
    turn++;
    if (turn === 1) return { text: null, toolCalls: [{ id: "t1", name: "check_availability", args: { date: "2026-06-12" } }] };
    return { text: "You're booked!", toolCalls: [] };
  };
  const dispatched = [];
  const dispatch = async (name, args) => { dispatched.push({ name, args }); return { slots: ["10:00"] }; };

  const r = await runAgent({ messages: [{ role: "user", content: "hi" }], complete, dispatch, maxIterations: 4 });
  assert.equal(r.reply, "You're booked!");
  assert.equal(r.actions.length, 1);
  assert.equal(r.actions[0].name, "check_availability");
  assert.deepEqual(r.actions[0].result, { slots: ["10:00"] });
  assert.equal(dispatched.length, 1);
  assert.ok(calls[1] > calls[0]); // second completion sees more messages (tool result threaded)
});

test("loop enforces the iteration cap and forces a final text reply", async () => {
  let calls = 0;
  // Always asks for a tool; never returns text on its own.
  const complete = async (_m, tools) => {
    calls++;
    if (tools.length === 0) return { text: "final after cap", toolCalls: [] }; // forced final call
    return { text: null, toolCalls: [{ id: "x" + calls, name: "check_availability", args: { date: "d" } }] };
  };
  const dispatch = async () => ({ slots: [] });
  const r = await runAgent({ messages: [{ role: "user", content: "hi" }], complete, dispatch, maxIterations: 2 });
  assert.equal(r.reply, "final after cap");
  assert.equal(r.actions.length, 2); // exactly maxIterations tool rounds
});

test("loop returns text immediately when no tools requested", async () => {
  const complete = async () => ({ text: "just chatting", toolCalls: [] });
  const dispatch = async () => ({});
  const r = await runAgent({ messages: [{ role: "user", content: "hi" }], complete, dispatch });
  assert.equal(r.reply, "just chatting");
  assert.equal(r.actions.length, 0);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test`
Expected: FAIL — `Cannot find module '../llm'`.

- [ ] **Step 3: Implement**

Create `llm/index.js`:
```js
// Provider-agnostic tool-execution loop.
// complete(messages, toolSchemas) -> { text, toolCalls:[{id,name,args}] }
// dispatch(name, args, id) -> result object
async function runAgent({ messages, complete, dispatch, schemas = [], maxIterations = 4 }) {
  const actions = [];
  const working = messages.slice();

  for (let i = 0; i < maxIterations; i++) {
    const { text, toolCalls } = await complete(working, schemas);
    if (!toolCalls || toolCalls.length === 0) {
      return { reply: text || "", actions };
    }
    working.push({ role: "assistant", content: text || "", toolCalls });
    for (const call of toolCalls) {
      const result = await dispatch(call.name, call.args, call.id);
      actions.push({ name: call.name, args: call.args, result });
      working.push({ role: "tool", toolCallId: call.id, name: call.name, content: JSON.stringify(result) });
    }
  }

  // Cap reached: force a final completion WITHOUT tools so the user gets a reply.
  const final = await complete(working, []);
  return { reply: final.text || "", actions };
}

module.exports = { runAgent };
```

- [ ] **Step 4: Run it to verify it passes**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add llm/index.js test/agent-loop.test.js
git commit -m "feat: provider-agnostic tool-execution loop (runAgent)"
```

---

## Task 12: JSON fallback transport

**Files:**
- Create: `llm/transport-json.js`
- Test: `test/transports.test.js`

- [ ] **Step 1: Write the failing test**

Create `test/transports.test.js`:
```js
const { test } = require("node:test");
const assert = require("node:assert");
const { makeJsonComplete, parseAction, renderToolPrompt } = require("../llm/transport-json");

test("parseAction extracts a fenced action block", () => {
  const out = parseAction('Sure!\n```action\n{"tool":"check_availability","args":{"date":"2026-06-12"}}\n```');
  assert.equal(out.toolCalls.length, 1);
  assert.equal(out.toolCalls[0].name, "check_availability");
  assert.deepEqual(out.toolCalls[0].args, { date: "2026-06-12" });
});

test("parseAction tolerates an unfenced JSON action object", () => {
  const out = parseAction('{"tool":"escalate_to_human","args":{"reason":"upset"}}');
  assert.equal(out.toolCalls[0].name, "escalate_to_human");
});

test("parseAction returns plain text when no action present", () => {
  const out = parseAction("Hello, how can I help?");
  assert.equal(out.text, "Hello, how can I help?");
  assert.equal(out.toolCalls.length, 0);
});

test("makeJsonComplete injects tool docs and parses the model's reply", async () => {
  const seen = {};
  const rawCall = async (messages) => { seen.messages = messages; return '```action\n{"tool":"x","args":{}}\n```'; };
  const complete = makeJsonComplete(rawCall);
  const schemas = [{ name: "x", description: "do x", parameters: { type: "object", properties: {}, required: [] } }];
  const out = await complete([{ role: "system", content: "Base." }, { role: "user", content: "go" }], schemas);
  assert.equal(out.toolCalls[0].name, "x");
  // tool docs were appended to the system message
  assert.match(seen.messages[0].content, /AVAILABLE TOOLS/);
  assert.match(seen.messages[0].content, /"tool"/);
});

test("makeJsonComplete renders tool results back as readable text", async () => {
  const seen = {};
  const rawCall = async (messages) => { seen.messages = messages; return "All set!"; };
  const complete = makeJsonComplete(rawCall);
  const messages = [
    { role: "system", content: "Base." },
    { role: "user", content: "book it" },
    { role: "assistant", content: "", toolCalls: [{ id: "t1", name: "book_appointment", args: {} }] },
    { role: "tool", toolCallId: "t1", name: "book_appointment", content: '{"booked":true}' },
  ];
  const out = await complete(messages, []);
  assert.equal(out.text, "All set!");
  const joined = seen.messages.map((m) => m.content).join("\n");
  assert.match(joined, /TOOL RESULT \(book_appointment\)/);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test`
Expected: FAIL — `Cannot find module '../llm/transport-json'`.

- [ ] **Step 3: Implement**

Create `llm/transport-json.js`:
```js
function renderToolPrompt(schemas) {
  if (!schemas.length) return "";
  const lines = schemas.map((s) => `- ${s.name}: ${s.description}\n  args schema: ${JSON.stringify(s.parameters.properties)}; required: ${JSON.stringify(s.parameters.required || [])}`);
  return `

AVAILABLE TOOLS — you may call one by replying with ONLY a fenced block:
\`\`\`action
{"tool": "<name>", "args": { ... }}
\`\`\`
Reply with normal text when you do NOT need a tool. Call one tool at a time.

${lines.join("\n")}`;
}

function parseAction(text) {
  if (!text) return { text: "", toolCalls: [] };
  // Prefer a fenced ```action block.
  const fenced = /```(?:action)?\s*({[\s\S]*?})\s*```/i.exec(text);
  const candidate = fenced ? fenced[1] : null;
  const tryParse = (raw) => {
    try {
      const obj = JSON.parse(raw);
      if (obj && typeof obj.tool === "string") {
        return [{ id: "json-" + Date.now().toString(36), name: obj.tool, args: obj.args || {} }];
      }
    } catch (_) {}
    return null;
  };
  let calls = candidate ? tryParse(candidate) : null;
  // Fallback: a bare action object as the entire reply.
  if (!calls) {
    const bare = text.trim();
    if (bare.startsWith("{") && bare.includes('"tool"')) calls = tryParse(bare);
  }
  if (calls) return { text: "", toolCalls: calls };
  return { text: text.trim(), toolCalls: [] };
}

// Convert canonical messages into a plain chat array the raw model understands,
// folding assistant tool-calls + tool results into readable text turns.
function flatten(messages) {
  return messages.map((m) => {
    if (m.role === "assistant" && m.toolCalls && m.toolCalls.length) {
      const c = m.toolCalls[0];
      return { role: "assistant", content: `\`\`\`action\n${JSON.stringify({ tool: c.name, args: c.args })}\n\`\`\`` };
    }
    if (m.role === "tool") {
      return { role: "user", content: `TOOL RESULT (${m.name}): ${m.content}` };
    }
    return { role: m.role, content: m.content };
  });
}

// rawCall(messages) -> raw assistant string. Returns a `complete()` function.
function makeJsonComplete(rawCall) {
  return async function complete(messages, schemas) {
    const flat = flatten(messages);
    if (schemas && schemas.length && flat[0] && flat[0].role === "system") {
      flat[0] = { ...flat[0], content: flat[0].content + renderToolPrompt(schemas) };
    }
    const raw = await rawCall(flat);
    return parseAction(raw);
  };
}

module.exports = { makeJsonComplete, parseAction, renderToolPrompt };
```

- [ ] **Step 4: Run it to verify it passes**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add llm/transport-json.js test/transports.test.js
git commit -m "feat: JSON-action fallback transport"
```

---

## Task 13: Native transport (OpenAI-family / Anthropic / Gemini)

**Files:**
- Create: `llm/transport-native.js`
- Test: `test/transports.test.js`

- [ ] **Step 1: Write the failing test**

Append to `test/transports.test.js`:
```js
const { normalizeOpenAI, normalizeAnthropic, normalizeGemini,
        toOpenAITools, toAnthropicTools, toGeminiTools } = require("../llm/transport-native");

test("normalizeOpenAI maps tool_calls to the internal shape", () => {
  const resp = { choices: [{ message: { content: null, tool_calls: [
    { id: "c1", function: { name: "check_availability", arguments: '{"date":"2026-06-12"}' } },
  ] } }] };
  const out = normalizeOpenAI(resp);
  assert.equal(out.toolCalls[0].name, "check_availability");
  assert.deepEqual(out.toolCalls[0].args, { date: "2026-06-12" });
});

test("normalizeOpenAI returns plain text when no tool_calls", () => {
  const out = normalizeOpenAI({ choices: [{ message: { content: "hi there" } }] });
  assert.equal(out.text, "hi there");
  assert.equal(out.toolCalls.length, 0);
});

test("normalizeAnthropic maps tool_use blocks", () => {
  const resp = { content: [
    { type: "text", text: "let me check" },
    { type: "tool_use", id: "tu1", name: "book_appointment", input: { name: "A" } },
  ] };
  const out = normalizeAnthropic(resp);
  assert.equal(out.toolCalls[0].name, "book_appointment");
  assert.deepEqual(out.toolCalls[0].args, { name: "A" });
});

test("normalizeGemini maps functionCall parts", () => {
  const resp = { candidates: [{ content: { parts: [
    { functionCall: { name: "cancel_appointment", args: { id: "a" } } },
  ] } }] };
  const out = normalizeGemini(resp);
  assert.equal(out.toolCalls[0].name, "cancel_appointment");
  assert.deepEqual(out.toolCalls[0].args, { id: "a" });
});

test("tool schema converters produce each provider's wire shape", () => {
  const schemas = [{ name: "x", description: "do x", parameters: { type: "object", properties: { a: { type: "string" } }, required: ["a"] } }];
  assert.equal(toOpenAITools(schemas)[0].type, "function");
  assert.equal(toOpenAITools(schemas)[0].function.name, "x");
  assert.equal(toAnthropicTools(schemas)[0].name, "x");
  assert.ok(toAnthropicTools(schemas)[0].input_schema);
  assert.equal(toGeminiTools(schemas)[0].functionDeclarations[0].name, "x");
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test`
Expected: FAIL — `Cannot find module '../llm/transport-native'`.

- [ ] **Step 3: Implement**

Create `llm/transport-native.js`:
```js
// ── Schema converters (tools.js JSON Schema -> provider wire shape) ──────────
function toOpenAITools(schemas) {
  return schemas.map((s) => ({ type: "function", function: { name: s.name, description: s.description, parameters: s.parameters } }));
}
function toAnthropicTools(schemas) {
  return schemas.map((s) => ({ name: s.name, description: s.description, input_schema: s.parameters }));
}
function toGeminiTools(schemas) {
  return [{ functionDeclarations: schemas.map((s) => ({ name: s.name, description: s.description, parameters: s.parameters })) }];
}

// ── Response normalizers (provider wire shape -> internal shape) ─────────────
function normalizeOpenAI(resp) {
  const msg = resp.choices?.[0]?.message || {};
  const calls = (msg.tool_calls || []).map((c) => ({
    id: c.id, name: c.function.name,
    args: safeJson(c.function.arguments),
  }));
  return { text: msg.content || null, toolCalls: calls };
}
function normalizeAnthropic(resp) {
  const blocks = resp.content || [];
  const text = blocks.filter((b) => b.type === "text").map((b) => b.text).join("").trim() || null;
  const calls = blocks.filter((b) => b.type === "tool_use").map((b) => ({ id: b.id, name: b.name, args: b.input || {} }));
  return { text, toolCalls: calls };
}
function normalizeGemini(resp) {
  const parts = resp.candidates?.[0]?.content?.parts || [];
  const text = parts.filter((p) => p.text).map((p) => p.text).join("").trim() || null;
  const calls = parts.filter((p) => p.functionCall).map((p, i) => ({
    id: "g" + i, name: p.functionCall.name, args: p.functionCall.args || {},
  }));
  return { text, toolCalls: calls };
}

function safeJson(s) { try { return JSON.parse(s); } catch (_) { return {}; } }

// ── Message translators (internal messages -> provider wire messages) ────────
// OpenAI: assistant tool_calls + role:"tool" results.
function toOpenAIMessages(messages) {
  return messages.map((m) => {
    if (m.role === "assistant" && m.toolCalls?.length) {
      return { role: "assistant", content: m.content || null,
        tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) };
    }
    if (m.role === "tool") return { role: "tool", tool_call_id: m.toolCallId, content: m.content };
    return { role: m.role, content: m.content };
  });
}
// Anthropic: system is a top-level param; tool_use/tool_result are content blocks.
function toAnthropicMessages(messages) {
  const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const out = [];
  for (const m of messages) {
    if (m.role === "system") continue;
    if (m.role === "assistant" && m.toolCalls?.length) {
      const content = [];
      if (m.content) content.push({ type: "text", text: m.content });
      for (const c of m.toolCalls) content.push({ type: "tool_use", id: c.id, name: c.name, input: c.args });
      out.push({ role: "assistant", content });
    } else if (m.role === "tool") {
      out.push({ role: "user", content: [{ type: "tool_result", tool_use_id: m.toolCallId, content: m.content }] });
    } else {
      out.push({ role: m.role, content: m.content });
    }
  }
  return { system, messages: out };
}
// Gemini: roles are "user"/"model"; tool calls/results are functionCall/functionResponse parts.
function toGeminiContents(messages) {
  const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const contents = [];
  for (const m of messages) {
    if (m.role === "system") continue;
    if (m.role === "assistant" && m.toolCalls?.length) {
      contents.push({ role: "model", parts: m.toolCalls.map((c) => ({ functionCall: { name: c.name, args: c.args } })) });
    } else if (m.role === "tool") {
      contents.push({ role: "user", parts: [{ functionResponse: { name: m.name, response: { result: m.content } } }] });
    } else {
      contents.push({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] });
    }
  }
  return { system, contents };
}

module.exports = {
  toOpenAITools, toAnthropicTools, toGeminiTools,
  normalizeOpenAI, normalizeAnthropic, normalizeGemini,
  toOpenAIMessages, toAnthropicMessages, toGeminiContents,
};
```

- [ ] **Step 4: Run it to verify it passes**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add llm/transport-native.js test/transports.test.js
git commit -m "feat: native transport schema converters, normalizers, message translators"
```

---

## Task 14: Capability cache + downgrade decision

**Files:**
- Create: `llm/capability.js`
- Test: `test/transports.test.js`

- [ ] **Step 1: Write the failing test**

Append to `test/transports.test.js`:
```js
const { defaultMode, isToolsError, makeCapabilityCache } = require("../llm/capability");

test("defaultMode: cloud providers native, local json", () => {
  assert.equal(defaultMode("openai"), "native");
  assert.equal(defaultMode("nvidia"), "native");
  assert.equal(defaultMode("anthropic"), "native");
  assert.equal(defaultMode("gemini"), "native");
  assert.equal(defaultMode("local"), "json");
});

test("isToolsError detects tools-shaped failures", () => {
  assert.equal(isToolsError({ response: { status: 400, data: { error: { message: "tools not supported" } } } }), true);
  assert.equal(isToolsError({ response: { status: 422, data: "function calling unavailable" } }), true);
  assert.equal(isToolsError({ response: { status: 500, data: "server boom" } }), false);
  assert.equal(isToolsError({ message: "network down" }), false);
});

test("capability cache remembers a downgrade per provider+model", () => {
  const cache = makeCapabilityCache();
  assert.equal(cache.mode("openai", "gpt-x"), "native");
  cache.downgrade("openai", "gpt-x");
  assert.equal(cache.mode("openai", "gpt-x"), "json");
  assert.equal(cache.mode("openai", "other"), "native"); // scoped to model
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test`
Expected: FAIL — `Cannot find module '../llm/capability'`.

- [ ] **Step 3: Implement**

Create `llm/capability.js`:
```js
const NATIVE_PROVIDERS = new Set(["openai", "anthropic", "gemini", "nvidia", "groq"]);

function defaultMode(provider) {
  return NATIVE_PROVIDERS.has(provider) ? "native" : "json";
}

function isToolsError(err) {
  const status = err.response?.status;
  if (status !== 400 && status !== 422) return false;
  let body = err.response?.data;
  if (body && typeof body === "object") body = JSON.stringify(body);
  return /tool|function[- ]?call/i.test(String(body || ""));
}

function makeCapabilityCache() {
  const downgraded = new Set(); // `${provider}::${model}`
  const key = (p, m) => `${p}::${m}`;
  return {
    mode(provider, model) {
      if (downgraded.has(key(provider, model))) return "json";
      return defaultMode(provider);
    },
    downgrade(provider, model) { downgraded.add(key(provider, model)); },
  };
}

module.exports = { defaultMode, isToolsError, makeCapabilityCache, NATIVE_PROVIDERS };
```

- [ ] **Step 4: Run it to verify it passes**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add llm/capability.js test/transports.test.js
git commit -m "feat: capability cache + tools-error downgrade detection"
```

---

## Task 15: Transport factory (`makeComplete`) — routing + downgrade

**Files:**
- Create: `llm/factory.js`
- Test: `test/transports.test.js`

- [ ] **Step 1: Write the failing test**

Append to `test/transports.test.js`:
```js
const { makeComplete } = require("../llm/factory");

test("factory uses native, and downgrades to json on a tools-error then retries", async () => {
  const cache = makeCapabilityCache();
  let nativeCalls = 0, jsonCalls = 0;
  const nativeComplete = async () => { nativeCalls++; const e = new Error("bad"); e.response = { status: 400, data: { error: { message: "tools not supported" } } }; throw e; };
  const jsonComplete = async () => { jsonCalls++; return { text: "ok via json", toolCalls: [] }; };
  const complete = makeComplete({
    provider: "openai", model: "gpt-x", cache,
    buildNative: () => nativeComplete, buildJson: () => jsonComplete,
  });
  const out = await complete([{ role: "user", content: "hi" }], []);
  assert.equal(out.text, "ok via json");
  assert.equal(nativeCalls, 1);
  assert.equal(jsonCalls, 1);
  // a subsequent call goes straight to json (cached downgrade)
  await complete([{ role: "user", content: "again" }], []);
  assert.equal(nativeCalls, 1);
  assert.equal(jsonCalls, 2);
});

test("factory uses json transport directly for local provider", async () => {
  const cache = makeCapabilityCache();
  let jsonCalls = 0;
  const complete = makeComplete({
    provider: "local", model: "local-model", cache,
    buildNative: () => { throw new Error("should not build native"); },
    buildJson: () => async () => { jsonCalls++; return { text: "local ok", toolCalls: [] }; },
  });
  const out = await complete([{ role: "user", content: "hi" }], []);
  assert.equal(out.text, "local ok");
  assert.equal(jsonCalls, 1);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test`
Expected: FAIL — `Cannot find module '../llm/factory'`.

- [ ] **Step 3: Implement**

Create `llm/factory.js`:
```js
const { isToolsError } = require("./capability");

// buildNative() -> nativeComplete(messages, schemas)
// buildJson()   -> jsonComplete(messages, schemas)
// cache: from makeCapabilityCache()
function makeComplete({ provider, model, cache, buildNative, buildJson }) {
  let jsonComplete = null;
  const json = () => (jsonComplete ||= buildJson());

  let nativeComplete = null;
  const native = () => (nativeComplete ||= buildNative());

  return async function complete(messages, schemas) {
    if (cache.mode(provider, model) === "json") {
      return json()(messages, schemas);
    }
    try {
      return await native()(messages, schemas);
    } catch (err) {
      if (isToolsError(err)) {
        cache.downgrade(provider, model);
        return json()(messages, schemas);
      }
      throw err;
    }
  };
}

module.exports = { makeComplete };
```

- [ ] **Step 4: Run it to verify it passes**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add llm/factory.js test/transports.test.js
git commit -m "feat: transport factory with native->json downgrade"
```

---

## Task 16: Wire the engine into `index.js` (deps, raw callers, agent assembly)

This task connects the tested modules to the real app **without changing any route yet** — it adds the persistence deps, the new stores, and a single `runConversation()` helper that the call sites will use in Tasks 17-19.

**Files:**
- Modify: `index.js`

- [ ] **Step 1: Add the customer-notes store + KB write helpers**

In `index.js`, just after the Knowledge base block (`savePending` ends ~line 108), add:
```js
function appendKB(text) { fs.appendFileSync(KB_FILE, `${fs.existsSync(KB_FILE) ? "\n\n" : ""}${text}`); }
function replaceKB(text) { fs.writeFileSync(KB_FILE, text); }

const NOTES_FILE = path.join(process.cwd(), "customer-notes.json");
function loadNotes() { try { return JSON.parse(fs.readFileSync(NOTES_FILE, "utf8")); } catch (_) { return {}; } }
function saveNotes(obj) { fs.writeFileSync(NOTES_FILE, JSON.stringify(obj, null, 2)); }
```

- [ ] **Step 2: Require the new modules near the top imports**

After the existing `require(...)` lines (~line 6), add:
```js
const { createToolRegistry } = require("./tools");
const { runAgent } = require("./llm");
const { makeComplete } = require("./llm/factory");
const { makeCapabilityCache } = require("./llm/capability");
const { makeJsonComplete } = require("./llm/transport-json");
const nativeT = require("./llm/transport-native");
```

- [ ] **Step 3: Build the registry + config getter**

Before the routes section (after `processBookTag` is defined, ~line 458 — it will be deleted later, that's fine), add:
```js
function getEngineConfig() {
  return {
    businessHours: process.env.BUSINESS_HOURS || "Monday-Saturday, 9AM-6PM",
    slotMinutes: parseInt(process.env.SLOT_MINUTES || "30", 10),
    autoConfirm: process.env.AUTO_CONFIRM !== "false",
  };
}

function pushPending(item) { const p = loadPending(); p.push(item); savePending(p); }

const toolRegistry = createToolRegistry({
  loadAppointments, saveAppointments, makeId,
  loadNotes, saveNotes,
  appendKB, replaceKB,
  pushPending,
  getConfig: getEngineConfig,
});

const capabilityCache = makeCapabilityCache();
```

- [ ] **Step 4: Add the native raw-caller + `runConversation` helper**

The native transport needs a per-provider raw caller that issues a tools-aware request and returns the *normalized* `{text, toolCalls}`. Add the wiring (this reuses provider auth from the existing `call*` functions' env vars):
```js
// Native complete(messages, schemas) for the active provider. Throws tools-shaped
// errors so the factory can downgrade. Reuses the same axios endpoints as call*.
function buildNativeComplete() {
  const provider = process.env.LLM_PROVIDER || "local";
  const model = process.env.LM_MODEL || "local-model";

  if (provider === "anthropic") {
    return async (messages, schemas) => {
      const { system, messages: amsgs } = nativeT.toAnthropicMessages(messages);
      const body = { model, max_tokens: 600, system, messages: amsgs };
      if (schemas.length) body.tools = nativeT.toAnthropicTools(schemas);
      const { data } = await axios.post("https://api.anthropic.com/v1/messages", body, {
        headers: { "x-api-key": process.env.LLM_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      });
      return nativeT.normalizeAnthropic(data);
    };
  }
  if (provider === "gemini") {
    return async (messages, schemas) => {
      const { system, contents } = nativeT.toGeminiContents(messages);
      const body = { contents };
      if (system) body.systemInstruction = { parts: [{ text: system }] };
      if (schemas.length) body.tools = nativeT.toGeminiTools(schemas);
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.LLM_API_KEY}`;
      const { data } = await axios.post(url, body, { headers: { "content-type": "application/json" } });
      return nativeT.normalizeGemini(data);
    };
  }
  // OpenAI-compatible (openai / nvidia / groq / local)
  return async (messages, schemas) => {
    let baseUrl, headers = { "content-type": "application/json" };
    if (provider === "openai") { baseUrl = "https://api.openai.com"; headers.Authorization = `Bearer ${process.env.LLM_API_KEY}`; }
    else if (provider === "groq") { baseUrl = "https://api.groq.com/openai"; headers.Authorization = `Bearer ${process.env.LLM_API_KEY}`; }
    else if (provider === "nvidia") { baseUrl = "https://integrate.api.nvidia.com"; headers.Authorization = `Bearer ${process.env.LLM_API_KEY}`; }
    else { baseUrl = process.env.LM_STUDIO_URL || "http://localhost:1234"; }
    const body = { model, messages: nativeT.toOpenAIMessages(messages), temperature: 0.4, max_tokens: 600 };
    if (schemas.length) { body.tools = nativeT.toOpenAITools(schemas); body.tool_choice = "auto"; }
    const { data } = await axios.post(`${baseUrl}/v1/chat/completions`, body, { headers });
    return nativeT.normalizeOpenAI(data);
  };
}

// JSON fallback raw caller: a plain chat completion returning the assistant string.
function buildJsonComplete() {
  return makeJsonComplete(async (flatMessages) => {
    // Reuse the existing single-shot path (handles every provider's plain chat).
    return await callLLM(flatMessages, 600, 0.4);
  });
}

// One entry point the routes call.
async function runConversation({ messages, channel, phone, maxTokens }) {
  const provider = process.env.LLM_PROVIDER || "local";
  const model = process.env.LM_MODEL || "local-model";
  const complete = makeComplete({
    provider, model, cache: capabilityCache,
    buildNative: buildNativeComplete, buildJson: buildJsonComplete,
  });
  const schemas = toolRegistry.schemasForChannel(channel);
  const dispatch = (name, args) => toolRegistry.dispatch(name, args, { phone, channel });
  const maxIterations = parseInt(process.env.MAX_TOOL_ITERATIONS || "4", 10);
  return runAgent({ messages, complete, dispatch, schemas, maxIterations });
}
```

- [ ] **Step 5: Sanity check — app still boots**

Run: `node -c index.js`
Expected: no output (syntax OK). Then run: `npm test`
Expected: all prior tests still PASS (no behavior changed in routes yet).

- [ ] **Step 6: Commit**

```bash
git add index.js
git commit -m "feat: assemble tool engine in index.js (registry, transports, runConversation)"
```

---

## Task 17: Wire `/admin/simulate` to the engine (safe harness first)

**Files:**
- Modify: `index.js` (the `/admin/simulate` route)

- [ ] **Step 1: Read the current simulate route**

Read the handler at `index.js:648-679`. It uses `getSession(PREVIEW_PHONE)` (where
`PREVIEW_PHONE = "__preview__"`), pushes to `session.history`, and returns
`{ reply, escalated, bookings }`.

- [ ] **Step 2: Replace its LLM call with `runConversation`**

In the `/admin/simulate` handler, replace everything inside the `try { ... }` (the
`callLLM(...)` + `processBookTag(...)` + `[ESCALATE]` scrape + the `needsEscalation`
pending push + `res.json`) with:
```js
    const result = await runConversation({
      messages: [{ role: "system", content: getCustomerSystemPrompt(PREVIEW_PHONE) }, ...session.history],
      channel: "customer",
      phone: PREVIEW_PHONE,
    });
    const cleanReply = result.reply;
    session.history.push({ role: "assistant", content: cleanReply });

    const bookings = result.actions
      .filter((a) => a.name === "book_appointment" && a.result.booked)
      .map((a) => a.result.appointment);
    const escalated = result.actions.some((a) => a.name === "escalate_to_human");

    logActivity({ type: "message", phone: "preview", incomingText: message, reply: cleanReply, escalated });
    res.json({ reply: cleanReply, escalated, bookings });
```
(The escalation pending-push now lives inside the `escalate_to_human` tool, so the old
`loadPending()/savePending()` block is intentionally dropped here.)

- [ ] **Step 3: Manual end-to-end verification (local + nvidia)**

Run the server: `node index.js` (in another shell). Then:
```bash
PORT=$(grep -oP 'PORT=\K[0-9]+' .env || echo 47821)
curl -s -X POST "http://localhost:$PORT/admin/simulate/reset" >/dev/null
curl -s -X POST "http://localhost:$PORT/admin/simulate" -H 'Content-Type: application/json' \
  -d '{"message":"Hi, what times are open on 2026-06-12?"}'
echo
curl -s -X POST "http://localhost:$PORT/admin/simulate" -H 'Content-Type: application/json' \
  -d '{"message":"Book me a haircut at 10:00, name Ana"}'
```
Expected: the first reply lists open slots (a `check_availability` action ran); the second returns a `bookings` array with one appointment. Confirm a row appears in `appointments.json` with `phone: "__preview__"`.

- [ ] **Step 4: Commit**

```bash
git add index.js
git commit -m "feat: route /admin/simulate through the tool engine"
```

---

## Task 18: Wire `/webhook` (customer channel)

**Files:**
- Modify: `index.js` (the `/webhook` POST handler, ~line 913-980)

- [ ] **Step 1: Replace the LLM call + tag scrape**

Keep the feedback-rating shortcut (numeric reply) untouched. Replace the block from `const aiReply = await callLLM([...])` through the `needsEscalation`/`processBookTag` lines with:
```js
    const result = await runConversation({
      messages: [{ role: "system", content: getCustomerSystemPrompt(from) }, ...session.history],
      channel: "customer",
      phone: from,
    });
    const cleanReply = result.reply;
    session.history.push({ role: "assistant", content: cleanReply });
    appendChatLog(from, "assistant", cleanReply);

    const needsEscalation = result.actions.some((a) => a.name === "escalate_to_human");
    logActivity({ type: "message", phone: from, incomingText, reply: cleanReply, escalated: needsEscalation });
```
(`getCustomerSystemPrompt(from)` — the `from` arg is added in Task 20 for memory; until then the function ignores extra args, so this is forward-compatible.)

- [ ] **Step 2: Keep the send + notify logic**

The existing block stays:
```js
    try {
      await sendWhatsApp(from, cleanReply);
      if (needsEscalation) await notifyEscalation(from, incomingText);
    } catch (err) {
      console.error("WhatsApp send failed:", err.message);
    }
```
Note: the pending-queue push now happens inside the `escalate_to_human` tool, so **remove** the old `loadPending()/savePending()` block that duplicated it.

- [ ] **Step 3: Syntax + tests**

Run: `node -c index.js` (expect clean) and `npm test` (expect all pass).

- [ ] **Step 4: Commit**

```bash
git add index.js
git commit -m "feat: route /webhook through the tool engine"
```

---

## Task 19: Wire `/admin/chat` (owner channel) + delete tag-scraping

**Files:**
- Modify: `index.js` (the `/admin/chat` route + remove `processBookTag` and `extractBookData`)

- [ ] **Step 1: Replace the owner LLM call + KB regexes**

In `/admin/chat`, replace the `callLLM(...)` + `[REPLACE_KB]`/`[ADD_KB]` regex blocks with:
```js
    const result = await runConversation({
      messages: [{ role: "system", content: getBossSystemPrompt() }, ...bossHistory],
      channel: "owner",
      phone: "__owner__",
      maxTokens: 1000,
    });
    const reply = result.reply;
    bossHistory.push({ role: "assistant", content: reply });
    const kbAdded = result.actions.some((a) => (a.name === "add_kb" || a.name === "replace_kb") && a.result.saved);
```
Keep the existing behavioural-instruction auto-save heuristic and the `res.json({ reply, instructionSaved, kbAdded })` line.

- [ ] **Step 2: Delete the dead tag-scraping code**

Remove `processBookTag` (≈ lines 442-458) and `extractBookData` (≈ lines 426-440) entirely — no caller remains.

- [ ] **Step 3: Verify nothing references them**

Run: `grep -n "processBookTag\|extractBookData\|\\[BOOK:\|\\[ADD_KB\|\\[REPLACE_KB\|\\[ESCALATE\]" index.js`
Expected: only matches inside the *system-prompt strings* (the instructions to the model) — and those will be rewritten in Task 21. No code references.

- [ ] **Step 4: Syntax + tests**

Run: `node -c index.js` and `npm test`. Expected: clean + all pass.

- [ ] **Step 5: Commit**

```bash
git add index.js
git commit -m "feat: route /admin/chat through tool engine; delete [TAG] scraping"
```

---

## Task 20: Customer memory injection

**Files:**
- Modify: `index.js` (`getCustomerSystemPrompt`)

- [ ] **Step 1: Accept `phone` and append a CUSTOMER CONTEXT block**

Change the signature `function getCustomerSystemPrompt()` to `function getCustomerSystemPrompt(phone)` and, just before `return prompt;`, add:
```js
  if (phone && phone !== "__preview__") {
    const mine = loadAppointments().filter((a) => a.phone === phone);
    const notes = (loadNotes()[phone] || []).map((n) => `- ${n.note}`).join("\n");
    const upcoming = mine.filter((a) => a.status !== "cancelled")
      .map((a) => `- ${a.service} on ${a.date} ${a.time} (id ${a.id})`).join("\n");
    if (upcoming || notes) {
      prompt += `\n\nCUSTOMER CONTEXT (this customer, ${phone}):`;
      if (upcoming) prompt += `\nUpcoming appointments:\n${upcoming}`;
      if (notes) prompt += `\nSaved notes:\n${notes}`;
    }
  }
```

- [ ] **Step 2: Confirm the call site passes `phone`**

`/webhook` already calls `getCustomerSystemPrompt(from)` (Task 18). `/admin/simulate` passes `"__preview__"`, which is correctly skipped.

- [ ] **Step 3: Syntax + tests**

Run: `node -c index.js` and `npm test`. Expected: clean + all pass.

- [ ] **Step 4: Manual check**

Restart the server, simulate a booking, then via a real `from` (or temporarily allow `__preview__`) confirm the next turn's prompt would include the upcoming appointment. (Spot-check by logging `getCustomerSystemPrompt(from)` once if unsure, then remove the log.)

- [ ] **Step 5: Commit**

```bash
git add index.js
git commit -m "feat: inject per-customer memory (appointments + notes) into the system prompt"
```

---

## Task 21: Rewrite the system prompts for tool-calling

The prompts still describe the old `[TAG]` protocol. Replace those instructions with tool-oriented guidance.

**Files:**
- Modify: `index.js` (`getCustomerSystemPrompt`, `getBossSystemPrompt`)

- [ ] **Step 1: Customer prompt — replace the BOOKING/ESCALATION tag sections**

In `getCustomerSystemPrompt`, delete the `BOOKING PROCESS`, `CRITICAL TAG RULES`, and `ESCALATION` tag blocks and replace with:
```
BOOKING & CALENDAR:
- Use the check_availability tool to find real open slots before offering or confirming a time. Never invent availability.
- Once the customer confirms name, service, date, and time, call book_appointment.
- To change or cancel, call lookup_appointment first to get the appointment id, then reschedule_appointment or cancel_appointment.
- When a customer shares a lasting preference (e.g. "always mornings"), call save_customer_note.

ESCALATION:
- If the customer is upset, has a complaint, or asks something you cannot answer confidently, call escalate_to_human with a short reason, and tell them a team member will follow up.
```
Also update the `BOOKING PROCESS`-dependent wording so the `AUTO_CONFIRM` behavior reads naturally. Add near the booking section:
```js
  prompt += getEngineConfig().autoConfirm
    ? `\n- After booking a verified slot, confirm it directly to the customer.`
    : `\n- After booking, tell the customer the team will confirm shortly.`;
```

- [ ] **Step 2: Owner prompt — replace the KB tag instructions**

In `getBossSystemPrompt`, delete the `[ADD_KB:]`/`[REPLACE_KB:]` "TAG FORMAT/CRITICAL RULES" blocks and replace with:
```
KNOWLEDGE BASE MANAGEMENT:
When the owner asks you to save/add/update something in the knowledge base:
- For a genuinely new, standalone fact, call add_kb with just the raw fact.
- When the new info updates, conflicts with, or merges into existing content, call replace_kb with the COMPLETE merged knowledge base.
Only call these when the owner explicitly asks to save/add/update — not for normal conversation.
```

- [ ] **Step 3: Syntax + tests + manual**

Run: `node -c index.js` and `npm test` (clean + pass). Then re-run the Task 17 manual simulate flow and confirm booking + availability still work with the new prompt wording.

- [ ] **Step 4: Commit**

```bash
git add index.js
git commit -m "feat: rewrite system prompts for tool-calling (drop [TAG] instructions)"
```

---

## Task 22: Settings — `AUTO_CONFIRM`, `SLOT_MINUTES`, `MAX_TOOL_ITERATIONS`

**Files:**
- Modify: `index.js` (`/admin/settings` GET + POST allow-list)
- Modify: `public/index.html` (settings form)
- Modify: `_.env.example.txt`

- [ ] **Step 1: Expose the settings in GET `/admin/settings`**

In the `/admin/settings` GET response object, add:
```js
    AUTO_CONFIRM: process.env.AUTO_CONFIRM ?? "true",
    SLOT_MINUTES: process.env.SLOT_MINUTES || "30",
    MAX_TOOL_ITERATIONS: process.env.MAX_TOOL_ITERATIONS || "4",
```

- [ ] **Step 2: Make POST `/admin/settings` MERGE instead of overwrite**

The current POST handler rewrites the *entire* `.env` from `req.body`, so any key the
form doesn't send is wiped on every save. `MAX_TOOL_ITERATIONS` is env-only (no UI
field), so without a fix it would be erased the first time the owner saves settings.
Change the handler to merge posted keys over the existing `.env`. Replace the body of
`app.post("/admin/settings", ...)` with:
```js
app.post("/admin/settings", (req, res) => {
  const settings = req.body;
  const envPath = path.join(process.cwd(), ".env");

  // Merge over existing .env so keys absent from the form (e.g. MAX_TOOL_ITERATIONS)
  // are preserved rather than wiped.
  let existing = {};
  try { existing = require("dotenv").parse(fs.readFileSync(envPath, "utf8")); } catch (_) {}
  const merged = { ...existing, ...settings };

  const lines = Object.entries(merged).map(([k, v]) => {
    if (String(v).includes("\n")) {
      return `${k}="${String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;
    }
    return `${k}=${v}`;
  });

  fs.writeFileSync(envPath, lines.join("\n") + "\n");
  Object.entries(settings).forEach(([k, v]) => { process.env[k] = String(v); });

  res.json({ ok: true, message: "Settings saved. Restart required to apply port changes." });
});
```
(`AUTO_CONFIRM` and `SLOT_MINUTES` arrive via the form keys added in Step 3;
`MAX_TOOL_ITERATIONS` stays env-only and is now preserved by the merge.)

- [ ] **Step 3: Add the UI fields**

In `public/index.html`, in the settings view near the booking/reminder toggles, add:
```html
<label class="setting-row">
  <span>Auto-confirm bookings</span>
  <input type="checkbox" id="s-AUTO_CONFIRM">
</label>
<label class="setting-row">
  <span>Slot length (minutes)</span>
  <input type="number" id="s-SLOT_MINUTES" min="5" step="5" placeholder="30">
</label>
```
Add `AUTO_CONFIRM` to the checkbox-keys array in `saveSettings()` (the `['REMINDER_24H', ...]` list) and `SLOT_MINUTES` to the text-keys array (`keys`). Ensure `loadSettings()` (wherever GET values are applied to the form) sets the checkbox: `el.checked = (val === 'true')`.

- [ ] **Step 4: Document in `_.env.example.txt`**

Under the AI Provider section, add:
```
# ── Booking engine ───────────────────────────────────────────────────────────
AUTO_CONFIRM=true        # true: bot confirms a verified slot; false: "team will confirm"
SLOT_MINUTES=30          # availability slot length
MAX_TOOL_ITERATIONS=4    # max tool round-trips per message
```

- [ ] **Step 5: Verify**

Run: `node -c index.js`, `npm test`. Start the server, open Settings, toggle Auto-confirm off, save, and confirm `.env` now contains `AUTO_CONFIRM=false`.

- [ ] **Step 6: Commit**

```bash
git add index.js public/index.html _.env.example.txt
git commit -m "feat: AUTO_CONFIRM / SLOT_MINUTES / MAX_TOOL_ITERATIONS settings"
```

---

## Task 23: Final integration pass + docs

**Files:**
- Modify: `README.md` (if present) or create a short note in the spec folder
- No code unless a check fails

- [ ] **Step 1: Full regression**

Run: `npm test`
Expected: all suites pass.

- [ ] **Step 2: Live smoke on the active provider (nvidia key in `.env`)**

Repeat the Task 17 curl flow end-to-end and confirm: availability lists slots, booking writes a row, asking to cancel triggers `lookup_appointment` + `cancel_appointment` and flips `status` to `cancelled`.

- [ ] **Step 3: Local-provider smoke (fallback path)**

Temporarily set `LLM_PROVIDER=local` (LM Studio running). Run the same flow. Confirm the JSON-action transport drives the same tools (check `appointments.json`). Restore `.env`.

- [ ] **Step 4: Update the spec status + README**

Mark the spec `Status: Implemented`. If `README.md` documents features, add a line that booking/reschedule/cancel/availability are now tool-driven across providers.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "docs: mark tool-calling rebuild implemented; note new capabilities"
```

---

## Self-review notes (for the implementer)

- **Spec coverage:** loop (T11), hybrid transports + downgrade (T12-15), full toolkit (T2-10), phone-scoping enforced in code (T3-7 tests), check_availability without external calendar (T5), memory injection (T20), AUTO_CONFIRM/SLOT_MINUTES (T22), simulator-first rollout (T17 → T18 → T19), tag-scraping deleted (T19). All spec sections map to a task.
- **No new runtime dependencies** — `node:test` is built in; `@yao-pkg/pkg` bundles `tools.js`/`llm/**` like any other source (they live under the package root, matched by default).
- **Type consistency:** `complete(messages, schemas) -> {text, toolCalls:[{id,name,args}]}`, tool result objects, and the `{name,args,result}` action shape are identical across T11-T19.
