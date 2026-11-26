// ── "What did Hisho just do?" ─────────────────────────────────────────────────
// Turns the tool calls the AI made during a turn into short, human chips for the chat
// views (Test Customer and Boss Chat). Pure: { name, args, result } → { icon, text, tone, detail }.
// tone: ok (done), info (looked something up), warn (needs your attention), err (failed).

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || "") ? `${MONTHS[+d.slice(5, 7) - 1]} ${+d.slice(8)}` : d || "?");
const time12 = (t) => { const m = /^(\d{1,2}):(\d{2})$/.exec(t || ""); if (!m) return t || ""; const h = +m[1]; return `${h % 12 || 12}:${m[2]} ${h >= 12 ? "PM" : "AM"}`; };
const clip = (s, n = 60) => { s = String(s ?? "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

const RULES = {
  // ── customer-side ──
  check_availability: (a, r) => r.closed ? ["🔎", `Checked ${day(a.date)} — closed (${r.reason})`, "info"] : ["🔎", `Checked ${day(a.date)} — ${plural((r.slots || []).length, "open slot")}`, "info"],
  offer_time_slots: (a, r) => r.offered ? ["👆", `Offered ${plural((r.slots || []).length, "time")} on ${day(r.date || a.date)}`, "info"]
    : r.closed ? ["👆", `Can't offer ${day(a.date)} — closed (${r.reason})`, "warn"] : ["👆", `No free times on ${day(a.date)}`, "warn"],
  offer_choices: (a, r) => r.offered ? ["👆", `Offered options: ${(r.options || []).join(", ")}`, "info"] : ["👆", "Couldn't offer options", "warn"],
  book_appointment: (a, r) => r.booked
    ? ["✅", `Booked ${r.appointment.service} · ${day(r.appointment.date)} ${time12(r.appointment.time)}${r.appointment.status === "pending" ? " (pending)" : ""}`, "ok"]
    : ["❌", `Couldn't book — ${clip(r.error, 70)}`, "err"],
  lookup_appointment: (a, r) => ["🔎", `Looked up bookings (${(r.appointments || []).length})`, "info"],
  reschedule_appointment: (a, r) => r.requested ? ["🕐", `Asked for your OK to move → ${day(r.proposed.date)} ${time12(r.proposed.time)}`, "warn"] : r.rescheduled ? ["🔄", `Rescheduled → ${day(r.appointment.date)} ${time12(r.appointment.time)}`, "ok"] : ["❌", `Couldn't reschedule — ${clip(r.error, 70)}`, "err"],
  cancel_appointment: (a, r) => r.requested ? ["🕐", `Asked for your OK to cancel ${r.appointment.service} · ${day(r.appointment.date)}`, "warn"] : r.cancelled ? ["🗑️", `Cancelled ${r.appointment.service} · ${day(r.appointment.date)}`, "ok"] : ["❌", `Couldn't cancel — ${clip(r.error, 70)}`, "err"],
  escalate_to_human: (a) => a.kind === "complaint"
    ? ["⚠️", `Escalated to you — ${clip(a.reason, 55)}`, "warn"]
    : ["⚠️", `Escalated to you & logged as a knowledge gap — ${clip(a.reason, 40)}`, "warn"],
  save_customer_note: (a) => ["📝", `Saved a note: ${clip(a.note, 50)}`, "ok"],
  // ── owner-side ──
  add_kb: () => ["📚", "Added to the knowledge base", "ok"],
  replace_kb: () => ["📚", "Rewrote the knowledge base", "ok"],
  add_bento: (a, r) => ["🍱", `Added bento “${r.title || a.title}”`, "ok"],
  remove_bento: () => ["🍱", "Removed a bento", "ok"],
  list_bentos: (a, r) => ["🍱", `Listed ${plural((r.bentos || []).length, "bento")}`, "info"],
  suggest_bentos: (a, r) => ["🍱", `Looked up ${plural((r.suggestions || []).length, "bento idea")}`, "info"],
  add_holiday: (a, r) => (r.conflicts || []).length
    ? ["🗓️", `Closed ${day(a.from)}${a.to && a.to !== a.from ? "–" + day(a.to) : ""} — ⚠ ${plural(r.conflicts.length, "booking")} affected`, "warn"]
    : ["🗓️", `Closed ${day(a.from)}${a.to && a.to !== a.from ? "–" + day(a.to) : ""}`, "ok"],
  remove_holiday: (a) => ["🗓️", `Removed the closure starting ${day(a.from)}`, "ok"],
  set_day_hours: (a) => ["🕘", `Updated ${String(a.day).slice(0, 3)} hours`, "ok"],
  set_service_duration: (a) => ["⏱️", `${a.service}: ${a.minutes} min`, "ok"],
  get_schedule: () => ["🗓️", "Read your schedule", "info"],
  set_daily_digest: (a, r) => ["☀️", `Digest ${r.DIGEST_ENABLED === "false" ? "off" : "on"}${r.DIGEST_TIME ? ` · ${r.DIGEST_TIME}` : ""}`, "ok"],
  list_kb_gaps: (a, r) => ["🧠", `Checked knowledge gaps (${(r.gaps || []).length})`, "info"],
  resolve_kb_gap: () => ["🧠", "Answered a knowledge gap", "ok"],
};

function summarizeAction(action) {
  const { name, args = {}, result = {} } = action || {};
  if (result && result.error && !["book_appointment", "reschedule_appointment", "cancel_appointment"].includes(name)) {
    return { icon: "❌", text: `${name.replace(/_/g, " ")} failed — ${clip(result.error, 70)}`, tone: "err", detail: JSON.stringify(args) };
  }
  const rule = RULES[name];
  const [icon, text, tone] = rule ? rule(args, result || {}) : ["🔧", String(name || "tool").replace(/_/g, " "), "info"];
  return { icon, text, tone, detail: JSON.stringify(args) };
}

const summarizeActions = (actions) => (actions || []).map(summarizeAction);

module.exports = { summarizeAction, summarizeActions };
