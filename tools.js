// Lightweight JSON-Schema check: required keys present + primitive types.
// Sufficient for our flat tool schemas; avoids a dependency.
const { resetReminderState } = require("./reminders");
const bentos = require("./bentos");
const sched = require("./schedule");
const gapsLib = require("./gaps");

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
    getScheduleDef(deps),
    addHolidayDef(deps),
    removeHolidayDef(deps),
    setDayHoursDef(deps),
    setServiceDurationDef(deps),
    setDailyDigestDef(deps),
    listKbGapsDef(deps),
    resolveKbGapDef(deps),
    offerTimeSlotsDef(deps),
    offerChoicesDef(deps),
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
      const check = sched.validateBooking(scheduleOf(deps), bookingsForChecks(deps), args, deps.getConfig().slotMinutes || 30);
      if (!check.ok) return { error: check.error };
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

// Owner-approval mode: cancellations and reschedules wait for a yes. Off unless the host provides requestApproval.
const needsApproval = (deps) => !!(deps.getConfig().requireApproval && deps.requestApproval);
const APPROVAL_NOTE = "The team has to approve this change. It has NOT happened yet — tell the customer you've sent the request and they'll get a message once it's confirmed.";

// ── check_availability ────────────────────────────────────────────────────
// Structured schedule when the host provides one; otherwise derive it from the
// legacy free-text business-hours setting.
// Bookings plus busy time imported from the owner's other calendar, for deciding what's free.
const bookingsForChecks = (deps) => (deps.loadBusyAwareAppointments ? deps.loadBusyAwareAppointments() : deps.loadAppointments());

function scheduleOf(deps) {
  return deps.getSchedule ? deps.getSchedule() : sched.defaultSchedule(deps.getConfig().businessHours);
}

function checkAvailabilityDef(deps) {
  return {
    name: "check_availability",
    description: "List open appointment time slots for a given date, accounting for opening hours, holidays and how long the service takes. Use before offering or booking a time.",
    channels: ["customer"],
    parameters: {
      type: "object",
      properties: {
        date: { type: "string", description: "YYYY-MM-DD" },
        service: { type: "string", description: "Service the customer wants (so its duration is respected)" },
      },
      required: ["date"],
    },
    handler: async (args) => {
      const cfg = deps.getConfig();
      const r = sched.availableSlots(scheduleOf(deps), args.date, bookingsForChecks(deps), {
        service: args.service, slotMinutes: cfg.slotMinutes || 30,
      });
      if (r.closed) return { date: args.date, closed: true, reason: r.reason, slots: [] };
      return { date: args.date, holiday: r.holiday, minutesNeeded: r.minutes, slots: r.slots };
    },
  };
}

