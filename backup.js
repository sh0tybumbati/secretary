// ── Backup, restore and CSV export ────────────────────────────────────────────
// Pure helpers (no I/O). A backup is one JSON document of everything Hisho stores:
//   { app:"hisho", format:1, createdAt, includesSecrets, settings:{…}, kv:{ "appointments":"[…json text…], … } }
// Restoring is destructive, so validateBackup() is strict about shape, and secrets
// (API keys, tokens) are left out of downloads unless the owner opts in.

const APP = "hisho";
const FORMAT = 1;

const SECRET_SETTINGS = new Set(["LLM_API_KEY", "WHATSAPP_TOKEN", "VERIFY_TOKEN", "ADMIN_PASSWORD", "ICS_IMPORT_URL"]);   // a calendar's "secret address" is a credential
const NEVER_RESTORE = new Set(["ADMIN_PASSWORD", "DEMO_MODE", "SECRETARY_DATA", "DEMO_LLM"]);   // deployment controls, not business data
const KV_SHAPE = {          // keys we know the structure of → a corrupt file is rejected rather than half-restored
  appointments: "array", payments: "array", feedback: "array", escalations: "array", "pending-kb": "array",
  bentos: "array", takeovers: "array", "boss-instructions": "array",
  "chat-log": "object", schedule: "object", "customer-notes": "object", sessions: "object",
};
const LIMITS = { keys: 300, value: 25 * 1024 * 1024, settingValue: 8000 };

const p2 = (n) => String(n).padStart(2, "0");

function buildBackup({ settings = {}, kv = {} }, { includeSecrets = false, now = new Date() } = {}) {
  const outSettings = {};
  for (const [k, v] of Object.entries(settings)) {
    if (NEVER_RESTORE.has(k)) continue;
    if (!includeSecrets && SECRET_SETTINGS.has(k)) continue;
    outSettings[k] = String(v);
  }
  const outKv = {};
  for (const [k, v] of Object.entries(kv)) if (typeof v === "string") outKv[k] = v;
  return { app: APP, format: FORMAT, createdAt: now.toISOString(), includesSecrets: !!includeSecrets, settings: outSettings, kv: outKv };
}

const parseKv = (b, key) => { try { return JSON.parse(b.kv[key] || "null"); } catch (_) { return null; } };

// What's inside, for the "are you sure?" screen.
function summarize(b) {
  const arr = (k) => { const v = parseKv(b, k); return Array.isArray(v) ? v : []; };
  const appts = arr("appointments");
  const chat = parseKv(b, "chat-log");
  const phones = new Set(appts.map((a) => a.phone).filter((p) => p && p !== "__preview__"));
  return {
    appointments: appts.length,
    customers: phones.size,
    payments: arr("payments").length,
    feedback: arr("feedback").length,
    conversations: chat && typeof chat === "object" ? Object.keys(chat).filter((p) => p !== "__preview__").length : 0,
    bentos: arr("bentos").length,
    knowledgeBaseChars: (b.kv["knowledge-base"] || "").length,
    settings: Object.keys(b.settings || {}).length,
  };
}

// → { ok:true, summary } or { ok:false, error }
function validateBackup(b) {
  const bad = (error) => ({ ok: false, error });
  if (!b || typeof b !== "object" || Array.isArray(b)) return bad("That doesn't look like a Hisho backup file.");
  if (b.app !== APP) return bad("That file isn't a Hisho backup.");
  if (!Number.isInteger(b.format) || b.format < 1) return bad("Unrecognised backup format.");
  if (b.format > FORMAT) return bad("This backup was made by a newer version of Hisho — update the app first.");
  if (!b.kv || typeof b.kv !== "object" || Array.isArray(b.kv)) return bad("The backup has no data section.");
  if (b.settings !== undefined && (typeof b.settings !== "object" || b.settings === null || Array.isArray(b.settings))) return bad("The backup's settings section is malformed.");
  const kvKeys = Object.keys(b.kv), setKeys = Object.keys(b.settings || {});
  if (kvKeys.length + setKeys.length > LIMITS.keys) return bad("The backup has too many entries.");
  for (const k of kvKeys) {
    if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(k)) return bad(`Unexpected data key "${String(k).slice(0, 40)}".`);
    if (typeof b.kv[k] !== "string") return bad(`"${k}" isn't stored as text.`);
    if (b.kv[k].length > LIMITS.value) return bad(`"${k}" is too large.`);
    const shape = KV_SHAPE[k];
    if (shape) {
      let v; try { v = JSON.parse(b.kv[k]); } catch (_) { return bad(`"${k}" is corrupted (not valid JSON).`); }
      if (shape === "array" ? !Array.isArray(v) : (typeof v !== "object" || v === null || Array.isArray(v))) return bad(`"${k}" has the wrong structure.`);
    }
  }
  for (const k of setKeys) {
    if (!/^[A-Z][A-Z0-9_]{0,59}$/.test(k)) return bad(`Unexpected setting "${String(k).slice(0, 40)}".`);
    if (typeof b.settings[k] !== "string") return bad(`Setting "${k}" isn't text.`);
    if (b.settings[k].length > LIMITS.settingValue) return bad(`Setting "${k}" is too long.`);
  }
  return { ok: true, summary: summarize(b) };
}

