const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// Point the store at a throwaway DB before requiring db.js (it opens at load).
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sec-db-"));
process.env.SECRETARY_DATA = path.join(tmpDir, "test.json");
const db = require("../db");

test("settings round-trip and allSettings", () => {
  assert.equal(db.getSetting("MISSING"), undefined);
  db.setSetting("LLM_PROVIDER", "local");
  db.setSetting("PORT", 47821); // coerced to string
  assert.equal(db.getSetting("LLM_PROVIDER"), "local");
  assert.equal(db.getSetting("PORT"), "47821");
  const all = db.allSettings();
  assert.equal(all.LLM_PROVIDER, "local");
  assert.equal(all.PORT, "47821");
});

test("kv round-trip stores raw strings (JSON in, JSON out)", () => {
  assert.equal(db.getKV("appointments"), undefined);
  db.setKV("appointments", JSON.stringify([{ id: "a", phone: "1" }]));
  const list = JSON.parse(db.getKV("appointments"));
  assert.equal(list.length, 1);
  assert.equal(list[0].id, "a");
  // upsert overwrites
  db.setKV("appointments", "[]");
  assert.deepEqual(JSON.parse(db.getKV("appointments")), []);
});

test("migrateLegacy imports .env + data files once, renaming originals to .bak", () => {
  // Fresh empty DB in its own dir so isEmpty() is true.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sec-mig-"));
  const fresh = path.join(dir, "fresh.json");
  const saved = process.env.SECRETARY_DATA;
  process.env.SECRETARY_DATA = fresh;
  delete require.cache[require.resolve("../db")];
  const db2 = require("../db");

  fs.writeFileSync(path.join(dir, ".env"), "LLM_PROVIDER=local\nBUSINESS_NAME=Acme\n");
  fs.writeFileSync(path.join(dir, "appointments.json"), JSON.stringify([{ id: "x" }]));
  fs.writeFileSync(path.join(dir, "knowledge-base.md"), "We open at 9am.");

  const r = db2.migrateLegacy(dir);
  assert.equal(r.migrated, 3); // .env + appointments + knowledge-base

  assert.equal(db2.getSetting("LLM_PROVIDER"), "local");
  assert.equal(db2.getSetting("BUSINESS_NAME"), "Acme");
  assert.deepEqual(JSON.parse(db2.getKV("appointments")), [{ id: "x" }]);
  assert.equal(db2.getKV("knowledge-base"), "We open at 9am.");

  // originals renamed, not deleted
  assert.ok(fs.existsSync(path.join(dir, ".env.bak")));
  assert.ok(fs.existsSync(path.join(dir, "appointments.json.bak")));
  assert.ok(!fs.existsSync(path.join(dir, ".env")));

  // second run is a no-op (DB no longer empty)
  assert.equal(db2.migrateLegacy(dir).migrated, 0);

  process.env.SECRETARY_DATA = saved;
  delete require.cache[require.resolve("../db")];
});