// ── reschedule_appointment ─────────────────────────────────────────────────
function rescheduleAppointmentDef(deps) {
  return {
    name: "reschedule_appointment",
    description: "Move the customer's existing appointment to a new date/time. Check availability first. If the result says requested/pendingApproval the move has not happened yet.",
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
      const check = sched.validateBooking(scheduleOf(deps), bookingsForChecks(deps), { date: args.date, time: args.time, service: list[idx].service, ignoreId: args.id }, deps.getConfig().slotMinutes || 30);
      if (!check.ok) return { error: check.error };
      if (needsApproval(deps)) {                       // the owner wants to say yes first: file a request instead of moving it
        const r = deps.requestApproval({ kind: "reschedule", appt: list[idx], to: { date: args.date, time: args.time } });
        return { requested: true, pendingApproval: true, kind: "reschedule", appointment: list[idx], proposed: { date: args.date, time: args.time }, alreadyPending: !r.created, note: APPROVAL_NOTE };
      }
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
    description: "Cancel the customer's existing appointment. If the result says requested/pendingApproval it has not been cancelled yet.",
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
      if (needsApproval(deps)) {
        const r = deps.requestApproval({ kind: "cancel", appt: list[idx], to: null });
        return { requested: true, pendingApproval: true, kind: "cancel", appointment: list[idx], alreadyPending: !r.created, note: APPROVAL_NOTE };
      }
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
    description:
      "Hand the conversation to a human team member when the customer is upset or the request is beyond you. " +
      "Set kind to \"unknown\" when it is a factual question you cannot answer from the knowledge base (it is then added to the owner's list of knowledge gaps), " +
      "or \"complaint\" for an upset customer or any other reason.",
    channels: ["customer"],
    parameters: {
      type: "object",
      properties: {
        reason: { type: "string", description: "Short reason for escalation" },
        kind: { type: "string", description: "unknown | complaint" },
      },
      required: ["reason"],
    },
    handler: async (args, ctx) => {
      // Complaints aren't missing knowledge, so they stay out of the gap list.
      if (args.kind !== "complaint") {
        deps.pushPending({
          question: (ctx.userText || "").trim() || args.reason, // the customer's actual words when we have them
          reason: args.reason,
          phone: ctx.phone,
          timestamp: new Date().toISOString(),
        });
      }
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

// ── Schedule management (owner) ───────────────────────────────────────────
function saveValidated(deps, next) {
  const v = sched.validateSchedule(next, deps.getConfig().businessHours);
  if (!v.ok) return { error: v.error };
  deps.saveSchedule(v.schedule);
  return { ok: true, schedule: v.schedule };
}

function getScheduleDef(deps) {
  return {
    name: "get_schedule",
    description: "Show the current opening hours, holidays, service durations and buffer time.",
    channels: ["owner"],
    parameters: { type: "object", properties: {} },
    handler: async () => ({ summary: sched.describe(scheduleOf(deps)) }),
  };
}

function addHolidayDef(deps) {
  return {
    name: "add_holiday",
    description:
      "Close the business on a date or date range (or give special hours). Dates are YYYY-MM-DD; for one day pass only 'from'. " +
      "Pass open and close (HH:MM 24h) instead of closing fully. Warns about existing bookings that fall inside it.",
    channels: ["owner"],
    parameters: {
      type: "object",
      properties: {
        from: { type: "string", description: "First date YYYY-MM-DD" },
        to: { type: "string", description: "Last date YYYY-MM-DD (omit for a single day)" },
        name: { type: "string", description: "e.g. Christmas, Staff training" },
        open: { type: "string", description: "Special opening time HH:MM (omit to close all day)" },
        close: { type: "string", description: "Special closing time HH:MM" },
      },
      required: ["from"],
    },
    handler: async (args) => {
      const cur = scheduleOf(deps);
      const holiday = { from: args.from, to: args.to || args.from, name: args.name || "Closed" };
      if (args.open && args.close) holiday.hours = [[args.open, args.close]];
      const res = saveValidated(deps, { ...cur, holidays: [...cur.holidays.filter((h) => !(h.from === holiday.from && h.to === holiday.to)), holiday] });
      if (res.error) return res;
      const hit = sched.appointmentsOnHoliday(deps.loadAppointments(), holiday);
      return {
        added: true,
        conflicts: hit.map((a) => ({ id: a.id, customer: a.customerName, date: a.date, time: a.time })),
        note: hit.length ? `${hit.length} existing appointment(s) fall inside this closure — tell the owner so they can reschedule or cancel them.` : undefined,
      };
    },
  };
}

function removeHolidayDef(deps) {
  return {
    name: "remove_holiday",
    description: "Remove a holiday/closure that starts on the given date (YYYY-MM-DD).",
    channels: ["owner"],
    parameters: { type: "object", properties: { from: { type: "string", description: "Start date of the holiday" } }, required: ["from"] },
    handler: async (args) => {
      const cur = scheduleOf(deps);
      const next = cur.holidays.filter((h) => h.from !== args.from);
      if (next.length === cur.holidays.length) return { error: "No holiday starts on that date" };
      return saveValidated(deps, { ...cur, holidays: next }).error ? { error: "Could not save" } : { removed: true };
    },
  };
}

function setDayHoursDef(deps) {
  return {
    name: "set_day_hours",
    description: "Change the regular opening hours for a weekday. Omit open/close (or pass closed=\"true\") to close that day all week. A second shift (e.g. after lunch) can use open2/close2.",
    channels: ["owner"],
    parameters: {
      type: "object",
      properties: {
        day: { type: "string", description: "mon|tue|wed|thu|fri|sat|sun" },
        open: { type: "string", description: "HH:MM 24h" },
        close: { type: "string", description: "HH:MM 24h" },
        open2: { type: "string", description: "Optional second shift start" },
        close2: { type: "string", description: "Optional second shift end" },
        closed: { type: "string", description: "\"true\" to close this weekday" },
      },
      required: ["day"],
    },
    handler: async (args) => {
      const day = String(args.day).toLowerCase().slice(0, 3);
      if (!sched.DAYS.includes(day)) return { error: "day must be mon|tue|wed|thu|fri|sat|sun" };
      const cur = scheduleOf(deps);
      const iv = [];
      if (args.closed !== "true" && args.open && args.close) iv.push([args.open, args.close]);
      if (iv.length && args.open2 && args.close2) iv.push([args.open2, args.close2]);
      if (args.closed !== "true" && !iv.length) return { error: "Provide open and close (HH:MM), or closed=\"true\"" };
      const res = saveValidated(deps, { ...cur, weekly: { ...cur.weekly, [day]: iv } });
      return res.error ? res : { updated: true, summary: sched.describe(res.schedule) };
    },
  };
}

function setServiceDurationDef(deps) {
  return {
    name: "set_service_duration",
    description: "Set how many minutes a named service takes (5-720), and optionally the buffer between all appointments.",
    channels: ["owner"],
    parameters: {
      type: "object",
      properties: {
        service: { type: "string", description: "Service name" },
        minutes: { type: "number", description: "Duration in minutes" },
        bufferMinutes: { type: "number", description: "Optional gap between appointments, in minutes" },
      },
      required: ["service", "minutes"],
    },
    handler: async (args) => {
      const cur = scheduleOf(deps);
      const services = [...cur.services.filter((s) => s.name.toLowerCase() !== args.service.trim().toLowerCase()), { name: args.service, minutes: args.minutes }];
      const res = saveValidated(deps, { ...cur, services, bufferMinutes: args.bufferMinutes ?? cur.bufferMinutes });
      return res.error ? res : { updated: true };
    },
  };
}

// ── Daily digest (owner) ──────────────────────────────────────────────────
function setDailyDigestDef(deps) {
  return {
    name: "set_daily_digest",
    description: "Turn the owner's daily morning WhatsApp digest on or off, and/or set the time it is sent.",
    channels: ["owner"],
    parameters: {
      type: "object",
      properties: {
        enabled: { type: "string", description: "\"true\" or \"false\"" },
        time: { type: "string", description: "HH:MM 24-hour, e.g. 08:00" },
      },
    },
    handler: async (args) => {
      const change = {};
      if (args.enabled !== undefined) {
        if (!["true", "false"].includes(args.enabled)) return { error: "enabled must be \"true\" or \"false\"" };
        change.DIGEST_ENABLED = args.enabled;
      }
      if (args.time !== undefined) {
        const m = /^(\d{1,2}):(\d{2})$/.exec(args.time);
        if (!m || +m[1] > 23 || +m[2] > 59) return { error: "time must be HH:MM (24-hour)" };
        change.DIGEST_TIME = `${m[1].padStart(2, "0")}:${m[2]}`;
      }
      if (!Object.keys(change).length) return { error: "Provide enabled and/or time" };
      deps.applySettings(change);
      return { updated: true, ...change };
    },
  };
}

// ── Knowledge gaps (owner) ────────────────────────────────────────────────
function listKbGapsDef(deps) {
  return {
    name: "list_kb_gaps",
    description: "List questions customers asked that are not in the knowledge base yet, most-asked first. Use when the owner asks what the bot couldn't answer, or what to add to the knowledge base.",
    channels: ["owner"],
    parameters: { type: "object", properties: {} },
    handler: async () => ({
      gaps: deps.loadGaps().slice(0, 15).map((g) => ({
        id: g.id, question: g.question, timesAsked: g.count || 1, customers: (g.askers || []).length || 1,
        ownerAlreadyAnswered: deps.ownerAnswerFor ? deps.ownerAnswerFor(g) : undefined,
      })),
    }),
  };
}

function resolveKbGapDef(deps) {
  return {
    name: "resolve_kb_gap",
    description: "Answer a knowledge gap: saves the question and answer to the knowledge base and removes it from the gap list. Use the id from list_kb_gaps and the answer the owner gave.",
    channels: ["owner"],
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "Gap id from list_kb_gaps" },
        answer: { type: "string", description: "The answer, exactly as the owner stated it" },
      },
      required: ["id", "answer"],
    },
    handler: async (args) => {
      const gaps = deps.loadGaps();
      const gap = gaps.find((g) => g.id === args.id);
      if (!gap) return { error: "Gap not found" };
      deps.appendKB(gapsLib.formatEntry(gap.question, args.answer));
      deps.saveGaps(gaps.filter((g) => g.id !== args.id));
      return { saved: true };
    },
  };
}

