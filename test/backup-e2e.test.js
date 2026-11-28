// Real server in NORMAL mode (restore is disabled in the demo), temp data folder, random port.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { spawn } = require("node:child_process");
const net = require("node:net");
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");

let proc, base, dir;
const out = [];
const free = () => new Promise((r, j) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); s.on("error", j); });
async function call(method, url, body) {
  const res = await fetch(base + url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch (_) {}
  return { status: res.status, json, text, headers: res.headers };
}
const backupsDir = () => path.join(dir, "backups");

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "hisho-bk-"));
  const port = await free(); base = `http://127.0.0.1:${port}`;
  proc = spawn(process.execPath, [path.join(__dirname, "..", "index.js")], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, DEMO_MODE: "false", PORT: String(port), SECRETARY_DATA: path.join(dir, "secretary.json"), BACKUP_STARTUP_DELAY_MS: "300", HISHO_NO_BROWSER: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  proc.stdout.on("data", (d) => out.push(String(d))); proc.stderr.on("data", (d) => out.push(String(d)));
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + "/health")).ok) return; } catch (_) {} await new Promise((r) => setTimeout(r, 150)); }
  throw new Error("server did not start:\n" + out.join(""));
});
after(() => { if (proc) proc.kill(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {} });

test("scheduled backup runs on its own and is written with owner-only permissions", async () => {
  for (let i = 0; i < 40; i++) { if (fs.existsSync(backupsDir()) && fs.readdirSync(backupsDir()).some((n) => n.startsWith("hisho-auto-"))) break; await new Promise((r) => setTimeout(r, 150)); }
  const autos = fs.readdirSync(backupsDir()).filter((n) => n.startsWith("hisho-auto-"));
  assert.equal(autos.length, 1, "one automatic backup after startup");
  if (process.platform !== "win32") assert.equal(fs.statSync(path.join(backupsDir(), autos[0])).mode & 0o077, 0, "not readable by other users");
  const list = (await call("GET", "/admin/backups")).json;
  assert.equal(list.backups[0].kind, "auto");
  assert.equal(list.auto, true);
});

test("download: secrets only on request; CSV exports neutralise spreadsheet formulas", async () => {
  await call("POST", "/admin/settings", { BUSINESS_NAME: "Maple Barbers", LLM_API_KEY: "sk-live-secret" });   // saved settings (env-only values are deployment config, not data)
  await call("POST", "/admin/appointments", { customerName: "Aiko Tanaka", phone: "111", service: "Cut", date: "2026-12-10", time: "10:00", price: "$30" });
  await call("POST", "/admin/appointments", { customerName: "=HYPERLINK(\"http://evil\",\"x\")", phone: "222", service: "Color", date: "2026-12-11", time: "11:00" });
  await call("POST", "/admin/appointments", { customerName: "Ben", phone: "333", service: "Cut", date: "2026-12-12", time: "12:00" });
  await call("POST", "/admin/instructions", { instruction: "Always ask for a name." });
  const plain = await call("GET", "/admin/backup");
  assert.match(plain.headers.get("content-disposition"), /attachment; filename="hisho-manual-\d{4}-\d{2}-\d{2}-\d{6}\.json"/);
  assert.equal(plain.json.includesSecrets, false);
  assert.ok(!("LLM_API_KEY" in plain.json.settings));
  assert.equal(JSON.parse(plain.json.kv.appointments).length, 3);
  assert.equal((await call("GET", "/admin/backup?secrets=1")).json.settings.LLM_API_KEY, "sk-live-secret");
  const csv = (await call("GET", "/admin/export/appointments.csv")).text;
  const raw = Buffer.from(await (await fetch(base + "/admin/export/appointments.csv")).arrayBuffer());
  assert.deepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf], "UTF-8 BOM so Excel reads names correctly");
  assert.ok(csv.startsWith("id,customer,phone,service"));
  assert.ok(csv.includes(`"'=HYPERLINK(""http://evil"",""x"")"`), "formula neutralised and quoted: " + csv.split("\r\n")[2]);
  assert.match((await call("GET", "/admin/export/customers.csv")).text, /\nAiko Tanaka,111,1,/);
  assert.equal((await call("GET", "/admin/export/payments.csv")).status, 200);
  assert.equal((await call("GET", "/admin/export/secrets.csv")).status, 404);
});

