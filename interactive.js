// ── WhatsApp tap-to-reply messages ────────────────────────────────────────────
// Pure helpers (no I/O) for Meta Cloud API "interactive" messages:
//   • reply buttons  — up to 3, title ≤ 20 chars
//   • list messages  — up to 10 rows, title ≤ 24, description ≤ 72
// Messages are built in a small normalised shape (also what the Test Customer page
// renders), then converted to Meta's payload. Taps come back as `interactive`
// webhook messages; resolveIncoming() turns them into the text the AI would have
// received had the customer typed it, so there is still only one conversation path.

const LIMITS = { buttons: 3, rows: 10, buttonTitle: 20, rowTitle: 24, rowDesc: 72, body: 1024, listButton: 20 };

function ellipsize(s, n) {
  s = String(s ?? "").replace(/\s+/g, " ").trim();
  return s.length <= n ? s : s.slice(0, n - 1).trimEnd() + "…";
}
// "|" separates id fields, so strip it from user-supplied parts (e.g. a service name).
const safeId = (s) => String(s ?? "").replace(/\|/g, "/").slice(0, 120);
const capId = (s) => String(s ?? "").slice(0, 256); // Meta's max id length
const body = (b) => ellipsize(b || "Please choose an option:", LIMITS.body);

function buttonsMessage(text, buttons) {
  return {
    type: "buttons",
    body: body(text),
    buttons: buttons.slice(0, LIMITS.buttons).map((b) => ({ id: capId(b.id), title: ellipsize(b.title, LIMITS.buttonTitle) })),
  };
}

function listMessage(text, rows, { button = "Choose", section = "Options" } = {}) {
  return {
    type: "list",
    body: body(text),
    button: ellipsize(button, LIMITS.listButton),
    section: ellipsize(section, 24),
    rows: rows.slice(0, LIMITS.rows).map((r) => ({
      id: capId(r.id),
      title: ellipsize(r.title, LIMITS.rowTitle),
      ...(r.description ? { description: ellipsize(r.description, LIMITS.rowDesc) } : {}),
    })),
  };
}

// 2–3 short options → buttons, 4–10 → a list. Returns null when there's nothing to choose.
function choicesMessage(text, options) {
  const opts = [...new Set((options || []).map((o) => String(o).trim()).filter(Boolean))].slice(0, LIMITS.rows);
  if (opts.length < 2) return null;
  const items = opts.map((title, i) => ({ id: `opt|${i}`, title }));
  return opts.length <= LIMITS.buttons && opts.every((o) => o.length <= LIMITS.buttonTitle)
    ? buttonsMessage(text, items)
    : listMessage(text, items);
}

const fmt12 = (hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
};
const dayLabel = (date) => new Date(date + "T00:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

// More than 10 slots can't fit in one list: take an even spread across the day.
function sampleEvenly(arr, n) {
  if (arr.length <= n) return arr;
  return Array.from({ length: n }, (_, i) => arr[Math.round((i * (arr.length - 1)) / (n - 1))]);
}

// slots: [{ time:"HH:MM" }] for one date. Returns null when there are none.
function slotsMessage(text, { date, service, slots, minutes }) {
  const times = (slots || []).map((s) => s.time);
  if (!times.length) return null;
  const rows = sampleEvenly(times, LIMITS.rows).map((t) => ({
    id: `slot|${date}|${t}|${safeId(service || "")}`,
    title: fmt12(t),
    description: `${dayLabel(date)}${minutes ? ` · ${minutes} min` : ""}`,
  }));
  return listMessage(text, rows, { button: "Pick a time", section: dayLabel(date) });
}

// Reminder buttons for an upcoming appointment.
function reminderMessage(text, apptId) {
  return buttonsMessage(text, [
    { id: `rem|confirm|${apptId}`, title: "✅ Confirm" },
    { id: `rem|resched|${apptId}`, title: "🔄 Reschedule" },
    { id: `rem|cancel|${apptId}`, title: "❌ Cancel" },
  ]);
}

// 1–5 star rating list for the follow-up message.
function ratingMessage(text) {
  const label = { 5: "Excellent", 4: "Good", 3: "Okay", 2: "Poor", 1: "Terrible" };
  return listMessage(text, [5, 4, 3, 2, 1].map((n) => ({ id: `fb|${n}`, title: `${"⭐".repeat(n)} ${label[n]}` })), { button: "Rate us", section: "Your rating" });
}

// Normalised message → Meta Cloud API payload.
function toMeta(to, msg) {
  const base = { messaging_product: "whatsapp", recipient_type: "individual", to, type: "interactive" };
  if (msg.type === "buttons") {
    return { ...base, interactive: { type: "button", body: { text: msg.body }, action: { buttons: msg.buttons.map((b) => ({ type: "reply", reply: { id: b.id, title: b.title } })) } } };
  }
  return {
    ...base,
    interactive: {
      type: "list", body: { text: msg.body },
      action: { button: msg.button, sections: [{ title: msg.section, rows: msg.rows.map((r) => ({ id: r.id, title: r.title, ...(r.description ? { description: r.description } : {}) })) }] },
    },
  };
}

// Plain-text version, used if Meta rejects the interactive message so the customer can still reply.
function plainFallback(msg) {
  const items = msg.type === "buttons" ? msg.buttons : msg.rows;
  return `${msg.body}\n\n${items.map((it, i) => `${i + 1}. ${it.title}${it.description ? ` — ${it.description}` : ""}`).join("\n")}\n\nReply with your choice.`;
}

// ── Incoming taps ─────────────────────────────────────────────────────────────
// webhook message → { kind: "text"|"button"|"list", id?, title?, text? } or null.
function parseIncoming(message) {
  if (!message) return null;
  if (message.type === "text") return { kind: "text", text: message.text?.body || "" };
  if (message.type === "interactive") {
    const i = message.interactive || {};
    if (i.type === "button_reply" && i.button_reply) return { kind: "button", id: i.button_reply.id, title: i.button_reply.title };
    if (i.type === "list_reply" && i.list_reply) return { kind: "list", id: i.list_reply.id, title: i.list_reply.title, description: i.list_reply.description };
  }
  return null;
}

// → { text, action? }. `action` is set for taps the server handles itself (reminder buttons).
function resolveIncoming(p) {
  if (!p) return null;
  if (p.kind === "text") return { text: p.text };
  const [tag, a, b, c] = String(p.id || "").split("|");
  if (tag === "rem" && a && b) return { text: p.title, action: { type: "reminder", kind: a, apptId: b } };
  if (tag === "fb" && /^[1-5]$/.test(a || "")) return { text: a };
  if (tag === "slot" && a && b) {
    const svc = c ? ` for a ${c}` : "";
    return { text: `I'd like the ${fmt12(b)} slot on ${dayLabel(a)} (${a} ${b})${svc}.` };
  }
  return { text: p.title || "" };
}

module.exports = {
  LIMITS, ellipsize, buttonsMessage, listMessage, choicesMessage, slotsMessage, reminderMessage, ratingMessage,
  toMeta, plainFallback, parseIncoming, resolveIncoming, sampleEvenly, fmt12,
};