// ── Tap-to-reply messages (customer) ──────────────────────────────────────
// These don't send anything themselves: the host attaches the buttons/list to the
// reply the model writes next, so the customer gets one message with tappable options.
const interactiveOn = (deps) => deps.getConfig().interactive !== false;

function offerTimeSlotsDef(deps) {
  return {
    name: "offer_time_slots",
    description:
      "Offer the customer a tappable list of open times for ONE date (use instead of typing the times out). " +
      "A list of up to 10 slots is attached to your next reply, so keep that reply short and do not repeat the times. " +
      "When the customer taps a time you receive it as a message — then confirm details and book.",
    channels: ["customer"],
    parameters: {
      type: "object",
      properties: {
        date: { type: "string", description: "YYYY-MM-DD" },
        service: { type: "string", description: "Service wanted, so its duration is respected" },
      },
      required: ["date"],
    },
    handler: async (args) => {
      const cfg = deps.getConfig();
      const r = sched.availableSlots(scheduleOf(deps), args.date, bookingsForChecks(deps), { service: args.service, slotMinutes: cfg.slotMinutes || 30 });
      if (r.closed) return { offered: false, date: args.date, closed: true, reason: r.reason, note: "Closed that day — suggest another date." };
      if (!r.slots.length) return { offered: false, date: args.date, slots: [], note: "Fully booked that day — suggest another date." };
      if (!interactiveOn(deps)) return { offered: false, date: args.date, slots: r.slots.map((s) => s.time), note: "Buttons are off: list a few of these times in your message." };
      return { offered: true, date: args.date, service: args.service || "", minutes: r.minutes, slots: r.slots, note: "A tappable list of these times will be attached to your reply." };
    },
  };
}

function offerChoicesDef(deps) {
  return {
    name: "offer_choices",
    description:
      "Give the customer 2-10 tappable options for a short question (e.g. which service, yes/no). " +
      "Options appear as buttons (up to 3 short ones) or a list, attached to your next reply. Do not also type the options out.",
    channels: ["customer"],
    parameters: {
      type: "object",
      properties: { options: { type: "string", description: "Options separated by | , e.g. Haircut|Beard trim|Both" } },
      required: ["options"],
    },
    handler: async (args) => {
      const options = String(args.options).split("|").map((o) => o.trim()).filter(Boolean);
      if (options.length < 2) return { offered: false, error: "Provide at least two options separated by |" };
      if (!interactiveOn(deps)) return { offered: false, note: "Buttons are off: ask the question in plain text." };
      return { offered: true, options: options.slice(0, 10), note: "These will be attached to your reply as tappable options." };
    },
  };
}

module.exports = { createToolRegistry, validateArgs };
