const { test } = require("node:test");
const assert = require("node:assert");
const B = require("../backup");

const kv = {
  appointments: JSON.stringify([{ id: "a", phone: "1", customerName: "Aiko" }, { id: "b", phone: "1" }, { id: "c", phone: "2" }, { id: "d", phone: "__preview__" }]),
  payments: JSON.stringify([{ id: "p" }]), feedback: "[]", "chat-log": JSON.stringify({ "1": [], "2": [], __preview__: [] }),
  bentos: "[]", "knowledge-base": "We open at nine.", schedule: "{}", escalations: "[]", "pending-kb": "[]", takeovers: "[]",
};
const settings = { BUSINESS_NAME: "Maple", LLM_API_KEY: "sk-secret", WHATSAPP_TOKEN: "tok", VERIFY_TOKEN: "v", ADMIN_PASSWORD: "pw", DEMO_MODE: "true", SLOT_MINUTES: "30" };
const NOW = new Date("2026-12-01T09:05:00");

test("backups leave secrets out by default and never carry deployment controls", () => {
  const plain = B.buildBackup({ settings, kv }, { now: NOW });
  assert.deepEqual(Object.keys(plain.settings).sort(), ["BUSINESS_NAME", "SLOT_MINUTES"]);
  assert.equal(plain.includesSecrets, false);
  const full = B.buildBackup({ settings, kv }, { includeSecrets: true, now: NOW });
  assert.deepEqual(Object.keys(full.settings).sort(), ["BUSINESS_NAME", "LLM_API_KEY", "SLOT_MINUTES", "VERIFY_TOKEN", "WHATSAPP_TOKEN"]);
  assert.ok(!("ADMIN_PASSWORD" in full.settings) && !("DEMO_MODE" in full.settings), "even the full backup excludes deployment controls");
  assert.equal(full.app, "hisho"); assert.equal(full.createdAt, NOW.toISOString());
  assert.ok(B.buildBackup({ settings: {}, kv: { x: 5, y: "ok" } }).kv.y === "ok" && !("x" in B.buildBackup({ settings: {}, kv: { x: 5 } }).kv), "non-text values are dropped");
});

test("a built backup validates and summarises (preview customers excluded)", () => {
  const r = B.validateBackup(JSON.parse(JSON.stringify(B.buildBackup({ settings, kv }, { now: NOW }))));
  assert.equal(r.ok, true);
  assert.deepEqual(r.summary, { appointments: 4, customers: 2, payments: 1, feedback: 0, conversations: 2, bentos: 0, knowledgeBaseChars: 16, settings: 2 });
});

