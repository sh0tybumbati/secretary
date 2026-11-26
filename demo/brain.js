// ── Scripted demo assistant ───────────────────────────────────────────────────
// A deterministic stand-in for the AI model, used by the public demo so it costs
// nothing and can't say anything odd. It plugs into the same `complete(messages,
// schemas)` seam the real model uses and calls the REAL tools, so availability,
// bookings, escalations, knowledge gaps and bentos all behave exactly as in the app.
// It is intentionally narrow: it understands the demo salon's world, not language.

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const p2 = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const dayName = (date) => new Date(date + "T00:00:00").toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
const time12 = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return `${h % 12 || 12}:${p2(m)} ${h >= 12 ? "PM" : "AM"}`; };
const firstName = (n) => String(n || "").trim().split(/\s+/)[0] || "there";
let callSeq = 0;
const call = (name, args) => ({ id: `demo-${++callSeq}`, name, args });

// ── Parsing helpers ───────────────────────────────────────────────────────────
function parseDate(text, now = new Date()) {
  const t = String(text || "").toLowerCase();
  const today = startOfDay(now);
  let m = /\b(\d{4}-\d{2}-\d{2})\b/.exec(t);
  if (m) return m[1];
  if (/\btoday\b/.test(t)) return ymd(today);
  if (/\btomorrow\b/.test(t)) return ymd(addDays(today, 1));
  const mon = MONTHS.join("|");
  m = new RegExp(`\\b(${mon})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`).exec(t) || null;
  let month, day;
  if (m) { month = MONTHS.indexOf(m[1]); day = +m[2]; }
  else {
    m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${mon})[a-z]*\\b`).exec(t);
    if (m) { month = MONTHS.indexOf(m[2]); day = +m[1]; }
  }
  if (month !== undefined && day >= 1 && day <= 31) {
    let d = new Date(today.getFullYear(), month, day);
    if (d < addDays(today, -1)) d = new Date(today.getFullYear() + 1, month, day);
    return ymd(d);
  }
  m = new RegExp(`\\b(${WEEKDAYS.join("|")})[a-z]*\\b`).exec(t);
  if (m) {
    const target = WEEKDAYS.indexOf(m[1]);
    let d = addDays(today, 1);
    while (d.getDay() !== target) d = addDays(d, 1);
    return ymd(d);
  }
  return null;
}

// "Dec 24-26", "december 24 to 26", "from dec 24 to dec 26" → { from, to }
function parseDateRange(text, now = new Date()) {
  const t = String(text || "").toLowerCase();
  const mon = MONTHS.join("|");
  let m = new RegExp(`\\b(${mon})[a-z]*\\.?\\s+(\\d{1,2})\\s*(?:-|–|to|through|until)\\s*(?:(${mon})[a-z]*\\.?\\s+)?(\\d{1,2})\\b`).exec(t);
  if (m) {
    const a = parseDate(`${m[1]} ${m[2]}`, now), b = parseDate(`${m[3] || m[1]} ${m[4]}`, now);
    if (a && b && b >= a) return { from: a, to: b };
  }
  const one = parseDate(t, now);
  return one ? { from: one, to: one } : null;
}

function parseTime(text) {
  const t = String(text || "").toLowerCase();
  let m = /\((\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})\)/.exec(t);          // from a slot tap
  if (m) return m[2];
  m = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/.exec(t);
  if (m) { let h = +m[1]; if (m[3] === "pm" && h !== 12) h += 12; if (m[3] === "am" && h === 12) h = 0; return `${p2(h)}:${m[2] || "00"}`; }
  m = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(t);
  return m ? `${p2(+m[1])}:${m[2]}` : null;
}

const SERVICE_WORDS = [["Haircut", /hair ?cut|trim\b|\bcut\b/], ["Color", /colou?r|dye|highlight/], ["Beard trim", /beard/], ["Kids cut", /kid|child/], ["Blowout", /blow ?out|blow ?dry/]];
function parseService(text, services) {
  const t = String(text || "").toLowerCase();
  for (const s of services) if (t.includes(s.toLowerCase())) return s;
  for (const [name, re] of SERVICE_WORDS) if (re.test(t) && services.includes(name)) return name;
  return null;
}

function parseName(text, prevAssistant) {
  const t = String(text || "").trim();
  let m = /\b(?:my name is|i am|i'm|im|this is|name's|call me)\s+([A-Za-z][A-Za-z'’-]+(?:\s+[A-Za-z][A-Za-z'’-]+)?)/i.exec(t);
  if (m) return m[1].replace(/\b\w/g, (c) => c.toUpperCase());
  if (/what name|your name|name should i/i.test(prevAssistant || "") && /^[A-Za-z][A-Za-z'’ -]{0,30}$/.test(t) && t.split(/\s+/).length <= 3) {
    return t.replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return null;
}

// ── Prompt scraping (the system prompt already carries the business's facts) ───
const between = (sys, start, end) => {
  const i = sys.indexOf(start);
  if (i < 0) return "";
  const rest = sys.slice(i + start.length);
  const j = end ? rest.search(end) : -1;
  return (j < 0 ? rest : rest.slice(0, j)).trim();
};
const servicesFrom = (sys) =>
  between(sys, "SERVICES OFFERED:\n", /\n\nBUSINESS HOURS/).split("\n").map((l) => /^-\s*([^($]+?)\s*(?:\(|$)/.exec(l.trim())?.[1]).filter(Boolean);
const kbParagraphs = (sys) =>
  between(sys, "KNOWLEDGE BASE:\n", /\n\n(?:STRICT MODE|Upcoming appointments|Saved notes)/).split(/\n{2,}/).map((p) => p.replace(/\*\*/g, "").trim()).filter(Boolean);

const STOP = new Set("the and for you your are can does do is any have has how what when where who which with about from this that there will would could please just get want like need".split(" "));
const toks = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w))
  .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w)); // fold simple plurals: cancellations → cancellation
function kbAnswer(question, paragraphs) {
  const q = new Set(toks(question));
  let best = null, bestScore = 0;
  for (const p of paragraphs) {
    const shared = toks(p).filter((w) => q.has(w));
    const score = new Set(shared).size + (shared.some((w) => w.length >= 6) ? 1 : 0);
    if (score > bestScore) { best = p; bestScore = score; }
  }
  return bestScore >= 2 ? best : null;
}

// ── Customer ──────────────────────────────────────────────────────────────────
const RE = {
  complaint: /refund|angry|terrible|awful|unhappy|complain|double.?charged|charged (me )?twice|rude|disappointed/i,
  cancel: /\bcancel(?!lation)/i,                       // "cancel my booking", not "cancellation policy"
  resched: /resched|move (my|the|it)|change (my|the) (appointment|booking|time)|different (time|day)/i,
  hours: /\b(hours?|open|opening|close|closing|closed)\b/i,
  price: /\b(price|prices|cost|how much|menu|services?|rates?)\b/i,
  book: /\b(book|booking|appointment|reserve|reservation|slot|slots|available|availability|come in|visit|schedule)\b|i'd like the .* slot/i,
  greet: /^(hi|hello|hey|good (morning|afternoon|evening)|kumusta|konnichiwa)\b/i,
  thanks: /^(thanks|thank you|ty|ok|okay|great|cool|perfect|bye|goodbye)\b/i,
  question: /\?\s*$|^(do|does|can|could|is|are|what|when|where|how|which|who|will)\b/i,
};

function classify(text) {
  const t = String(text || "").trim();
  if (RE.complaint.test(t)) return "complaint";
  if (RE.cancel.test(t)) return "cancel";
  if (RE.resched.test(t)) return "resched";
  if (/^book a visit$/i.test(t) || /i'd like the .* slot/i.test(t)) return "book";
  if (/^prices?$/i.test(t) || (RE.price.test(t) && !RE.book.test(t))) return "price";
  if (/^opening hours$/i.test(t) || (RE.hours.test(t) && RE.question.test(t) && !RE.book.test(t))) return "hours";
  if (RE.book.test(t)) return "book";
  if (RE.greet.test(t)) return "greet";
  if (RE.thanks.test(t)) return "thanks";
  if (RE.question.test(t)) return "question";
  return "other";
}

function customerTurn(messages, now = new Date()) {
  const sys = messages[0]?.content || "";
  const lastUserIdx = messages.map((m) => m.role).lastIndexOf("user");
  const userMsgs = messages.filter((m) => m.role === "user").map((m) => m.content);
  const lastUser = messages[lastUserIdx]?.content || "";
  const tail = messages.slice(lastUserIdx + 1);
  const services = servicesFrom(sys);
  const lastTool = tail[tail.length - 1]?.role === "tool" ? tail[tail.length - 1] : null;

  const prevAssistant = [...messages.slice(0, lastUserIdx)].reverse().find((m) => m.role === "assistant" && m.content)?.content || "";
  let intent = classify(lastUser);
  const askedName = /what name|your name|name should i/i.test(prevAssistant);
  if (intent === "other" || (intent === "question" && askedName)) {
    // A bare reply ("tomorrow", "Haircut", "Aiko") continues whatever we were doing.
    for (const u of [...userMsgs.slice(0, -1)].reverse().slice(0, 6)) {
      const c = classify(u);
      if (["book", "resched", "cancel"].includes(c)) { intent = c; break; }
    }
  }

  // A tapped time slot in the middle of a reschedule is part of the reschedule, not a fresh booking.
  const recentFlow = userMsgs.slice(0, -1).slice(-6);
  if (intent === "book" && /i'd like the .* slot/i.test(lastUser) && recentFlow.some((u) => classify(u) === "resched") && !recentFlow.some((u) => classify(u) === "cancel")) intent = "resched";

  // Slots gathered from this conversation (latest mention wins). A reschedule starts from its own first message, so the
  // date and time of the booking being moved aren't mistaken for the new ones.
  let scopeFrom = 0;
  if (intent === "resched") { const i = userMsgs.map(classify).lastIndexOf("resched"); if (i > 0) scopeFrom = i; }
  const slots = { service: null, date: null, time: null, name: null };
  let prevA = "";
  let userIdx = -1;
  for (const m of messages) {
    if (m.role === "assistant" && m.content) prevA = m.content;
    if (m.role !== "user") continue;
    userIdx++;
    if (userIdx < scopeFrom) continue;
    slots.service = parseService(m.content, services) || slots.service;
    const d = parseDate(m.content, now); if (d) slots.date = d;
    const t = parseTime(m.content); if (t) slots.time = t;
    slots.name = parseName(m.content, prevA) || slots.name;
  }
  if (/\bnext week\b/i.test(lastUser) && !parseDate(lastUser, now)) slots.date = null;

  // ── Step 2: a tool just ran → say something about it (or chain the next tool) ──
  if (lastTool) {
    let r = {};
    try { r = JSON.parse(lastTool.content); } catch (_) {}
    switch (lastTool.name) {
      case "offer_time_slots":
        if (r.offered) return { text: `Here are the open times for ${dayName(r.date)}. Tap one to pick it:`, toolCalls: [] };
        if (r.closed) return { text: `Sorry — we're closed that day (${r.reason}). Want to try another date?`, toolCalls: [] };
        return { text: "That day is fully booked. Would another day work?", toolCalls: [] };
      case "offer_choices": {
        const opts = r.options || [];
        if (opts.includes("Book a visit")) return { text: "Hi! I'm Hisho, the studio's AI secretary 🌸 What can I help you with?", toolCalls: [] };
        if (opts.every((o) => services.includes(o))) return { text: "Which service would you like?", toolCalls: [] };
        return { text: "Which one works for you?", toolCalls: [] };
      }
      case "book_appointment":
        if (r.booked) {
          const a = r.appointment;
          return { text: `You're all set, ${firstName(a.customerName)}! ${a.service} on ${dayName(a.date)} at ${time12(a.time)}${a.status === "pending" ? " (the team will confirm shortly)" : ""}. We'll send a reminder the day before. 🌸`, toolCalls: [] };
        }
        return { text: `Sorry — ${r.error || "I couldn't book that"}. Want to pick another time?`, toolCalls: [] };
      case "lookup_appointment": {
        const upcoming = (r.appointments || []).filter((a) => a.date >= ymd(startOfDay(now)));
        if (!upcoming.length) return { text: "I can't find an upcoming appointment under this number. Would you like to book one?", toolCalls: [] };
        const a = upcoming[0];
        if (intent === "cancel") return { text: "", toolCalls: [call("cancel_appointment", { id: a.id })] };
        if (intent === "resched") {
          if (slots.date && slots.time) return { text: "", toolCalls: [call("reschedule_appointment", { id: a.id, date: slots.date, time: slots.time })] };
          if (slots.date) return { text: "", toolCalls: [call("offer_time_slots", { date: slots.date, service: a.service })] };
          return { text: `I found your ${a.service} on ${dayName(a.date)} at ${time12(a.time)}. What new day works for you?`, toolCalls: [] };
        }
        return { text: `You have a ${a.service} on ${dayName(a.date)} at ${time12(a.time)}.`, toolCalls: [] };
      }
      case "cancel_appointment":
        if (r.requested) return { text: `I've sent your cancellation request to the team 🙏 It's not cancelled yet — you'll get a message here as soon as it's confirmed.`, toolCalls: [] };
        return { text: r.cancelled ? `Done — your ${r.appointment.service} on ${dayName(r.appointment.date)} is cancelled. Message me any time to rebook.` : `Sorry — ${r.error || "I couldn't cancel that"}.`, toolCalls: [] };
      case "reschedule_appointment":
        if (r.requested) return { text: `I've asked the team to move your ${r.appointment.service} to ${dayName(r.proposed.date)} at ${time12(r.proposed.time)} 🙏 It's not changed yet — you'll get a message here once it's confirmed.`, toolCalls: [] };
        return { text: r.rescheduled ? `All moved — you're now booked for ${dayName(r.appointment.date)} at ${time12(r.appointment.time)}. 🌸` : `Sorry — ${r.error || "I couldn't move that"}. Want to pick another time?`, toolCalls: [] };
      case "escalate_to_human":
        return { text: intent === "complaint"
          ? "I'm sorry about that — I've flagged it for the team and someone will reach out personally."
          : "Great question — I don't want to guess, so I've passed it to the team and they'll get back to you.", toolCalls: [] };
      default:
        return { text: "Done!", toolCalls: [] };
    }
  }

  // ── Step 1: decide what to do with the customer's message ──
  switch (intent) {
    case "complaint":
      return { text: "", toolCalls: [call("escalate_to_human", { reason: `Customer unhappy: "${lastUser.slice(0, 80)}"`, kind: "complaint" })] };
    case "cancel":
      return { text: "", toolCalls: [call("lookup_appointment", {})] };
    case "greet":
      return { text: "", toolCalls: [call("offer_choices", { options: "Book a visit|Prices|Opening hours" })] };
    case "thanks":
      return { text: "You're welcome! 🌸 Anything else I can help with?", toolCalls: [] };
    case "price":
      return { text: `Here's our menu:\n${between(sys, "SERVICES OFFERED:\n", /\n\nBUSINESS HOURS/)}\n\nWant to book one?`, toolCalls: [] };
    case "hours":
      return { text: `Our hours:\n${between(sys, "BUSINESS HOURS:\n", /\n\nBOOKING & CALENDAR/).split("\n").filter((l) => !/^Right now/.test(l)).join("\n")}`, toolCalls: [] };
    case "resched": {
      if (slots.date && slots.time) return { text: "", toolCalls: [call("lookup_appointment", {})] };
      if (slots.date) return { text: "", toolCalls: [call("lookup_appointment", {})] };
      return { text: "Of course! Which new day works for you? (e.g. tomorrow, Friday, or Dec 8)", toolCalls: [] };
    }
    case "book": {
      // Mid-reschedule? A tapped time after a reschedule request moves the appointment.
      const inResched = userMsgs.slice(0, -1).slice(-6).some((u) => classify(u) === "resched");
      if (inResched && slots.date && slots.time) return { text: "", toolCalls: [call("lookup_appointment", {})] };
      if (!slots.service) return { text: "", toolCalls: [call("offer_choices", { options: services.slice(0, 10).join("|") })] };
      if (!slots.date) return { text: `${slots.service}, lovely. What day works for you? (e.g. tomorrow, Friday, or Dec 8)`, toolCalls: [] };
      if (!slots.time) return { text: "", toolCalls: [call("offer_time_slots", { date: slots.date, service: slots.service })] };
      if (!slots.name) return { text: "Perfect — what name should I put the booking under?", toolCalls: [] };
      return { text: "", toolCalls: [call("book_appointment", { name: slots.name, service: slots.service, date: slots.date, time: slots.time })] };
    }
    case "question": {
      const answer = kbAnswer(lastUser, kbParagraphs(sys));
      if (answer) return { text: answer.length > 320 ? answer.slice(0, 317) + "…" : answer, toolCalls: [] };
      return { text: "", toolCalls: [call("escalate_to_human", { reason: "Not covered in the knowledge base", kind: "unknown" })] };
    }
    default: {
      // Continue a booking/reschedule with whatever the customer just supplied.
      if (slots.service || slots.date || slots.time) {
        if (!slots.service && !askedName) return { text: "", toolCalls: [call("offer_choices", { options: services.slice(0, 10).join("|") })] };
      }
      if (askedName && slots.name && slots.service && slots.date && slots.time) {
        return { text: "", toolCalls: [call("book_appointment", { name: slots.name, service: slots.service, date: slots.date, time: slots.time })] };
      }
      return { text: "I can book or move appointments, share prices and hours, or pass a question to the team. What would you like to do?", toolCalls: [] };
    }
  }
}

