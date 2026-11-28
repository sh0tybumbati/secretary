// Real server + a fake AI that can be switched off: an unanswered customer must reach the owner, not vanish.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { spawn } = require("node:child_process");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");

let proc, base, dir, fake, aiUp = false, llmCalls = 0;
const out = [];
const free = () => new Promise((r, j) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); s.on("error", j); });
async function call(method, url, body) {
  const res = await fetch(base + url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch (_) {}
  return { status: res.status, json, text };
}
async function msg(from, text) {
  await fetch(base + "/webhook", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ type: "text", from, text: { body: text } }] } }] }] }) });
  await new Promise((r) => setTimeout(r, 300));
}
const chat = async (phone) => (await call("GET", `/admin/accounts/${phone}`)).json.chatHistory;

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "hisho-aidown-"));
  const llmPort = await free();
  fake = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => (b += c));
    req.on("end", () => {
      if (/models/.test(req.url)) { res.setHeader("content-type", "application/json"); return res.end(JSON.stringify({ data: [{ id: "x" }] })); }
      llmCalls++;
      if (!aiUp) { res.statusCode = 500; return res.end("model not loaded"); }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Hello! How can I help?" } }] }));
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

test("when the AI is down the customer is told once, and the owner sees it in Needs you", async () => {
  await msg("5558001", "hi can I get a haircut tomorrow?");
  const h = await chat("5558001");
  const bots = h.filter((m) => m.role === "assistant");
  assert.equal(bots.length, 1, "one short note to the customer");
  assert.match(bots[0].content, /trouble right now.*passed your message to the team/);

  const inbox = (await call("GET", "/admin/escalations")).json.items;
  const item = inbox.find((e) => e.phone === "5558001" && e.status === "open");
  assert.ok(item, "an item is waiting in Needs you");
  assert.match(item.reason, /AI could not answer/);
  assert.match(item.lastMessage, /haircut tomorrow/);
});

test("more messages during the outage don't spam the customer or pile onto the owner's list", async () => {
  await msg("5558001", "hello??");
  await msg("5558001", "anyone there");
  const bots = (await chat("5558001")).filter((m) => m.role === "assistant");
  assert.equal(bots.length, 1, "still only the one note");
  const items = (await call("GET", "/admin/escalations")).json.items.filter((e) => e.phone === "5558001" && e.status === "open");
  assert.equal(items.length, 1, "one item, with a count");
  assert.ok(items[0].count >= 3);
});

test("a different customer is told too, and once the AI is back it answers normally", async () => {
  await msg("5558002", "are you open sunday?");
  assert.equal((await chat("5558002")).filter((m) => m.role === "assistant").length, 1);
  aiUp = true;
  await msg("5558003", "hi there");
  const bots = (await chat("5558003")).filter((m) => m.role === "assistant");
  assert.equal(bots.length, 1);
  assert.match(bots[0].content, /Hello! How can I help\?/);
});
