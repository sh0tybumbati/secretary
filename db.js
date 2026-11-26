// ── Single-file store ─────────────────────────────────────────────────────────
// All of Hisho's settings and data live in one portable JSON file
// (secretary.json) — easy to back up or move. A pure-JS store: no native module,
// no extra dependency, and it bundles cleanly into the pkg binaries and the desktop
// app. Everything that touches the file is contained here, so the backend could be
// swapped without changing index.js.
const path = require("path");
const fs = require("fs");
const ctx = require("./context");

const DATA_PATH = process.env.SECRETARY_DATA || path.join(process.cwd(), "secretary.json");

// In-memory mirror of the file: { settings: {key:value}, kv: {key:rawString} }.
let store = { settings: {}, kv: {} };
try {
  const parsed = JSON.parse(fs.readFileSync(DATA_PATH, "utf8"));
  store = { settings: parsed.settings || {}, kv: parsed.kv || {} };
} catch (_) {}

function flush() {
  if (process.env.DEMO_MODE === "true") return; // the demo never writes to disk
  try { fs.writeFileSync(DATA_PATH, JSON.stringify(store, null, 2)); } catch (_) {}
}

function getSetting(key) { return store.settings[key]; }
function setSetting(key, value) { store.settings[key] = String(value); flush(); }
function allSettings() { return { ...store.settings }; }

// Inside a demo sandbox, kv lives on the visitor's sandbox object.
function getKV(key) { const sb = ctx.current(); return sb ? sb.kv[key] : store.kv[key]; }
function setKV(key, value) {
  const sb = ctx.current();
  if (sb) { sb.kv[key] = value; return; }
  store.kv[key] = value; flush();
}

// Everything stored, for backups. Inside a demo sandbox the kv part is the visitor's own copy.
function exportAll() {
  const sb = ctx.current();
  return { settings: { ...store.settings }, kv: { ...(sb ? sb.kv : store.kv) } };
}

// Replace all kv data and overlay the given settings (used by restore).
function importAll({ settings = {}, kv = {} }) {
  store.settings = { ...store.settings, ...settings };
  store.kv = { ...kv };
  flush();
}

function isEmpty() {
  return Object.keys(store.settings).length === 0 && Object.keys(store.kv).length === 0;
}

// Legacy file → kv key. Each former data file becomes one kv row holding its raw
// text (JSON for the .json files, plain text for the .md).
const LEGACY_FILES = {
  "appointments.json": "appointments",
  "customer-notes.json": "customer-notes",
  "payments.json": "payments",
  "sessions.json": "sessions",
  "chat-log.json": "chat-log",
  "feedback.json": "feedback",
  "pending-kb.json": "pending-kb",
  "boss-instructions.json": "boss-instructions",
  "reminders-sent.json": "reminders-sent",
  "knowledge-base.md": "knowledge-base",
};

// One-time import of the old scattered files into the single store. Runs only when
// the store is empty. Originals are renamed *.bak (never deleted). Idempotent.
function migrateLegacy(dir = process.cwd()) {
  if (!isEmpty()) return { migrated: 0 };
  let migrated = 0;

  const envPath = path.join(dir, ".env");
  if (fs.existsSync(envPath)) {
    try {
      const parsed = require("dotenv").parse(fs.readFileSync(envPath, "utf8"));
      for (const [k, v] of Object.entries(parsed)) store.settings[k] = String(v);
      fs.renameSync(envPath, envPath + ".bak");
      migrated++;
    } catch (_) {}
  }

  for (const [file, key] of Object.entries(LEGACY_FILES)) {
    const p = path.join(dir, file);
    if (!fs.existsSync(p)) continue;
    try {
      store.kv[key] = fs.readFileSync(p, "utf8");
      fs.renameSync(p, p + ".bak");
      migrated++;
    } catch (_) {}
  }

  if (migrated) {
    flush();
    console.log(
      `📦 Migrated ${migrated} legacy file(s) into ${path.basename(DATA_PATH)} (originals kept as *.bak)`
    );
  }
  return { migrated };
}

module.exports = {
  DATA_PATH,
  getSetting, setSetting, allSettings,
  getKV, setKV, exportAll, importAll,
  isEmpty, migrateLegacy,
};