// ── Owner (Boss Chat and the Bentos "ask the AI" box) ─────────────────────────
const BENTO_RULES = [
  [/no.?show/i, { title: "No-show rate (90d)", emoji: "🙈", measure: "rate", filter_status: "no-show", rangeDays: 90 }],
  [/cancel/i, { title: "Cancellation rate (90d)", emoji: "❌", measure: "rate", filter_status: "cancelled", rangeDays: 90 }],
  [/revenue|money|earn|sales|income/i, { title: "Revenue (30d)", emoji: "💰", measure: "sum", rangeDays: 30, compare: "true" }],
  [/rating|review|satisf|feedback/i, { title: "Avg rating (90d)", emoji: "⭐", source: "feedback", measure: "avg", rangeDays: 90 }],
  [/message|chat|inbox/i, { title: "Messages per day (14d)", emoji: "💬", source: "messages", filter_status: "user", rangeDays: 14, groupBy: "day", display: "line", size: "m" }],
  [/hour|busiest time|time of day/i, { title: "Busiest hours (90d)", emoji: "⏰", rangeDays: 90, groupBy: "hour", display: "bar", size: "m" }],
  [/service|popular|top|best.?sell|haircut|color/i, { title: "Top services (90d)", emoji: "🏆", rangeDays: 90, groupBy: "service", display: "list", size: "m" }],
  [/walk.?in/i, { title: "Walk-ins (30d)", emoji: "🚶", source: "manual", measure: "sum", rangeDays: 30 }],
  [/new (customer|client)|bookings|booked/i, { title: "Bookings (30d)", emoji: "📈", when: "created", rangeDays: 30, compare: "true" }],
  [/weekday|day of the week|busiest day|which day/i, { title: "Busiest weekdays (90d)", emoji: "📊", rangeDays: 90, groupBy: "weekday", display: "bar", size: "m" }],
];

