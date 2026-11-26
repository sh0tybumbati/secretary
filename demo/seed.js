// ── Demo sandbox seed ─────────────────────────────────────────────────────────
// Builds a fictional business ("Sakura Hair Studio") with ~2 months of believable
// history so every page of the dashboard has something real to show. Dates are all
// relative to `now`, and a seeded PRNG keeps the data stable between resets.
// Everything here is invented: names, numbers and phone numbers are not real.

const schedule = require("../schedule");

const SERVICES = [
  { name: "Haircut", price: 35, minutes: 45 },
  { name: "Color", price: 95, minutes: 90 },
  { name: "Beard trim", price: 20, minutes: 20 },
  { name: "Kids cut", price: 25, minutes: 30 },
  { name: "Blowout", price: 40, minutes: 45 },
];

const BUSINESS = {
  BUSINESS_NAME: "Sakura Hair Studio",
  SERVICES: SERVICES.map((s) => `- ${s.name} ($${s.price}, ${s.minutes} min)`).join("\n"),
  BUSINESS_HOURS: "Mon–Fri 9AM–6PM; Sat 10AM–4PM",
};

const KNOWLEDGE_BASE = `**Studio:** Sakura Hair Studio, 123 Sakura Lane. Walk-ins welcome when we have a gap, but booking is the safest way to get a slot.

**Cancellations:** please cancel or reschedule at least 24 hours ahead. Repeated no-shows may need a deposit.

**Payment:** cash, all major cards, and bank transfer. A $10 deposit is requested for Color appointments.

**First visit:** arrive 5 minutes early. For Color we do a quick patch test if it's your first time with us.

**Products:** we use sulphate-free shampoos and sell our own range at the front desk.`;