// The settings to apply on restore: the backup's own, never a deployment control, and — if the
// backup was made without secrets — the secrets currently in place are kept rather than wiped.
function settingsToApply(current, backup) {
  const next = {};
  for (const [k, v] of Object.entries(backup.settings || {})) if (!NEVER_RESTORE.has(k)) next[k] = v;
  for (const k of SECRET_SETTINGS) if (next[k] === undefined && current[k] !== undefined) next[k] = current[k];
  return next;
}

// ── Files ─────────────────────────────────────────────────────────────────────
// kind: "auto" | "manual" | "pre-restore"
function backupFileName(now = new Date(), kind = "manual") {
  return `hisho-${kind}-${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}-${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}.json`;
}
const FILE_RE = /^hisho-(auto|manual|pre-restore)-\d{4}-\d{2}-\d{2}-\d{6}\.json$/;
const kindOf = (name) => (FILE_RE.exec(name) || [])[1] || null;

// Which scheduled backups to delete so only the newest `keep` remain (manual and pre-restore copies are never auto-deleted).
function pickToDelete(names, keep) {
  const autos = names.filter((n) => kindOf(n) === "auto").sort();            // names sort chronologically
  return autos.slice(0, Math.max(0, autos.length - Math.max(1, keep)));
}

// Is a fresh scheduled backup due? (newest auto backup older than `hours`)
function autoBackupDue(names, nowMs, hours = 23) {
  const newest = names.filter((n) => kindOf(n) === "auto").sort().pop();
  if (!newest) return true;
  const m = /-(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})(\d{2})\.json$/.exec(newest);
  const t = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
  return nowMs - t >= hours * 3600000;
}

// ── CSV ───────────────────────────────────────────────────────────────────────
// Text that starts with = + - @ is treated as a formula by Excel/Sheets, which is how a customer
// named "=HYPERLINK(...)" could attack whoever opens an export. Neutralise it with a leading '.
function csvCell(v) {
  if (v === null || v === undefined) return "";
  let s = typeof v === "number" ? String(v) : String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function toCsv(rows, columns) {
  const cols = columns.map((c) => (typeof c === "string" ? { key: c, label: c } : c));
  const lines = [cols.map((c) => csvCell(c.label)).join(",")];
  for (const r of rows) lines.push(cols.map((c) => csvCell(typeof c.get === "function" ? c.get(r) : r[c.key])).join(","));
  return "﻿" + lines.join("\r\n") + "\r\n";           // BOM so Excel reads UTF-8 names correctly
}

const COLUMNS = {
  appointments: [
    "id", { key: "customerName", label: "customer" }, "phone", "service", "date", "time", "status", "price", "location", "notes",
    { key: "bookedByBot", label: "booked_by_ai", get: (a) => (a.bookedByBot ? "yes" : "no") },
    { key: "confirmedByCustomer", label: "confirmed_by_customer", get: (a) => (a.confirmedByCustomer ? "yes" : "") },
    { key: "createdAt", label: "created_at" },
  ],
  customers: [
    "name", "phone", { key: "appointmentCount", label: "bookings" }, { key: "totalCharged", label: "total_charged" },
    { key: "totalReceived", label: "total_received" }, { key: "totalRefunded", label: "total_refunded" }, "balance", { key: "lastSeen", label: "last_seen" },
  ],
  payments: ["id", "date", "phone", "type", "amount", "description", { key: "appointmentId", label: "appointment_id" }],
  feedback: ["id", "phone", { key: "appointmentId", label: "appointment_id" }, "rating", "comment", { key: "createdAt", label: "created_at" }],
};

module.exports = {
  APP, FORMAT, SECRET_SETTINGS, NEVER_RESTORE, KV_SHAPE,
  buildBackup, validateBackup, summarize, settingsToApply,
  backupFileName, kindOf, FILE_RE, pickToDelete, autoBackupDue,
  csvCell, toCsv, COLUMNS,
};
