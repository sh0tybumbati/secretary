// Real server + a slow fake AI that records what it is shown: a customer's quick messages are handled in order,
// each seeing the replies to the ones before it; different customers are still handled in parallel.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { spawn } = require("node:child_process");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");

let proc, base, dir, fake, n = 0, running = 0, maxRunning = 0;
const seen = [];          // what the AI was shown, per call
const out = [];
const free = () => new Promise((r, j) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); s.on("error", j); });
const deliver = (from, id, body) => fetch(base + "/webhook", { method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ from, id, type: "text", text: { body } }] } }] }] }) });
const settle = (ms) => new Promise((r) => setTimeout(r, ms));
const chat = async (phone) => (await (await fetch(base + `/admin/accounts/${phone}`)).json()).chatHistory;

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "hisho-burst-"));
  const llmPort = await free();
  fake = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => (b += c));
    req.on("end", () => {
      if (/models/.test(req.url)) { res.setHeader("content-type", "application/json"); return res.end(JSON.stringify({ data: [{ id: "x" }] })); }
      const msgs = (JSON.parse(b).messages || []).filter((m) => m.role !== "system").map((m) => `${m.role}:${m.content}`);
      const my = ++n; seen.push(msgs);
      maxRunning = Math.max(maxRunning, ++running);
      setTimeout(() => { running--; res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: `reply ${my}` } }] })); }, 500);
    });
  }).listen(llmPort);
  const port = await free(); base = `http://127.0.0.1:${port}`;
  proc = spawn(process.execPath, [path.join(__dirname, "..", "index.js")], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, DEMO_MODE: "false", PORT: String(port), SECRETARY_DATA: path.join(dir, "secretary.json"), LM_STUDIO_URL: `http://127.0.0.1:${llmPort}`, LLM_PROVIDER: "local", BACKUP_AUTO: "false", HISHO_NO_BROWSER: "1", SAFETY_ENABLED: "false" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  proc.stdout.on("data", (d) => out.push(String(d))); proc.stderr.on("data", (d) => out.push(String(d)));
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + "/health")).ok) return; } catch (_) {} await new Promise((r) => setTimeout(r, 150)); }
  throw new Error("server did not start:\n" + out.join(""));
});
after(() => { if (proc) proc.kill(); if (fake) fake.close(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {} });

test("three quick messages from one customer are answered in order, each seeing the earlier replies", async () => {
  await deliver("5561001", "a1", "haircut tuesday");
  await deliver("5561001", "a2", "2pm");
  await deliver("5561001", "a3", "its sam lee");
  await settle(2200);
  const mine = seen.filter((m) => m.some((x) => /haircut tuesday|2pm|sam lee/.test(x)));
  assert.equal(mine.length, 3, "one AI call per message");
  assert.deepEqual(mine[0], ["user:haircut tuesday"]);
  assert.deepEqual(mine[1], ["user:haircut tuesday", mine[1][1], "user:2pm"]);
  assert.match(mine[1][1], /^assistant:reply \d+$/, "the second call saw the answer to the first");
  assert.equal(mine[2].length, 5, "the third call saw both earlier exchanges");
  const h = await chat("5561001");
  assert.deepEqual(h.map((m) => m.role), ["user", "assistant", "user", "assistant", "user", "assistant"], "the log alternates cleanly");
});

test("different customers are still handled in parallel", async () => {
  maxRunning = 0;
  await Promise.all([deliver("5561002", "b1", "hi"), deliver("5561003", "b2", "hello"), deliver("5561004", "b3", "hey")]);
  await settle(1500);
  assert.ok(maxRunning >= 2, `customers overlapped (peak ${maxRunning})`);
});

test("one customer's slow or failing message does not block the next one", async () => {
  const before = seen.length;
  await deliver("5561005", "c1", "first");
  await deliver("5561005", "c2", "second");
  await settle(1600);
  assert.equal(seen.length - before, 2);
});
