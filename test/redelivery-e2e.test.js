// Real server + a slow fake AI: the same WhatsApp message delivered more than once is answered once.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { spawn } = require("node:child_process");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");

let proc, base, dir, fake, llmCalls = 0;
const out = [];
const free = () => new Promise((r, j) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); s.on("error", j); });
async function call(url) { return (await fetch(base + url)).json(); }
const deliver = (from, id, body) => fetch(base + "/webhook", { method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ from, ...(id ? { id } : {}), type: "text", text: { body } }] } }] }] }) });
const chat = async (phone) => (await call(`/admin/accounts/${phone}`)).chatHistory;
const settle = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "hisho-redeliver-"));
  const llmPort = await free();
  fake = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => (b += c));
    req.on("end", () => {
      if (/models/.test(req.url)) { res.setHeader("content-type", "application/json"); return res.end(JSON.stringify({ data: [{ id: "x" }] })); }
      llmCalls++;
      setTimeout(() => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "A haircut is $40." } }] })); }, 400);   // slow, like a real model
    });
  }).listen(llmPort);
  const port = await free(); base = `http://127.0.0.1:${port}`;
  proc = spawn(process.execPath, [path.join(__dirname, "..", "index.js")], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, DEMO_MODE: "false", PORT: String(port), SECRETARY_DATA: path.join(dir, "secretary.json"), LM_STUDIO_URL: `http://127.0.0.1:${llmPort}`, LLM_PROVIDER: "local", BACKUP_AUTO: "false", HISHO_NO_BROWSER: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  proc.stdout.on("data", (d) => out.push(String(d))); proc.stderr.on("data", (d) => out.push(String(d)));
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + "/health")).ok) return; } catch (_) {} await new Promise((r) => setTimeout(r, 150)); }
  throw new Error("server did not start:\n" + out.join(""));
});
after(() => { if (proc) proc.kill(); if (fake) fake.close(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {} });

test("the same message id delivered three times (one while the first is still being answered) gets one answer", async () => {
  await deliver("5560001", "wamid.AAA", "how much is a haircut?");
  await settle(100);                                           // the AI is still thinking
  await deliver("5560001", "wamid.AAA", "how much is a haircut?");
  await settle(900);
  await deliver("5560001", "wamid.AAA", "how much is a haircut?");
  await settle(900);
  const h = await chat("5560001");
  assert.equal(h.filter((m) => m.role === "user").length, 1, "the customer's message is logged once");
  assert.equal(h.filter((m) => m.role === "assistant").length, 1, "and answered once");
  assert.equal(llmCalls, 1, "the AI was asked once");
});

test("different messages, and messages with no id, are all still handled", async () => {
  const before = llmCalls;
  await deliver("5560002", "wamid.BBB", "how much is a haircut?");
  await deliver("5560002", "wamid.CCC", "and a beard trim?");
  await deliver("5560002", undefined, "and a kids cut?");
  await deliver("5560002", undefined, "and a kids cut?");
  await settle(2500);
  assert.equal(llmCalls - before, 4);
});
