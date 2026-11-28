// Real server (normal mode): photos, voice notes and other things the assistant can't read still reach the owner.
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
async function call(method, url, body) {
  const res = await fetch(base + url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch (_) {}
  return { status: res.status, json, text };
}
async function raw(from, message) {
  await fetch(base + "/webhook", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ from, ...message }] } }] }] }) });
  await new Promise((r) => setTimeout(r, 300));
}
const chat = async (phone) => (await call("GET", `/admin/accounts/${phone}`)).json.chatHistory;

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "hisho-media-"));
  const llmPort = await free();
  fake = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => (b += c));
    req.on("end", () => { if (!/models/.test(req.url)) llmCalls++; res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ data: [{ id: "x" }], choices: [{ message: { role: "assistant", content: "Hello!" } }] })); });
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

test("a photo gets a short note once, and the owner sees it in Needs you without the AI being involved", async () => {
  await raw("5559001", { type: "image", id: "w1", image: { id: "m1" } });
  const bots = (await chat("5559001")).filter((m) => m.role === "assistant");
  assert.equal(bots.length, 1);
  assert.match(bots[0].content, /can only read text messages/);
  const item = (await call("GET", "/admin/escalations")).json.items.find((e) => e.phone === "5559001" && e.status === "open");
  assert.ok(item, "waiting in Needs you");
  assert.match(item.reason, /Sent a photo/);
  assert.equal(llmCalls, 0, "no AI call for something it cannot read");
});

test("more media and other kinds don't spam the customer or the owner's list", async () => {
  await raw("5559001", { type: "audio", id: "w2", audio: { id: "m2" } });
  await raw("5559001", { type: "sticker", id: "w3", sticker: { id: "m3" } });
  assert.equal((await chat("5559001")).filter((m) => m.role === "assistant").length, 1, "still the one note");
  const items = (await call("GET", "/admin/escalations")).json.items.filter((e) => e.phone === "5559001" && e.status === "open");
  assert.equal(items.length, 1);
  assert.ok(items[0].count >= 3);
});

test("typed text still works for the same customer, and unknown message types are ignored quietly", async () => {
  await raw("5559001", { type: "text", id: "w4", text: { body: "ok, do you do beard trims?" } });
  assert.equal(llmCalls, 1);
  await raw("5559002", { type: "reaction", id: "w5", reaction: { emoji: "👍" } });
  assert.deepEqual(await chat("5559002"), [], "nothing is sent for types we don't recognise");
});

test("a blocked number gets no reply to a photo either, and nothing lands in Needs you", async () => {
  const blocked = await call("POST", "/admin/block", { phone: "5559003" });
  assert.equal(blocked.status, 200);
  await raw("5559003", { type: "image", id: "w6", image: { id: "m6" } });
  assert.deepEqual(await chat("5559003"), []);
  const items = (await call("GET", "/admin/escalations")).json.items.filter((e) => e.phone === "5559003");
  assert.equal(items.length, 0);
});
