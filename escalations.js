// ── Escalation inbox ──────────────────────────────────────────────────────────
// Pure state helpers (no I/O). An escalation is a customer conversation the bot
// handed to a human. It stays "open" until the owner handles it, so it can't be
// lost the way a notification or an in-memory feed entry can.

const KEEP_HANDLED_MS = 30 * 24 * 3600000;

// Add an escalation, or fold it into the customer's already-open one.
// Returns { list, item, created }.
function recordEscalation(list, { phone, reason, message, id, now = new Date() }) {
  const iso = now.toISOString();
  const open = list.find((e) => e.phone === phone && e.status === "open");
  if (open) {
    const item = {
      ...open,
      count: (open.count || 1) + 1,
      lastMessage: message ?? open.lastMessage,
      reason: reason || open.reason,
      lastAt: iso,
    };
    return { list: list.map((e) => (e === open ? item : e)), item, created: false };
  }
  const item = {
    id, phone,
    reason: reason || "Needs a human",
    lastMessage: message || "",
    count: 1,
    status: "open",
    createdAt: iso,
    lastAt: iso,
  };
  // Drop old handled items so the store doesn't grow forever.
  const kept = list.filter((e) => e.status === "open" || now - Date.parse(e.handledAt || e.lastAt) < KEEP_HANDLED_MS);
  return { list: [...kept, item], item, created: true };
}

function markHandled(list, id, by = "manual", now = new Date()) {
  return list.map((e) => (e.id === id && e.status === "open"
    ? { ...e, status: "handled", handledAt: now.toISOString(), handledBy: by }
    : e));
}

// The owner answered this customer through any channel → close their open item(s).
function markHandledByPhone(list, phone, by = "owner-reply", now = new Date()) {
  return list.map((e) => (e.phone === phone && e.status === "open"
    ? { ...e, status: "handled", handledAt: now.toISOString(), handledBy: by }
    : e));
}

function reopen(list, id) {
  return list.map((e) => {
    if (e.id !== id || e.status !== "handled") return e;
    const { handledAt, handledBy, ...rest } = e;
    return { ...rest, status: "open" };
  });
}

const openCount = (list) => list.filter((e) => e.status === "open").length;

// Open first (oldest waiting first — they've waited longest), then handled (newest first).
function sortInbox(list) {
  return [...list].sort((a, b) => {
    if (a.status !== b.status) return a.status === "open" ? -1 : 1;
    return a.status === "open"
      ? Date.parse(a.createdAt) - Date.parse(b.createdAt)
      : Date.parse(b.handledAt || b.lastAt) - Date.parse(a.handledAt || a.lastAt);
  });
}

module.exports = { recordEscalation, markHandled, markHandledByPhone, reopen, openCount, sortInbox };
