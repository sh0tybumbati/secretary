// Real server + a fake AI: how typed reminder replies ("C", "X", "yes") interact with normal conversation.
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
async function msg(from, text) {
  await fetch(base + "/webhook", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ type: "text", from, text: { body: text } }] } }] }] }) });
  await new Promise((r) => setTimeout(r, 250));          // the webhook answers 200 first and works afterwards
}
const tomorrow = () => { const d = new Date(); d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
// A booked appointment tomorrow that has already been sent its reminder.
const reminded = (phone) => call("POST", "/admin/appointments", { customerName: "Jane Doe", phone, service: "Haircut", date: tomorrow(), time: "14:00", status: "booked", reminded24h: true });
const mine = async (phone) => (await call("GET", "/admin/appointments")).json.find((a) => a.phone === phone);

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "hisho-rem-"));
  const llmPort = await free();
  fake = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => (b += c));
    req.on("end", () => {
      if (!/models/.test(req.url)) llmCalls++;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ data: [{ id: "x" }], choices: [{ message: { role: "assistant", content: "Would you like me to book that?" } }] }));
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

test("a plain 'yes' right after a reminder confirms the appointment", async () => {
  await reminded("5557001");
  const before = llmCalls;
  await msg("5557001", "yes");
  assert.equal((await mine("5557001")).confirmedByCustomer, true);
  assert.equal(llmCalls, before, "the AI was not involved");
});

test("a 'yes' answering the assistant's question is not taken as a reminder confirmation", async () => {
  await reminded("5557002");
  await msg("5557002", "can I also book a beard trim friday at 3pm?");     // the assistant talks to them
  const before = llmCalls;
  await msg("5557002", "yes");
  assert.equal(llmCalls, before + 1, "the AI answered the 'yes'");
  assert.notEqual((await mine("5557002")).confirmedByCustomer, true, "the reminder was not confirmed by that 'yes'");
});

test("'C' still confirms even in the middle of a conversation (it can only mean the reminder)", async () => {
  await reminded("5557003");
  await msg("5557003", "hi there");
  await msg("5557003", "C");
  assert.equal((await mine("5557003")).confirmedByCustomer, true);
});

test("with owner approval switched on, replying X files a request instead of cancelling", async () => {
  await call("POST", "/admin/settings", { REQUIRE_APPROVAL: "true" });
  await reminded("5557004");
  await msg("5557004", "X");
  assert.equal((await mine("5557004")).status, "booked", "still booked until the owner agrees");
  const items = (await call("GET", "/admin/escalations")).json.items;
  assert.ok(items.some((e) => e.phone === "5557004" && e.approval && e.approval.kind === "cancel"), "an approval request is waiting");
  await call("POST", "/admin/settings", { REQUIRE_APPROVAL: "false" });
  await reminded("5557005");
  await msg("5557005", "X");
  assert.equal((await mine("5557005")).status, "cancelled", "without approval mode it cancels straight away");
});