test("restore: preview, safety copy, data and in-memory state follow, current secrets survive", async () => {
  const snapshot = (await call("GET", "/admin/backup")).json;                         // 3 appointments, 1 instruction, no secrets
  // …then the business drifts away from it
  const appts = (await call("GET", "/admin/appointments")).json;
  for (const a of appts.slice(0, 2)) await call("DELETE", `/admin/appointments/${a.id}`);
  await call("POST", "/admin/instructions", { instruction: "A second rule." });
  await call("POST", "/admin/settings", { BUSINESS_NAME: "Changed Name" });
  assert.equal((await call("GET", "/admin/appointments")).json.length, 1);

  const pv = await call("POST", "/admin/restore/preview", { backup: snapshot });
  assert.equal(pv.status, 200, pv.text);
  assert.equal(pv.json.summary.appointments, 3);
  assert.equal(pv.json.current.appointments, 1);
  assert.equal(pv.json.includesSecrets, false);

  const before = fs.readdirSync(backupsDir()).length;
  const r = await call("POST", "/admin/restore", { backup: snapshot });
  assert.equal(r.status, 200, r.text);
  assert.match(r.json.safetyCopy, /^hisho-pre-restore-/);
  assert.equal(fs.readdirSync(backupsDir()).length, before + 1, "a safety copy of the pre-restore state was written");
  const safety = JSON.parse(fs.readFileSync(path.join(backupsDir(), r.json.safetyCopy), "utf8"));
  assert.equal(JSON.parse(safety.kv.appointments).length, 1, "the safety copy holds what was there before");
  assert.equal(safety.settings.BUSINESS_NAME, "Changed Name");

  assert.equal((await call("GET", "/admin/appointments")).json.length, 3);
  assert.equal((await call("GET", "/admin/settings")).json.BUSINESS_NAME, "Maple Barbers");
  assert.deepEqual((await call("GET", "/admin/instructions")).json.instructions, ["Always ask a name."].map(() => "Always ask for a name."), "in-memory instructions reloaded");
  assert.equal((await call("GET", "/admin/settings")).json.LLM_API_KEY, "sk-live-secret", "a secrets-free backup doesn't wipe the live key");
  const list = (await call("GET", "/admin/backups")).json.backups;
  assert.ok(list.some((b) => b.kind === "pre-restore"));

  // …and the safety copy can undo it
  const undo = await call("POST", "/admin/restore", { file: r.json.safetyCopy });
  assert.equal(undo.status, 200, undo.text);
  assert.equal((await call("GET", "/admin/appointments")).json.length, 1);
  assert.equal((await call("GET", "/admin/settings")).json.BUSINESS_NAME, "Changed Name");
});

test("bad or hostile restores are refused without touching data", async () => {
  const count = async () => (await call("GET", "/admin/appointments")).json.length;
  const n = await count();
  const good = (await call("GET", "/admin/backup")).json;
  const tries = [
    { backup: { app: "someone-else", format: 1, kv: {} } },
    { backup: { ...good, kv: { ...good.kv, appointments: "{broken" } } },
    { backup: { ...good, kv: { ...good.kv, "../../etc/passwd": "x" } } },
    { backup: { ...good, format: 9 } },
    { backup: "not an object" },
    { file: "../secretary.json" },
    { file: "hisho-auto-2026-01-01-000000.json" },     // well-formed name, but doesn't exist
    {},
  ];
  for (const body of tries) {
    for (const url of ["/admin/restore/preview", "/admin/restore"]) {
      const r = await call("POST", url, body);
      assert.equal(r.status, 400, `${url} ${JSON.stringify(body).slice(0, 60)} → ${r.status}`);
      assert.ok(r.json.error);
    }
  }
  assert.equal(await count(), n, "nothing changed");
  assert.equal((await call("GET", "/admin/backups/..%2Fsecretary.json")).status, 404);
  assert.equal((await call("GET", "/admin/backups/notabackup.json")).status, 404);
  assert.equal((await call("DELETE", "/admin/backups/secretary.json")).status, 404);
  assert.ok(fs.existsSync(path.join(dir, "secretary.json")), "the live data file is untouched");
});

test("manual backups, download and delete; the list is newest first", async () => {
  const made = await call("POST", "/admin/backups");
  assert.equal(made.status, 200);
  const dl = await call("GET", `/admin/backups/${made.json.name}`);
  assert.equal(dl.status, 200);
  assert.equal(dl.json.includesSecrets, true, "a copy kept on this machine includes the keys so a restore is complete");
  assert.equal((await call("DELETE", `/admin/backups/${made.json.name}`)).status, 200);
  assert.equal((await call("GET", `/admin/backups/${made.json.name}`)).status, 404);
  const names = (await call("GET", "/admin/backups")).json.backups.map((b) => b.name);
  assert.deepEqual(names, [...names].sort().reverse());
});

test("server stayed healthy", () => {
  assert.doesNotMatch(out.join(""), /ReferenceError|TypeError|Unhandled|Backup failed|Restore failed/);
});