test("validation rejects anything that isn't a well-formed Hisho backup", () => {
  const good = B.buildBackup({ settings, kv }, { now: NOW });
  const err = (mut) => { const b = JSON.parse(JSON.stringify(good)); mut(b); const r = B.validateBackup(b); assert.equal(r.ok, false); return r.error; };
  for (const junk of [null, 5, "x", [], {}]) assert.equal(B.validateBackup(junk).ok, false);
  assert.match(err((b) => { b.app = "other"; }), /isn't a Hisho backup/);
  assert.match(err((b) => { b.format = 99; }), /newer version/);
  assert.match(err((b) => { b.format = 0; }), /format/);
  assert.match(err((b) => { delete b.kv; }), /no data/);
  assert.match(err((b) => { b.kv.appointments = "{not json"; }), /corrupted/);
  assert.match(err((b) => { b.kv.appointments = "{}"; }), /wrong structure/);
  assert.match(err((b) => { b.kv["chat-log"] = "[]"; }), /wrong structure/);
  assert.match(err((b) => { b.kv.notes = 5; }), /isn't stored as text/);
  assert.match(err((b) => { b.kv["../etc/passwd"] = "x"; }), /Unexpected data key/);
  assert.match(err((b) => { b.kv.X = "x"; }), /Unexpected data key/);
  assert.match(err((b) => { b.settings.bad_key = "x"; }), /Unexpected setting/);
  assert.match(err((b) => { b.settings.A = 5; }), /isn't text/);
  assert.match(err((b) => { b.settings.A = "x".repeat(9000); }), /too long/);
  assert.match(err((b) => { b.settings = []; }), /settings section/);
  assert.match(err((b) => { for (let i = 0; i < 301; i++) b.kv["k" + i] = "x"; }), /too many/);
  assert.equal(B.validateBackup({ app: "hisho", format: 1, kv: {} }).ok, true, "an empty backup is valid (settings optional)");
});

test("restore keeps the secrets already in place when the backup was made without them; never restores deployment controls", () => {
  const current = { LLM_API_KEY: "live-key", WHATSAPP_TOKEN: "live-tok", BUSINESS_NAME: "Old" };
  const next = B.settingsToApply(current, { settings: { BUSINESS_NAME: "Maple", DEMO_MODE: "true", ADMIN_PASSWORD: "x" } });
  assert.deepEqual(next, { BUSINESS_NAME: "Maple", LLM_API_KEY: "live-key", WHATSAPP_TOKEN: "live-tok" });
  assert.equal(B.settingsToApply(current, { settings: { LLM_API_KEY: "from-backup" } }).LLM_API_KEY, "from-backup", "a backup that has the key wins");
});

test("file names sort chronologically; rotation only ever removes old automatic backups", () => {
  const n = (d, kind) => B.backupFileName(new Date(d), kind);
  const autos = ["2026-11-28T03:00:00", "2026-11-29T03:00:00", "2026-11-30T03:00:00", "2026-12-01T03:00:00"].map((d) => n(d, "auto"));
  const manual = n("2026-11-01T10:00:00", "manual"), pre = n("2026-11-02T10:00:00", "pre-restore");
  assert.equal(n("2026-12-01T09:05:07", "auto"), "hisho-auto-2026-12-01-090507.json");
  assert.deepEqual(B.pickToDelete([...autos, manual, pre, "random.json"], 2), [autos[0], autos[1]]);
  assert.deepEqual(B.pickToDelete(autos, 10), []);
  assert.equal(B.pickToDelete(autos, 0).length, 3, "always keeps at least one");
  assert.equal(B.kindOf(manual), "manual"); assert.equal(B.kindOf("hisho-auto-../x.json"), null); assert.equal(B.kindOf("secretary.json"), null);
  assert.ok(B.FILE_RE.test(pre) && !B.FILE_RE.test("hisho-auto-2026-12-01-0905.json"));
});

test("auto backup is due when none exists or the newest is older than ~a day", () => {
  const f = (d) => B.backupFileName(new Date(d), "auto");
  const now = new Date("2026-12-02T09:00:00").getTime();
  assert.equal(B.autoBackupDue([], now), true);
  assert.equal(B.autoBackupDue([f("2026-12-01T11:00:00")], now), false);      // 22h old
  assert.equal(B.autoBackupDue([f("2026-12-01T10:00:00")], now), true);       // exactly 23h counts as due
  assert.equal(B.autoBackupDue([f("2026-12-01T08:00:00")], now), true);       // 25h old
  assert.equal(B.autoBackupDue([B.backupFileName(new Date("2026-12-02T08:59:00"), "manual")], now), true, "a manual copy doesn't count as the scheduled one");
});

test("CSV: quoting, UTF-8 BOM, line endings, and spreadsheet-formula neutralising", () => {
  assert.equal(B.csvCell("plain"), "plain");
  assert.equal(B.csvCell('say "hi", ok'), '"say ""hi"", ok"');
  assert.equal(B.csvCell("line1\nline2"), '"line1\nline2"');
  assert.equal(B.csvCell(null), ""); assert.equal(B.csvCell(undefined), "");
  assert.equal(B.csvCell(42.5), "42.5");
  assert.equal(B.csvCell(-5), "-5", "real numbers stay numbers");
  for (const evil of ["=HYPERLINK(\"http://x\")", "+1+1", "-2+3", "@SUM(A1)", "\tcmd"]) assert.ok(B.csvCell(evil).replace(/^"/, "").startsWith("'"), evil);
  const csv = B.toCsv([{ customerName: "José, Jr.", bookedByBot: true, id: "a1" }], B.COLUMNS.appointments);
  assert.ok(csv.startsWith("﻿id,customer,"));
  assert.ok(csv.includes('"José, Jr."') && csv.includes(",yes,"));
  assert.ok(csv.endsWith("\r\n"));
  assert.equal(csv.trim().split("\r\n").length, 2);
});

test("a calendar's secret iCal address is treated as a credential in backups", () => {
  const b = B.buildBackup({ settings: { ICS_IMPORT_URL: "https://calendar.google.com/private-abc/basic.ics", BUSINESS_NAME: "x" }, kv: {} });
  assert.deepEqual(Object.keys(b.settings), ["BUSINESS_NAME"]);
  assert.equal(B.buildBackup({ settings: { ICS_IMPORT_URL: "https://x/y.ics" }, kv: {} }, { includeSecrets: true }).settings.ICS_IMPORT_URL, "https://x/y.ics");
});