function ownerTurn(messages, now = new Date()) {
  const lastUserIdx = messages.map((m) => m.role).lastIndexOf("user");
  const u = messages[lastUserIdx]?.content || "";
  const tail = messages.slice(lastUserIdx + 1);
  const lastTool = tail[tail.length - 1]?.role === "tool" ? tail[tail.length - 1] : null;

  if (lastTool) {
    let r = {};
    try { r = JSON.parse(lastTool.content); } catch (_) {}
    if (r.error) return { text: `I couldn't do that: ${r.error}`, toolCalls: [] };
    switch (lastTool.name) {
      case "add_bento": return { text: `Done — I added “${r.title}” to your Bentos. 📊`, toolCalls: [] };
      case "list_kb_gaps": {
        if (!(r.gaps || []).length) return { text: "Nothing — every question customers asked is covered. 🎉", toolCalls: [] };
        const lines = r.gaps.slice(0, 5).map((g) => `• “${g.question}” — asked ${g.timesAsked}× by ${g.customers} customer${g.customers > 1 ? "s" : ""}${g.ownerAlreadyAnswered ? " (you've already answered this one)" : ""}`);
        return { text: `Here's what customers asked that I couldn't answer, most-asked first:\n${lines.join("\n")}\n\nOpen Knowledge Base to turn them into answers in one click.`, toolCalls: [] };
      }
      case "add_holiday":
        return { text: `Done — marked as closed.${(r.conflicts || []).length ? ` ⚠️ ${r.conflicts.length} existing booking${r.conflicts.length > 1 ? "s fall" : " falls"} inside it (${r.conflicts.map((c) => `${c.customer || "someone"} on ${c.date}`).join(", ")}) — you may want to reschedule or cancel them.` : ""}`, toolCalls: [] };
      case "get_schedule": return { text: `Here's your current schedule:\n${r.summary}`, toolCalls: [] };
      case "set_daily_digest": return { text: `Daily digest ${r.DIGEST_ENABLED === "false" ? "turned off" : "is on"}${r.DIGEST_TIME ? ` and will arrive at ${r.DIGEST_TIME}` : ""}. (Delivery is disabled in this demo.)`, toolCalls: [] };
      default: return { text: "Done!", toolCalls: [] };
    }
  }

  if (/gap|couldn.?t (you )?answer|could not answer|unanswered|asking that|what are customers asking/i.test(u)) return { text: "", toolCalls: [call("list_kb_gaps", {})] };
  if (/digest/i.test(u)) {
    const t = parseTime(u);
    return { text: "", toolCalls: [call("set_daily_digest", { enabled: /off|stop|disable/i.test(u) ? "false" : "true", ...(t ? { time: t } : {}) })] };
  }
  if (/closed?|closure|holiday|day off|vacation|away|retreat/i.test(u) && parseDate(u, now)) {
    const range = parseDateRange(u, now);
    return { text: "", toolCalls: [call("add_holiday", { from: range.from, to: range.to, name: /holiday/i.test(u) ? "Holiday" : "Closed" })] };
  }
  if (/\bschedule\b/i.test(u)) return { text: "", toolCalls: [call("get_schedule", {})] };
  if (/track|bento|widget|metric|chart|how many|show me|graph|measure|watch|monitor|busiest/i.test(u)) {
    const rule = BENTO_RULES.find(([re]) => re.test(u));
    const args = rule ? rule[1] : { title: "Bookings by weekday (60d)", emoji: "📊", rangeDays: 60, groupBy: "weekday", display: "bar", size: "m" };
    return { text: "", toolCalls: [call("add_bento", args)] };
  }
  if (/\b(opening|business|my|our|what) hours\b/i.test(u)) return { text: "", toolCalls: [call("get_schedule", {})] };
  return {
    text: "I'm the scripted assistant for this demo. Try: “track cancellations”, “what couldn't you answer?”, “we're closed Dec 24 to 26” or “show my schedule”. In your own Hisho, the AI model you choose understands anything you say.",
    toolCalls: [],
  };
}

// The `complete(messages, schemas)` function the agent loop expects.
function makeComplete(channel, nowFn = () => new Date()) {
  return async (messages) => (channel === "owner" ? ownerTurn(messages, nowFn()) : customerTurn(messages, nowFn()));
}

module.exports = { makeComplete, customerTurn, ownerTurn, parseDate, parseDateRange, parseTime, parseService, parseName, classify };
