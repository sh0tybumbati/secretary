// ── Daily digest ──────────────────────────────────────────────────────────────
// Builds the owner's morning summary. Pure (no I/O, local time) so it is testable;
// index.js gathers the data, sends the text and remembers when it last went out.

const schedule = require("./schedule");

const p2 = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const dateOf = (iso) => { const d = new Date(iso); return isNaN(d) ? null : ymd(d); };
const parsePrice = (s) => parseFloat(String(s ?? "").replace(/[^0-9.]/g, "")) || 0;
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const money = (n) => "$" + (Math.round(n * 100) / 100).toString().replace(/\.0+$/, "");

const MAX_LIST = 10;
const isReal = (a) => a && a.phone !== "__preview__";
const isActive = (a) => a.status !== "cancelled" && a.status !== "no-show";

function ageText(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.round(m / 60)}h`;
  return `${Math.round(m / 1440)}d`;
}

function shortName(name, phone) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return phone || "Customer";
  return parts.length > 1 ? `${parts[0]} ${parts[1][0]}.` : parts[0];
}

// data: { appointments, escalations, pendingKb, messages:[{ts,role}], feedback, schedule, businessName }
function buildDigest(data, now = new Date()) {
  const today = ymd(now), yesterday = ymd(addDays(now, -1)), tomorrow = ymd(addDays(now, 1));
  const sch = data.schedule;
  const appts = (data.appointments || []).filter(isReal);
  const lines = [];

  const head = `☀️ ${now.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })}`;
  lines.push(`${head}${data.businessName ? " · " + data.businessName : ""}`);

  // ── Today ──
  const info = sch ? schedule.dayInfo(sch, today) : { closed: false, intervals: [] };
  const todays = appts.filter((a) => a.date === today && isActive(a)).sort((a, b) => String(a.time).localeCompare(String(b.time)));
  lines.push("");
  if (info.closed && !todays.length) {
    lines.push(`📅 Today: closed${info.holiday ? ` (${info.holiday})` : ""}`);
  } else if (!todays.length) {
    lines.push("📅 Today: no bookings yet");
  } else {
    const revenue = todays.reduce((s, a) => s + parsePrice(a.price), 0);
    const confirmed = todays.filter((a) => a.confirmedByCustomer).length;
    lines.push(`📅 Today: ${plural(todays.length, "booking")}${revenue ? ` (~${money(revenue)})` : ""}${confirmed ? ` · ${confirmed} confirmed by customer` : ""}`);
    for (const a of todays.slice(0, MAX_LIST)) {
      const tag = a.status === "pending" ? " ⏳ pending" : a.confirmedByCustomer ? " ✅" : "";
      lines.push(`• ${a.time} ${shortName(a.customerName, a.phone)} — ${a.service || "appointment"}${tag}`);
    }
    if (todays.length > MAX_LIST) lines.push(`…and ${todays.length - MAX_LIST} more`);
  }

  // ── Needs attention ──
  const attention = [];
  const openAll = (data.escalations || []).filter((e) => e.status === "open");
  const approvals = openAll.filter((e) => e.approval);
  const openEsc = openAll.filter((e) => !e.approval);
  if (approvals.length) attention.push(`🕐 ${plural(approvals.length, "change request")} waiting for your approval`);
  if (openEsc.length) {
    const oldest = Math.min(...openEsc.map((e) => Date.parse(e.createdAt)));
    attention.push(`⚠️ ${plural(openEsc.length, "conversation")} waiting for you (oldest ${ageText(now - oldest)})`);
  }
  const pendingAppts = appts.filter((a) => a.status === "pending" && a.date >= today);
  if (pendingAppts.length) attention.push(`⏳ ${plural(pendingAppts.length, "booking")} awaiting your confirmation`);
  const unanswered = (data.pendingKb || []).length;
  if (unanswered) attention.push(`❓ ${plural(unanswered, "unanswered question")} for the Knowledge Base`);
  if (attention.length) lines.push("", ...attention);

  // ── Yesterday ──
  const msgsY = (data.messages || []).filter((m) => m.role === "user" && dateOf(m.ts) === yesterday).length;
  const newBookings = appts.filter((a) => dateOf(a.createdAt) === yesterday).length;
  const noShows = appts.filter((a) => a.date === yesterday && a.status === "no-show").length;
  const cancelled = appts.filter((a) => dateOf(a.cancelledAt) === yesterday).length;
  const ratings = (data.feedback || []).filter((f) => dateOf(f.createdAt) === yesterday).map((f) => Number(f.rating)).filter(Boolean);
  const yParts = [];
  if (msgsY) yParts.push(plural(msgsY, "message"));
  if (newBookings) yParts.push(`${newBookings} new ${newBookings === 1 ? "booking" : "bookings"}`);
  if (cancelled) yParts.push(`${cancelled} cancelled`);
  if (noShows) yParts.push(`${noShows} no-show${noShows === 1 ? "" : "s"}`);
  if (ratings.length) yParts.push(`⭐ ${(ratings.reduce((s, r) => s + r, 0) / ratings.length).toFixed(1)} avg`);
  if (yParts.length) lines.push("", `📬 Yesterday: ${yParts.join(" · ")}`);

  // ── Tomorrow ──
  if (sch) {
    const t = schedule.dayInfo(sch, tomorrow);
    const tCount = appts.filter((a) => a.date === tomorrow && isActive(a)).length;
    let tl;
    if (t.closed) tl = `closed${t.holiday ? ` (${t.holiday})` : ""}${tCount ? ` — ⚠️ but ${plural(tCount, "booking")} scheduled` : ""}`;
    else {
      const hrs = t.intervals.map(([a, b]) => `${schedule.fmt12(a)}–${schedule.fmt12(b)}`).join(", ");
      tl = `open ${hrs}${t.holiday ? ` (${t.holiday})` : ""} · ${tCount ? plural(tCount, "booking") : "no bookings yet"}`;
    }
    lines.push("", `🗓 Tomorrow: ${tl}`);
  }

  const quiet = !todays.length && !attention.length && !yParts.length;
  return { text: lines.join("\n"), quiet };
}

// Should the digest go out now? `lastSent` is the YYYY-MM-DD of the previous send.
// Sends from the configured time until `windowHours` later, so a short outage at the
// exact minute doesn't lose the day's digest but a day-old one is never sent late.
function isDue({ enabled, time, lastSent }, now = new Date(), windowHours = 6) {
  if (!enabled) return false;
  if (!/^\d{1,2}:\d{2}$/.test(time || "")) return false;
  if (lastSent === ymd(now)) return false;
  const [h, m] = time.split(":").map(Number);
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m);
  const since = now - at;
  return since >= 0 && since < windowHours * 3600000;
}

module.exports = { buildDigest, isDue };
