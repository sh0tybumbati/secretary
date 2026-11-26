// ── Search across the business's own data (for the command palette) ───────────
// Pure: the host passes in the data. Every whitespace-separated word in the query has to
// appear somewhere in an item's text (so "aiko haircut" finds Aiko's haircut).

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayLabel = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || "") ? `${MONTHS[+d.slice(5, 7) - 1]} ${+d.slice(8)}` : d || "");
const norm = (s) => String(s || "").toLowerCase();
const matches = (tokens, hay) => tokens.every((t) => hay.includes(t));
const rankOf = (tokens, title) => {                      // title hits beat subtitle-only hits
  const t = norm(title);
  return tokens.reduce((s, tok) => s + (t.startsWith(tok) ? 3 : t.includes(" " + tok) ? 2 : t.includes(tok) ? 1 : 0), 0);
};

function searchEntities(query, data, { perType = 4, today = new Date().toISOString().slice(0, 10), previewPhone = "__preview__" } = {}) {
  const tokens = norm(query).split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const out = [];
  const take = (type, items) => items.sort((a, b) => b.rank - a.rank || (a.order ?? 0) - (b.order ?? 0)).slice(0, perType).forEach((x) => out.push({ type, ...x.item }));

  // Customers (derived from bookings and open conversations)
  const customers = new Map();
  for (const a of data.appointments || []) {
    if (!a.phone || a.phone === previewPhone) continue;
    const c = customers.get(a.phone) || { phone: a.phone, name: "", count: 0, last: "" };
    if (a.customerName) c.name = a.customerName;
    c.count++;
    if (a.date > c.last) c.last = a.date;
    customers.set(a.phone, c);
  }
  take("customer", [...customers.values()].map((c) => {
    const title = c.name || c.phone;
    return { c, title, hay: norm(`${c.name} ${c.phone}`) };
  }).filter((x) => matches(tokens, x.hay)).map((x) => ({
    rank: rankOf(tokens, x.title), order: -x.c.count,
    item: { icon: "👤", title: x.title, subtitle: `${x.c.phone} · ${x.c.count} booking${x.c.count === 1 ? "" : "s"}${x.c.last ? ` · last ${dayLabel(x.c.last)}` : ""}`, target: { view: "accounts", phone: x.c.phone } },
  })));

  // Appointments — upcoming first, then most recent
  take("appointment", (data.appointments || []).filter((a) => a.phone !== previewPhone).map((a) => {
    const title = `${a.service || "Appointment"} — ${a.customerName || a.phone}`;
    const sub = `${dayLabel(a.date)} · ${a.time || ""} · ${a.status || "booked"}`;
    return { a, title, sub, hay: norm(`${title} ${a.date} ${dayLabel(a.date)} ${a.time} ${a.status} ${a.phone}`) };
  }).filter((x) => matches(tokens, x.hay)).map((x) => ({
    rank: rankOf(tokens, x.title) + (x.a.date >= today ? 1 : 0),
    order: x.a.date >= today ? Date.parse(x.a.date) / 1e11 : -Date.parse(x.a.date) / 1e11 + 1000,
    item: { icon: "📅", title: x.title, subtitle: x.sub, target: { view: "calendar", date: x.a.date, id: x.a.id } },
  })));

  // Open escalations
  const names = Object.fromEntries([...customers.values()].map((c) => [c.phone, c.name]));
  take("escalation", (data.escalations || []).filter((e) => e.status === "open").map((e) => {
    const who = names[e.phone] || (e.phone === previewPhone ? "Test Customer" : e.phone);
    return { e, who, hay: norm(`${who} ${e.phone} ${e.reason} ${e.lastMessage}`) };
  }).filter((x) => matches(tokens, x.hay)).map((x) => ({
    rank: rankOf(tokens, x.who),
    item: { icon: "⚠️", title: x.who, subtitle: x.e.reason, target: { view: "inbox" } },
  })));

  // Knowledge gaps
  take("gap", (data.gaps || []).filter((g) => matches(tokens, norm(g.question))).map((g) => ({
    rank: rankOf(tokens, g.question), order: -(g.count || 1),
    item: { icon: "🧠", title: g.question, subtitle: `Knowledge gap · asked ${g.count || 1}×`, target: { view: "kb" } },
  })));

  // Bentos
  take("bento", (data.bentos || []).filter((b) => matches(tokens, norm(`${b.title} ${b.source} ${b.measure}`))).map((b) => ({
    rank: rankOf(tokens, b.title),
    item: { icon: b.emoji || "🍱", title: b.title, subtitle: "Bento", target: { view: "bentos" } },
  })));

  return out;
}

module.exports = { searchEntities };
