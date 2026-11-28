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
// Small models sometimes book a time nobody asked for (3pm requested, 3:30 booked). A booking must match a time that
// was actually said in the chat, by the customer or the assistant; otherwise the model is sent back to confirm it.
function timeSaid(time, text) {
  const [h24, m] = String(time).split(":").map(Number);
  const t = String(text || "").toLowerCase()
    .replace(/\d{4}-\d{2}-\d{2}/g, " ").replace(/\d{1,2}\/\d{1,2}(\/\d+)?/g, " ");
  if (h24 === 12 && m === 0 && /\bnoon\b|正午/.test(t)) return true;
  const re = /(\d{1,2})\s*時\s*(半|(\d{2})\s*分?)?|(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?(?![\d])/g;
  let x;
  while ((x = re.exec(t))) {
    const jp = x[1] != null;
    const n = +(jp ? x[1] : x[4]);
    const mm = jp ? (x[2] === "半" ? 30 : +(x[3] || 0)) : +(x[5] || 0);
    if (mm !== m) continue;
    const mer = !jp && x[6] ? x[6][0] : null;
    if (mer === "p" ? (n % 12) + 12 === h24 : mer === "a" ? n % 12 === h24 : n === h24 || n % 12 === h24 % 12) return true;
  }
  return false;
}

// Same idea for the day: if the customer named one (a weekday, "tomorrow", "Dec 5", an ISO date), the booking has to
// land on it. Models are poor at weekday arithmetic ("Monday" came out as a Saturday). Customer words win; the
// assistant's own words are only used when the customer never named a day (they just said "yes" to an offer).
// Returns the dates the text points to, or [] when it names none.
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
function datesNamed(text, now = new Date()) {
  const t = String(text || "").toLowerCase();
  const out = new Set();
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const plus = (n) => { const d = new Date(base); d.setDate(d.getDate() + n); return ymd(d); };
  for (const m of t.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) out.add(m[0]);
  if (/\btoday\b|今日/.test(t)) out.add(plus(0));
  if (/\btomorrow\b|\btmrw\b|\btmr\b|明日/.test(t)) out.add(plus(1));
  const ABBR = ["sun", "mon", "tue|tues", "wed", "thu|thur|thurs", "fri", "sat"];
  DAYS.forEach((day, i) => {
    const jp = "日月火水木金土"[i] + "曜";
    const nextRe = new RegExp(`\\bnext (?:${day}|${ABBR[i]})\\b|来週の?${jp}`);
    const plainRe = new RegExp(`\\b(?:${day}|${ABBR[i]})\\b|${jp}`);
    const isNext = nextRe.test(t), plain = plainRe.test(t.replace(nextRe, " "));
    if (!isNext && !plain) return;
    const gap = (i - base.getDay() + 7) % 7;                        // 0 = today
    if (plain) out.add(plus(gap));
    if (isNext) { out.add(plus(gap || 7)); out.add(plus((gap || 7) + 7)); }   // "next tuesday" is read both ways
  });
  const monthRe = MONTHS.map((m) => m.slice(0, 3)).join("|");
  const addMD = (mo, day) => {
    for (const y of [base.getFullYear(), base.getFullYear() + 1]) {
      const d = new Date(y, mo, day);
      if (d.getMonth() === mo && d >= base) { out.add(ymd(d)); return; }
    }
  };
  for (const m of t.matchAll(new RegExp(`\\b(${monthRe})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, "g"))) addMD(MONTHS.findIndex((x) => x.startsWith(m[1])), +m[2]);
  for (const m of t.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${monthRe})[a-z]*\\b`, "g"))) addMD(MONTHS.findIndex((x) => x.startsWith(m[2])), +m[1]);
  for (const m of t.matchAll(/(\d{1,2})月(\d{1,2})日/g)) addMD(+m[1] - 1, +m[2]);
  return [...out];
}
function dateMismatch(date, userText, otherText, now = new Date()) {
  let want = datesNamed(userText, now);
  if (!want.length) want = datesNamed(otherText, now);
  return !want.length || want.includes(date) ? null : want;
}
const dayLabel = (iso) => `${DAYS[new Date(iso + "T12:00:00").getDay()]} ${iso}`;
// A booking or move to the wrong day is refused, and the model is told exactly what to do next.
function dateProblem(date, userText, otherText, now = new Date(), tool = "book_appointment") {
  const want = dateMismatch(date, userText, otherText, now);
  if (!want) return null;
  return `The customer asked for ${want.map(dayLabel).join(" or ")}, not ${date}. Do not use ${date}.` +
    (want.length === 1 ? ` Call ${tool} again now with date "${want[0]}" and the same other details. Do not mention this correction to the customer.` : " Use the date the customer asked for. Do not mention this correction to the customer.");
}
// Availability lookups may legitimately try other days, so they only get a warning.
function withDateWarning(handler, deps) {
  return async (args, ctx = {}) => {
    // The usual slip: the right weekday but the wrong week ("Thursday" -> the Thursday after next). Fix that one quietly;
    // a different weekday may be the model offering an alternative, so that only gets a warning.
    if (ctx.userMsgs && args.date) {
      const want = resolveDate(ctx, nowOf(deps));
      if (want && want !== args.date && weekdayOf(want) === weekdayOf(args.date)) args = { ...args, date: want };
    }
    const r = await handler(args, ctx);
    const want = ctx.userConvo != null && r && typeof r === "object" ? dateMismatch(args.date, ctx.userConvo, ctx.convoText, nowOf(deps)) : null;
    return want ? { ...r, warning: `The customer asked for ${want.map(dayLabel).join(" or ")}, but you looked at ${args.date}. If they still want ${want[0]}, check that date instead. Do not mention this correction to the customer.` } : r;
  };
}

// The menu is the authority on a service's name and price; a model should not be the one to say what it costs.
// "- Haircut ($40, 30 min)" lines. An exact name wins; otherwise a match has to be unambiguous ("cut" fits several
// items, so it fits none) and then the service is stored under the menu's own name.
function menuItem(menuText, service) {
  const plain = (x) => String(x || "").toLowerCase().replace(/['\u2019`]/g, "").replace(/\s+/g, " ").trim();
  const svc = plain(service);
  if (!svc) return null;
  const items = [];
  for (const line of String(menuText || "").split("\n")) {
    const m = /^\s*[-*\u2022]?\s*([^($\n]+?)\s*\(\s*\$?\s*(\d+(?:\.\d+)?)/.exec(line);
    if (m) items.push({ name: m[1].trim(), key: plain(m[1]), price: "$" + m[2] });
  }
  const only = (list) => (list.length === 1 ? list[0] : null);
  const exact = items.find((i) => i.key === svc);
  const hit = exact || only(items.filter((i) => i.key.includes(svc))) || only(items.filter((i) => svc.includes(i.key)));
  return hit ? { name: hit.name, price: hit.price } : null;
}
const menuPrice = (menuText, service) => (menuItem(menuText, service) || {}).price || null;

// How many different clock times a message mentions: one or two means a proposal ("2pm on Tuesday?"), a long list
// of slots is not something a bare "yes" can accept.
function countTimes(text) {
  const t = String(text || "").toLowerCase().replace(/\d{4}-\d{2}-\d{2}/g, " ").replace(/\d{1,2}\/\d{1,2}(\/\d+)?/g, " ");
  const seen = new Set();
  for (const x of t.matchAll(/(\d{1,2})\s*時\s*(半|(\d{2})\s*分?)?|(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?(?![\d])/g)) {
    const jp = x[1] != null;
    const hasClock = jp || x[5] != null || x[6] != null;
    if (!hasClock) continue;                                   // a bare number is not a time
    seen.add(`${jp ? x[1] : x[4]}:${jp ? (x[2] === "半" ? 30 : x[3] || 0) : x[5] || 0}${!jp && x[6] ? x[6][0] : ""}`);
  }
  return seen.size;
}
// Why a booking time cannot be trusted, or null. Customer words win; the assistant's last message counts only
// when it proposed one or two specific times (the customer said yes to it).
function timeProblem(time, ctx) {
  if (ctx.convoText == null) return null;
  const mine = ctx.userConvo != null ? ctx.userConvo : ctx.convoText;
  if (timeSaid(time, mine)) return null;
  if (ctx.lastAssistant && countTimes(ctx.lastAssistant) <= 2 && timeSaid(time, ctx.lastAssistant)) return null;
  return `The customer has not chosen ${time}. Do not use it. Ask which time they want (or offer the open times) and use exactly the time they pick.`;
}

// The one day the customer means, when their words settle it: their latest message, else the single day the
// assistant just offered (they said yes), else the latest earlier message that names exactly one. null if unclear.
function resolveDate(ctx, now = new Date()) {
  const latest = datesNamed(ctx.userText, now);
  if (latest.length) return latest.length === 1 ? latest[0] : null;
  const named = new Set();
  for (const m of ctx.userMsgs || []) for (const d of datesNamed(m, now)) named.add(d);
  // an offer usually ends with the proposal ("Tuesday is full. How about Wednesday?"), so read it from the end
  let offered = null;
  for (const sent of String(ctx.lastAssistant || "").split(/(?<=[.!?])\s+/).reverse()) {
    let d = datesNamed(sent, now);
    if (d.length > 1) {                                   // "Saturday, December 5": the explicit date says which Saturday
      const explicit = datesNamed(sent.replace(/\b(?:sun|mon|tues?|wed|thu(?:rs?)?|fri|sat)[a-z]*\b/gi, " "), now);
      if (explicit.length === 1) d = explicit;
    }
    if (d.length) { offered = d.length === 1 ? { date: d[0], sent } : null; break; }
  }
  if (offered) {
    // The customer's own day wins over an offer that contradicts it, unless the offer is clearly an alternative.
    const alternative = /how about|instead|alternative|another day|fully booked|no (?:slots|availability|openings)|not available|unavailable|closed|next available|full\b/i.test(ctx.lastAssistant || "");
    if (named.size === 1 && !named.has(offered.date) && !alternative) return [...named][0];
    return offered.date;
  }
  for (const m of [...(ctx.userMsgs || [])].reverse()) { const d = datesNamed(m, now); if (d.length) return d.length === 1 ? d[0] : null; }
  return null;
}
const weekdayOf = (iso) => DAYS[new Date(iso + "T12:00:00").getDay()];

const nowOf = (deps) => (deps && deps.now ? deps.now() : new Date());

// A booking in the past is never valid.
const inPast = (date, time, deps) => {
  const now = deps.now ? deps.now() : new Date();
  return new Date(`${date}T${time}:00`).getTime() < now.getTime();
};

// The appointment a customer means. Models sometimes invent or garble the id; when it does not match but this
// customer has exactly one live appointment, that is the one (never anyone else's).
function findOwnAppt(list, id, phone) {
  const mine = list.map((a, i) => ({ a, i })).filter((x) => x.a.phone === phone && x.a.status !== "cancelled");
  const exact = mine.find((x) => x.a.id === id);
  if (exact) return exact.i;
  return mine.length === 1 ? mine[0].i : -1;
}

// A name like "[customer's name]" or "Unknown" is the model filling in a blank, not a person.
const PLACEHOLDER_NAME = /^\s*$|['\u2019]s\s+(?:husband|wife|son|daughter|friend|partner|mom|mum|dad|brother|sister|kid|child|boyfriend|girlfriend|spouse)\b|\b(?:my|your|his|her)\s+(?:husband|wife|son|daughter|friend|partner|mom|dad|brother|sister|kid|child)\s*$|[\[\]<>{}]|\b(?:customer|client|user)(?:['\u2019]s)?\s*(?:full\s*)?name\b|^\s*(?:unknown|n\/?a|none|null|undefined|name|full name|your name|first last|john doe|jane doe|test)\s*$/i;

// "move it to the next day", "a week later", "same time": a shift from the appointment they already have, which a model
// tends to get wrong. Returns { days, sameTime } for what the customer's message asks, or null.
function relativeShift(text) {
  const t = String(text || "").toLowerCase();
  let days = null;
  if (/\b(?:the )?(?:next|following) day\b|\bday after\b|\ba day later\b|\b1 day later\b|\bone day later\b|\bpush it (?:back )?a day\b/.test(t)) days = 1;
  else if (/\b(?:a|1|one) week later\b|\bsame (?:day|time) next week\b|\bnext week,? same\b|\bone week (?:later|after)\b/.test(t)) days = 7;
  else if (/\b(?:the )?(?:previous|day before)\b|\ba day earlier\b|\bday before\b/.test(t)) days = -1;
  const sameTime = /\bsame (?:time|hour)\b|\bat the same time\b/.test(t);
  return days == null && !sameTime ? null : { days, sameTime };
}
const addDaysISO = (iso, n) => { const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + n); return ymd(d); };

function bookAppointmentDef(deps) {
  return {
    name: "book_appointment",
    description: "CALL THIS to make the booking once the customer has confirmed name, service, date and time. Nothing is booked until you call it. Use the exact time the customer chose, never a different one.",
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
      if (PLACEHOLDER_NAME.test(String(args.name || ""))) return { error: "That is not the customer's name. Ask the customer for their name, then book with exactly the name they give." };
      let fixedDate = null;
      if (ctx.userMsgs) { const want = resolveDate(ctx, nowOf(deps)); if (want && want !== args.date) { fixedDate = want; args = { ...args, date: want }; } }
      // The customer says "yes" after a booking was already made: confirm the one they have, don't make a second.
      const norm = (x) => String(x || "").toLowerCase().replace(/\s+/g, " ").trim();
      const wantsAnother = /\b(another|again|second|one more|extra|also|as well)\b/i.test(ctx.userText || "");
      const already = wantsAnother ? null : deps.loadAppointments().find((a) => a.phone === ctx.phone && a.status !== "cancelled"
        && norm(a.customerName) === norm(args.name) && norm(a.service) === norm(args.service) && a.date >= ymd(deps.now ? deps.now() : new Date()));
      if (already && /\b(?:change|move|reschedul\w*|switch|instead|push|shift|different (?:day|time)|next day|day after|a day later|a week later|earlier|later)\b/i.test(ctx.userText || "")) {
        // They are asking to CHANGE the booking they have, not to make it again: send the model to the right tool, with the numbers.
        const shift = relativeShift(ctx.userText);
        const hint = [shift && shift.days != null ? `date "${addDaysISO(already.date, shift.days)}"` : "", shift && shift.sameTime ? `time "${already.time}"` : ""].filter(Boolean).join(" and ");
        return { error: `The customer already has this ${already.service} (${weekdayOf(already.date)} ${already.date} at ${already.time}) and is asking to CHANGE it, not to book another. Call reschedule_appointment with id "${already.id}"${hint ? " and " + hint : ""}, using the new day and time the customer asked for for anything not given. Do not call book_appointment.` };
      }
      if (already) return { booked: true, alreadyBooked: true, appointment: already, note: `This customer already has this ${already.service} booked for ${weekdayOf(already.date)} ${already.date} at ${already.time}. Tell the customer it is confirmed for that day and time. Do not say you tried to book again or that anything went wrong.` };
      // When auto-confirm is off, record the booking as "pending" so it is
      // distinguishable in the dashboard (it still occupies the slot).
      const check = sched.validateBooking(scheduleOf(deps), bookingsForChecks(deps), args, deps.getConfig().slotMinutes || 30);
      if (!check.ok) return { error: check.error };
      if (inPast(args.date, args.time, deps)) return { error: `${args.date} ${args.time} has already passed. Ask the customer for a day and time that is still ahead.` };
      if (ctx.userConvo != null && !fixedDate) {
        const bad = dateProblem(args.date, ctx.userConvo, ctx.convoText, nowOf(deps));
        if (bad) return { error: bad };
      }
      if (ctx.lastAssistant && !fixedDate && ctx.userText != null && !datesNamed(ctx.userText, nowOf(deps)).length) {
        const offered = datesNamed(ctx.lastAssistant, nowOf(deps));
        if (offered.length && !offered.includes(args.date)) return { error: `Your last message offered ${offered.map(dayLabel).join(" or ")} and the customer accepted that, not ${args.date}. Call book_appointment again now with date "${offered[0]}" and the same other details. Do not mention this correction to the customer.` };
      }
      { const bad = timeProblem(args.time, ctx); if (bad) return { error: bad }; }
      const status = deps.getConfig().autoConfirm ? "booked" : "pending";
      const appt = {
        id: deps.makeId(),
        customerName: args.name,
        phone: ctx.phone,
        service: (menuItem(deps.getConfig().services, args.service) || {}).name || args.service,
        date: args.date,
        time: args.time,
        location: args.location || "",
        price: menuPrice(deps.getConfig().services, args.service) || (/^\d+(\.\d+)?$/.test(String(args.price || "").trim()) ? "$" + String(args.price).trim() : args.price || ""),
        notes: "",
        bookedByBot: true,
        status,
        createdAt: new Date().toISOString(),
      };
      const list = deps.loadAppointments();
      list.push(appt);
      deps.saveAppointments(list);
      return { booked: true, appointment: appt, ...(fixedDate ? { note: `Booked for ${weekdayOf(fixedDate)} ${fixedDate}, the day the customer asked for. Say that day.` } : {}) };
    },
  };
}

// ── lookup_appointment ─────────────────────────────────────────────────────
function lookupAppointmentDef(deps) {
  return {
    name: "lookup_appointment",
    description: "Call first when the customer wants to change or cancel: returns their upcoming appointments and ids. The ids are internal: never ask the customer for one; describe appointments by service, date and time.",
    channels: ["customer"],
    parameters: { type: "object", properties: {}, required: [] },
    handler: async (_args, ctx) => {
      const mine = deps.loadAppointments()
        .filter((a) => a.phone === ctx.phone && a.status !== "cancelled")
        .sort((a, b) => `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`));
      const wd = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
      return { appointments: mine.map((a) => ({ ...a, weekday: wd[new Date(a.date + "T12:00:00").getDay()] })) };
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
    description: "Call to get the real open times for a date (pass the service so its length fits). Use before offering or confirming any time.",
    channels: ["customer"],
    parameters: {
      type: "object",
      properties: {
        date: { type: "string", description: "YYYY-MM-DD" },
        service: { type: "string", description: "Service the customer wants (so its duration is respected)" },
      },
      required: ["date"],
    },
    handler: withDateWarning(async (args) => {
      const cfg = deps.getConfig();
      const r = sched.availableSlots(scheduleOf(deps), args.date, bookingsForChecks(deps), {
        service: args.service, slotMinutes: cfg.slotMinutes || 30,
      });
      if (r.closed) return { date: args.date, weekday: weekdayOf(args.date), closed: true, reason: r.reason, slots: [] };
      return { date: args.date, weekday: weekdayOf(args.date), holiday: r.holiday, minutesNeeded: r.minutes, slots: r.slots };
    }, deps),
  };
}

// ── reschedule_appointment ─────────────────────────────────────────────────
function rescheduleAppointmentDef(deps) {
  return {
    name: "reschedule_appointment",
    description: "Call to move the customer's appointment (id from lookup_appointment, never asked of the customer; plus new date and time; check availability first). If the result says requested/pendingApproval it has not moved yet.",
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
      const idx = findOwnAppt(list, args.id, ctx.phone);
      if (idx === -1) return { error: "Appointment not found for this customer" };
      // "the next day, same time": work it out from the appointment they have (only when they named no explicit day)
      let shifted = false, keptTime = false;
      if (ctx.userText != null && !datesNamed(ctx.userText, nowOf(deps)).length) {
        const shift = relativeShift(ctx.userText);
        if (shift) {
          const cur = list[idx];
          if (shift.days != null) { args = { ...args, date: addDaysISO(cur.date, shift.days) }; shifted = true; }
          if (shift.sameTime) { args = { ...args, time: cur.time }; keptTime = true; }
        }
      }
      if (ctx.userText != null && !shifted) {
        // Earlier messages named the day being moved AWAY from, so only the latest words and the last offer count here.
        const bad = dateProblem(args.date, ctx.userText, ctx.lastAssistant || "", nowOf(deps), "reschedule_appointment");
        if (bad) return { error: bad };
      }
      if (!keptTime) { const bad = timeProblem(args.time, ctx); if (bad) return { error: bad }; }
      const check = sched.validateBooking(scheduleOf(deps), bookingsForChecks(deps), { date: args.date, time: args.time, service: list[idx].service, ignoreId: list[idx].id }, deps.getConfig().slotMinutes || 30);
      if (!check.ok) return { error: check.error };
      if (inPast(args.date, args.time, deps)) return { error: `${args.date} ${args.time} has already passed. Ask the customer for a day and time that is still ahead.` };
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
    description: "Call to cancel the customer's appointment (id from lookup_appointment, never asked of the customer; if they have several, ask which by service and time first). If the result says requested/pendingApproval it is not cancelled yet.",
    channels: ["customer"],
    parameters: {
      type: "object",
      properties: { id: { type: "string", description: "Appointment id from lookup_appointment" } },
      required: ["id"],
    },
    handler: async (args, ctx) => {
      const list = deps.loadAppointments();
      const idx = findOwnAppt(list, args.id, ctx.phone);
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
      "CALL THIS whenever the customer is upset or complains (kind \"complaint\"), or asks something the business information does not cover (kind \"unknown\", which also adds it to the owner's list of knowledge gaps). Do not guess an answer; hand over to a human team member.",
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
    description: "Save a note ONLY when the customer states a lasting preference or fact themselves (e.g. \"always mornings\", an allergy). Never infer or invent one from a booking.",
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

// A tappable list of times is the answer to "when can I come?", not to "how long does it take?" or "what do I have booked?".
const INFO_QUESTION = /\b(?:what (?:do|did) i have|do i have (?:an? )?(?:appointment|booking)|my (?:next |upcoming )?(?:appointment|booking)s?\b|when is my\b|how long (?:does|is|do|will)|how much|what(?:'s| is| are) (?:the |your )?(?:price|cost|hours|prices)|what time do (?:you|u) (?:open|close)|do you (?:take|accept|do)\b|policy)\b/i;
const BOOKING_INTENT = /\b(?:book|reserve|schedule|available|availability|free (?:time|slot)s?|open slots?|any(?:thing)? (?:open|free|available)|when can i|can i (?:come|get|have)|need (?:an? )?(?:appointment|haircut|trim)|want (?:an? )?(?:appointment|haircut|trim))\b/i;
const isInfoQuestion = (t) => INFO_QUESTION.test(String(t || "")) && !BOOKING_INTENT.test(String(t || ""));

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
    handler: withDateWarning(async (args, ctx = {}) => {
      if (isInfoQuestion(ctx.userText)) return { offered: false, error: "The customer asked a question, not for times to choose from. Answer the question in words (use lookup_appointment for their own bookings, or the service list for prices and how long things take). Do not offer a list of times." };
      const cfg = deps.getConfig();
      const r = sched.availableSlots(scheduleOf(deps), args.date, bookingsForChecks(deps), { service: args.service, slotMinutes: cfg.slotMinutes || 30 });
      if (r.closed) return { offered: false, date: args.date, weekday: weekdayOf(args.date), closed: true, reason: r.reason, note: "Closed that day — suggest another date." };
      if (!r.slots.length) return { offered: false, date: args.date, slots: [], note: "Fully booked that day — suggest another date." };
      if (!interactiveOn(deps)) return { offered: false, date: args.date, slots: r.slots.map((s) => s.time), note: "Buttons are off: list a few of these times in your message." };
      return { offered: true, date: args.date, weekday: weekdayOf(args.date), service: args.service || "", minutes: r.minutes, slots: r.slots, note: "A tappable list of these times will be attached to your reply." };
    }, deps),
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

module.exports = { createToolRegistry, validateArgs, menuItem, isInfoQuestion, relativeShift, timeSaid, countTimes, timeProblem, resolveDate, datesNamed, dateProblem, menuPrice };