// Small deterministic PRNG so the demo looks the same every time it resets.
function prng(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

const NAMES = ["Aiko Tanaka", "Miguel Reyes", "Chie Mori", "Joaquin Santos", "Hana Kobayashi", "Paolo Dizon", "Yuki Nakamura",
  "Bea Lim", "Kenji Okada", "Mika Fujita", "Rafa Cruz", "Sofia Garcia", "Ren Takeda", "Lena Park", "Theo Marquez", "Nina Ito"];
const phoneFor = (i) => `5550100${String(10 + i).padStart(2, "0")}`;

const p2 = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const atTime = (date, hhmm, plusMin = 0) => { const [h, m] = hhmm.split(":").map(Number); const d = new Date(date + "T00:00:00"); d.setHours(h, m + plusMin); return d; };

function buildSchedule(today) {
  return {
    weekly: {
      mon: [["09:00", "18:00"]], tue: [["09:00", "18:00"]], wed: [["09:00", "18:00"]],
      thu: [["09:00", "18:00"]], fri: [["09:00", "18:00"]], sat: [["10:00", "16:00"]], sun: [],
    },
    holidays: [{ from: ymd(addDays(today, 18)), to: ymd(addDays(today, 19)), name: "Staff retreat" }],
    services: SERVICES.map((s) => ({ name: s.name, minutes: s.minutes })),
    bufferMinutes: 10,
    afterHours: { mode: "ai", message: "Thanks for your message! We're closed right now and reopen {next_open}. Leave your question and we'll get back to you." },
  };
}

// Returns { kv, mem } for a fresh sandbox.
function buildSandbox(now = new Date()) {
  const rnd = prng(20261126);
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const sch = buildSchedule(today);
  let nextId = 1;
  const id = (p) => `${p}${(nextId++).toString(36)}${Math.floor(rnd() * 1296).toString(36)}`;

  // ── Appointments: 60 days back, 14 ahead ──
  const appointments = [];
  const payments = [];
  const feedback = [];
  for (let off = -60; off <= 14; off++) {
    const day = addDays(today, off), date = ymd(day);
    const info = schedule.dayInfo(sch, date);
    if (info.closed) continue;
    const [open, close] = info.intervals[0];
    const count = off < 0 ? 2 + Math.floor(rnd() * 4) : off === 0 ? 4 : 1 + Math.floor(rnd() * 4);
    const used = [];
    for (let k = 0; k < count; k++) {
      const svc = pick(SERVICES);
      // distinct, non-overlapping start times on a 30-minute grid
      let start, tries = 0;
      do {
        start = open + 30 * Math.floor(rnd() * Math.floor((close - open - svc.minutes) / 30));
        tries++;
      } while (tries < 20 && used.some(([a, b]) => start < b + 10 && a < start + svc.minutes + 10));
      if (tries >= 20) continue;
      used.push([start, start + svc.minutes]);
      const time = `${p2(Math.floor(start / 60))}:${p2(start % 60)}`;
      const ci = Math.floor(rnd() * NAMES.length);
      const created = addDays(day, -(1 + Math.floor(rnd() * 12)));
      const appt = {
        id: id("a"), customerName: NAMES[ci], phone: phoneFor(ci), service: svc.name, date, time,
        location: "", price: `$${svc.price}`, notes: "", bookedByBot: rnd() < 0.72, status: "booked",
        createdAt: new Date(created.getTime() + 9 * 3600000).toISOString(),
      };
      if (off < 0) {
        const r = rnd();
        if (r < 0.08) appt.status = "no-show";
        else if (r < 0.2) { appt.status = "cancelled"; appt.cancelledAt = addDays(day, -1).toISOString(); }
        else {
          if (rnd() < 0.6) payments.push({ id: id("p"), phone: appt.phone, amount: svc.price, type: "received", description: svc.name, appointmentId: appt.id, date, createdAt: day.toISOString() });
          if (rnd() < 0.4) feedback.push({ id: id("f"), phone: appt.phone, appointmentId: appt.id, rating: rnd() < 0.7 ? 5 : rnd() < 0.7 ? 4 : 3, comment: "", createdAt: atTime(date, time, svc.minutes + 120).toISOString() });
          appt.feedbackSent = true;
        }
      } else if (off === 1 || off === 0) {
        appt.reminded24h = true;
        if (rnd() < 0.6) appt.confirmedByCustomer = true;
      }
      appointments.push(appt);
    }
  }
  // A couple of bookings awaiting the owner's confirmation, so "pending" has a story.
  for (const a of appointments.filter((x) => x.date > ymd(today) && x.status === "booked").slice(2, 4)) a.status = "pending";
  if (payments.length > 3) payments.push({ id: id("p"), phone: payments[1].phone, amount: 20, type: "refunded", description: "Goodwill refund", appointmentId: null, date: payments[1].date, createdAt: today.toISOString() });

  // ── Chat history: messages across the last 14 days (feeds bentos / activity) ──
  const chatLog = {};
  const userLines = ["Hi, do you have anything free this week?", "How much is a haircut?", "Can I move my appointment to Friday?", "What time do you close on Saturday?", "Do you do kids cuts?", "Thanks!", "I'd like to book a color please", "Is there parking nearby?"];
  const botLines = ["Hi! I can help with that — which service would you like?", "A haircut is $35 and takes about 45 minutes.", "Of course — let me check what's open.", "On Saturdays we're open 10am–4pm.", "Yes! Kids cuts are $25 (30 min).", "You're welcome! 🌸", "Great choice — which day works for you?", "Free parking behind the studio."];
  for (let off = -14; off <= 0; off++) {
    const date = ymd(addDays(today, off));
    const n = 4 + Math.floor(rnd() * 8);
    for (let k = 0; k < n; k++) {
      const ci = Math.floor(rnd() * NAMES.length), ph = phoneFor(ci);
      const hour = 8 + Math.floor(rnd() * 12), min = Math.floor(rnd() * 60);
      const t = atTime(date, `${p2(hour)}:${p2(min)}`);
      if (t > now) continue;
      const li = Math.floor(rnd() * userLines.length);
      (chatLog[ph] ||= []).push({ role: "user", content: userLines[li], ts: t.toISOString() });
      chatLog[ph].push({ role: "assistant", content: botLines[li], ts: new Date(t.getTime() + 4000).toISOString() });
    }
  }
  for (const ph of Object.keys(chatLog)) chatLog[ph].sort((a, b) => a.ts.localeCompare(b.ts));

  // ── Escalations (Needs you) + knowledge gaps, with realistic threads ──
  const hoursAgo = (h) => new Date(now.getTime() - h * 3600000).toISOString();
  const thread = (ph, items) => { for (const [role, content, h, by] of items) (chatLog[ph] ||= []).push({ role, content, ts: hoursAgo(h), ...(by ? { by } : {}) }); chatLog[ph].sort((a, b) => a.ts.localeCompare(b.ts)); };

  const bridalPh = phoneFor(3), billingPh = phoneFor(7), giftPh = phoneFor(9), parkPh = phoneFor(11), parkPh2 = phoneFor(12), bridalPh2 = phoneFor(13), bridalPh3 = phoneFor(14);
  thread(billingPh, [["user", "I think I was charged twice for my color last week??", 5.2], ["assistant", "I'm sorry about that — I've flagged it for the team and someone will reach out personally.", 5.2]]);
  thread(bridalPh, [["user", "Do you do bridal hair and makeup packages?", 2.4], ["assistant", "Great question — I don't want to guess, so I've passed it to the team and they'll get back to you.", 2.4]]);
  thread(bridalPh2, [["user", "bridal hair packages for a wedding in March?", 30], ["assistant", "Great question — I don't want to guess, so I've passed it to the team.", 30]]);
  thread(bridalPh3, [["user", "do you offer bridal packages", 52], ["assistant", "Great question — I've passed it to the team.", 52]]);
  thread(parkPh, [["user", "Is there parking near the studio?", 20], ["assistant", "I don't want to guess — I've passed that to the team.", 20], ["assistant", "Yes! Free parking behind the studio — enter from Elm St 🙂", 18.5, "owner"]]);
  thread(parkPh2, [["user", "where can I park when I come in", 40], ["assistant", "I've passed that to the team.", 40]]);
  thread(giftPh, [["user", "Do you sell gift cards?", 9], ["assistant", "Good question — I've passed it to the team.", 9]]);

  const iso = (h) => hoursAgo(h);
  const escalations = [
    { id: id("e"), phone: billingPh, reason: "Customer says they were charged twice for a Color appointment", lastMessage: "I think I was charged twice for my color last week??", count: 1, status: "open", createdAt: iso(5.2), lastAt: iso(5.2) },
    { id: id("e"), phone: bridalPh, reason: "Asked about bridal hair & makeup packages — not in the knowledge base", lastMessage: "Do you do bridal hair and makeup packages?", count: 2, status: "open", createdAt: iso(2.4), lastAt: iso(1.1) },
    { id: id("e"), phone: phoneFor(5), reason: "Wanted to change a booking made through another channel", lastMessage: "Can someone call me about my booking?", count: 1, status: "handled", createdAt: iso(70), lastAt: iso(70), handledAt: iso(66), handledBy: "owner-reply" },
  ];
  const gaps = [
    { id: id("g"), question: "Do you do bridal hair and makeup packages?", reason: "Not in the knowledge base", phone: bridalPh, askers: [bridalPh, bridalPh2, bridalPh3], count: 3, firstAt: iso(52), lastAt: iso(2.4), timestamp: iso(52) },
    { id: id("g"), question: "Is there parking near the studio?", reason: "Not in the knowledge base", phone: parkPh, askers: [parkPh, parkPh2], count: 2, firstAt: iso(40), lastAt: iso(20), timestamp: iso(40) },
    { id: id("g"), question: "Do you sell gift cards?", reason: "Not in the knowledge base", phone: giftPh, askers: [giftPh], count: 1, firstAt: iso(9), lastAt: iso(9), timestamp: iso(9) },
  ];

  // ── Activity feed (most recent first) ──
  const activityLog = [
    { type: "message", phone: bridalPh, incomingText: "Do you do bridal hair and makeup packages?", reply: "Great question — I don't want to guess, so I've passed it to the team and they'll get back to you.", escalated: true, timestamp: iso(2.4) },
    { type: "reminder", phone: phoneFor(1), window: "24h", timestamp: iso(2.9) },
    { type: "message", phone: phoneFor(2), incomingText: "I'd like to book a color please", reply: "Great choice — which day works for you?", escalated: false, timestamp: iso(3.6) },
    { type: "reminder-confirmed", phone: phoneFor(1), timestamp: iso(2.7) },
    { type: "message", phone: billingPh, incomingText: "I think I was charged twice for my color last week??", reply: "I'm sorry about that — I've flagged it for the team and someone will reach out personally.", escalated: true, timestamp: iso(5.2) },
    { type: "message", phone: phoneFor(4), incomingText: "How much is a haircut?", reply: "A haircut is $35 and takes about 45 minutes.", escalated: false, timestamp: iso(6.8) },
  ];

  // ── Bentos ──
  const manualEntries = [];
  for (let off = -25; off <= 0; off++) if (rnd() < 0.45) manualEntries.push({ date: ymd(addDays(today, off)), value: 1 + Math.floor(rnd() * 2) });
  const bento = (extra) => ({ id: id("b"), createdBy: "default", emoji: "", filter: {}, groupBy: null, display: "number", size: "s", compare: false, when: "past", rangeDays: 30, source: "appointments", measure: "count", ...extra });
  const bentosList = [
    bento({ title: "Today's bookings", emoji: "📅", rangeDays: 1 }),
    bento({ title: "Next 7 days", emoji: "🗓️", when: "upcoming", rangeDays: 7 }),
    bento({ title: "Bookings (30d)", emoji: "📈", when: "created", compare: true }),
    bento({ title: "No-show rate (90d)", emoji: "🙈", measure: "rate", filter: { status: "no-show" }, rangeDays: 90 }),
    bento({ title: "Revenue (30d)", emoji: "💰", measure: "sum", compare: true, createdBy: "ai" }),
    bento({ title: "Top services (90d)", emoji: "🏆", rangeDays: 90, groupBy: "service", display: "list", size: "m", createdBy: "ai" }),
    bento({ title: "Busiest weekdays (90d)", emoji: "📊", rangeDays: 90, groupBy: "weekday", display: "bar", size: "m" }),
    bento({ title: "Walk-ins (30d)", emoji: "🚶", source: "manual", measure: "sum", entries: manualEntries }),
  ];

  const instructions = ["Always ask for the customer's name before booking.", "Mention our 24-hour cancellation policy when confirming a booking."];

  const kv = {
    appointments: JSON.stringify(appointments),
    payments: JSON.stringify(payments),
    feedback: JSON.stringify(feedback),
    "chat-log": JSON.stringify(chatLog),
    escalations: JSON.stringify(escalations),
    "pending-kb": JSON.stringify(gaps),
    "knowledge-base": KNOWLEDGE_BASE,
    schedule: JSON.stringify(sch),
    bentos: JSON.stringify(bentosList),
    "boss-instructions": JSON.stringify(instructions),
    "customer-notes": "{}",
    sessions: "{}",
  };
  const mem = { chatLog, activityLog, bossInstructions: [...instructions], sessions: {}, bossHistory: [] };
  return { kv, mem };
}

module.exports = { buildSandbox, BUSINESS, SERVICES, KNOWLEDGE_BASE };
