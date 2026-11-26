// Lightweight JSON-Schema check: required keys present + primitive types.
// Sufficient for our flat tool schemas; avoids a dependency.
const { resetReminderState } = require("./reminders");
const bentos = require("./bentos");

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
  const defs = buildToolDefs(deps); // defined below; starts with book + add_kb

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
      console.error(`[tool:${name}] handler error:`, err);
      return { error: err.message };
    }
  }

  return { defs, schemasForChannel, dispatch };
}

// Tool definitions are assembled here; later tasks add entries.
function buildToolDefs(deps) {
  return [
    bookAppointmentDef(deps),
    lookupAppointmentDef(deps),
    checkAvailabilityDef(deps),
    rescheduleAppointmentDef(deps),
    cancelAppointmentDef(deps),
    escalateDef(deps),
    saveNoteDef(deps),
    addKbDef(deps),
    replaceKbDef(deps),
    listBentosDef(deps),
    suggestBentosDef(deps),
    addBentoDef(deps),
    removeBentoDef(deps),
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
      // When auto-confirm is off, record the booking as "pending" so it is
      // distinguishable in the dashboard (it still occupies the slot).
      const status = deps.getConfig().autoConfirm ? "booked" : "pending";
      const appt = {
        id: deps.makeId(),
        customerName: args.name,
        phone: ctx.phone,
        service: args.service,
        date: args.date,
        time: args.time,
        location: args.location || "",
        price: args.price || "",
        notes: "",
        bookedByBot: true,
        status,
        createdAt: new Date().toISOString(),
      };
      const list = deps.loadAppointments();
      list.push(appt);
      deps.saveAppointments(list);
      return { booked: true, appointment: appt };
    },
  };
}

// ── lookup_appointment ─────────────────────────────────────────────────────
function lookupAppointmentDef(deps) {
  return {
    name: "lookup_appointment",
    description: "Find the current customer's existing active (non-cancelled) appointments. Use before rescheduling or cancelling.",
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

// ── check_availability ────────────────────────────────────────────────────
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

// ── reschedule_appointment ─────────────────────────────────────────────────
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
      list[idx] = resetReminderState({ ...list[idx], date: args.date, time: args.time });
      deps.saveAppointments(list);
      return { rescheduled: true, appointment: list[idx] };
    },
  };
}

// ── cancel_appointment ─────────────────────────────────────────────────────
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

// ── escalate_to_human ──────────────────────────────────────────────────────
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

// ── save_customer_note ────────────────────────────────────────────────────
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

// ── replace_kb (owner) ────────────────────────────────────────────────────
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

// ── Bentos (owner) ────────────────────────────────────────────────────────
function listBentosDef(deps) {
  return {
    name: "list_bentos",
    description: "List the metric widgets (bentos) currently on the owner's Bentos page.",
    channels: ["owner"],
    parameters: { type: "object", properties: {} },
    handler: async () => ({
      bentos: deps.loadBentos().map((b) => ({ id: b.id, title: b.title, source: b.source, measure: b.measure, display: b.display })),
    }),
  };
}

function suggestBentosDef(deps) {
  return {
    name: "suggest_bentos",
    description: "Get data-driven ideas for new bentos that are not on the board yet. Present them to the owner; call add_bento for the ones they want.",
    channels: ["owner"],
    parameters: { type: "object", properties: {} },
    handler: async () => ({
      suggestions: bentos.suggestions(deps.getBentoData(), deps.loadBentos()).map((s) => ({ why: s.why, spec: s.spec })),
    }),
  };
}

function addBentoDef(deps) {
  return {
    name: "add_bento",
    description:
      "Create a metric widget on the Bentos page. Choose from the allowed values only. " +
      "source: appointments|payments|feedback|messages|manual. measure: count|sum|avg|rate (rate = % of rows matching the filter). " +
      "when (appointments): past|upcoming|created. rangeDays: 1-365. groupBy: day|weekday|hour|service|status (optional, makes a chart). " +
      "display: number|bar|line|list. size: s|m|l. filter_status e.g. booked|cancelled|no-show|pending (payments: received|refunded; messages: user|assistant).",
    channels: ["owner"],
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short widget title" },
        emoji: { type: "string", description: "One emoji" },
        source: { type: "string" },
        measure: { type: "string" },
        when: { type: "string" },
        rangeDays: { type: "number" },
        groupBy: { type: "string" },
        display: { type: "string" },
        size: { type: "string" },
        filter_status: { type: "string" },
        filter_service: { type: "string" },
        compare: { type: "string", description: "\"true\" to show change vs the previous period" },
      },
      required: ["title"],
    },
    handler: async (args) => {
      const { filter_status, filter_service, ...rest } = args;
      const v = bentos.validateSpec({ ...rest, filter: { status: filter_status, service: filter_service } });
      if (!v.ok) return { error: v.error };
      const list = deps.loadBentos();
      const bento = { id: deps.makeId(), createdBy: "ai", ...v.spec, ...(v.spec.source === "manual" ? { entries: [] } : {}) };
      list.push(bento);
      deps.saveBentos(list);
      return { added: true, id: bento.id, title: bento.title };
    },
  };
}

function removeBentoDef(deps) {
  return {
    name: "remove_bento",
    description: "Remove a bento from the Bentos page by id (get ids from list_bentos).",
    channels: ["owner"],
    parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    handler: async (args) => {
      const list = deps.loadBentos();
      const next = list.filter((b) => b.id !== args.id);
      if (next.length === list.length) return { error: "Bento not found" };
      deps.saveBentos(next);
      return { removed: true };
    },
  };
}

module.exports = { createToolRegistry, validateArgs };
