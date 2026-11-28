// Real server (normal mode) + a fake AI server that counts how often it is called.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { spawn } = require("node:child_process");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");

let proc, base, dir, fake, llmCalls = 0, lastUserText = "";
const out = [];
const free = () => new Promise((r, j) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); s.on("error", j); });
async function call(method, url, body) {
  const res = await fetch(base + url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch (_) {}
  return { status: res.status, json, text };
}
// A WhatsApp-style webhook delivery from `from`.
async function msg(from, text) {
  await fetch(base + "/webhook", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ type: "text", from, text: { body: text } }] } }] }] }) });
  await new Promise((r) => setTimeout(r, 120));          // the webhook answers 200 first and works afterwards
}
const waitFor = async (fn, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 50)); } return false; };

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "hisho-safety-"));
  const llmPort = await free();
  fake = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => (b += c));
    req.on("end", () => {
      if (!/models/.test(req.url)) { llmCalls++; try { const m = JSON.parse(b).messages || []; lastUserText = [...m].reverse().find((x) => x.role === "user")?.content || ""; } catch (_) {} }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ data: [{ id: "x" }], choices: [{ message: { role: "assistant", content: "Hello! How can I help?" } }] }));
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

test("normal customers are answered by the AI", async () => {
  await call("POST", "/admin/settings", { SAFETY_RATE_MAX: "4", SAFETY_RATE_WINDOW_MIN: "5", SAFETY_MAX_CHARS: "200" });
  const before = llmCalls;
  await msg("5550001", "Hi, what time do you open?");
  assert.equal(llmCalls, before + 1);
  assert.equal((await call("GET", "/admin/safety")).json.config.maxMessages, 4);
});

test("a burst is throttled: the AI stops being called, the owner sees it in Needs you, later messages are ignored quietly", async () => {
  const base0 = llmCalls;
  for (let i = 1; i <= 4; i++) await msg("5550002", "question number " + i);
  assert.equal(llmCalls, base0 + 4, "four messages fit the limit");
  await msg("5550002", "question number 5");                     // crosses it
  await msg("5550002", "question number 6");                     // while cooling down
  await msg("5550002", "question number 7");
  assert.equal(llmCalls, base0 + 4, "no AI call for anything beyond the limit");
  const inbox = (await call("GET", "/admin/escalations")).json;
  const item = inbox.items.find((e) => e.phone === "5550002" && e.status === "open");
  assert.ok(item, "an item is waiting in Needs you");
  assert.match(item.reason, /Rate limited — more than 4 messages in 5 min/);
  assert.equal(item.count, 1, "the cooling-down messages did not pile onto the item");
  const logs = (await call("GET", "/admin/logs")).json;
  assert.equal(logs.filter((l) => l.phone === "5550002" && l.throttled).length, 1, "one throttle notice");
  assert.ok(logs.filter((l) => l.type === "message-dropped").length >= 2);
  const st = (await call("GET", "/admin/safety")).json.stats;
  assert.ok(st.throttled >= 1 && st.dropped >= 2);
  // other customers are unaffected
  const b = llmCalls; await msg("5550003", "hello there"); assert.equal(llmCalls, b + 1);
});

test("repeating the same text is flood even at low volume", async () => {
  const b = llmCalls;
  for (let i = 0; i < 6; i++) await msg("5550004", "BUY CHEAP STUFF NOW!!!");
  assert.equal(llmCalls, b + 3, "the 4th identical message trips the limit");
  assert.match((await call("GET", "/admin/escalations")).json.items.find((e) => e.phone === "5550004").reason, /repeating the same message/);
});

test("very long messages are shortened before the AI sees them", async () => {
  await msg("5550005", "x".repeat(900));
  assert.ok(lastUserText.length < 260, `AI received ${lastUserText.length} chars`);
  assert.match(lastUserText, /message shortened/);
});

test("blocking: ignored entirely (no AI, no log), clears their waiting item, and can be undone", async () => {
  assert.equal((await call("POST", "/admin/block", {})).status, 400);
  assert.equal((await call("POST", "/admin/block", { phone: "__preview__" })).status, 400);
  const r = await call("POST", "/admin/block", { phone: "5550002", reason: "spam" });
  assert.equal(r.status, 200);
  const waiting = (await call("GET", "/admin/escalations")).json.items.filter((e) => e.phone === "5550002" && e.status === "open");
  assert.equal(waiting.length, 0, "nothing left waiting from a blocked number");
  const b = llmCalls, logsBefore = (await call("GET", "/admin/logs")).json.length;
  await msg("5550002", "hello? please answer");
  assert.equal(llmCalls, b);
  assert.equal((await call("GET", "/admin/logs")).json.length, logsBefore, "a blocked number leaves no trace in the feed");
  assert.ok((await call("GET", "/admin/safety")).json.stats.blocked >= 1);
  assert.equal((await call("GET", "/admin/safety")).json.blocked[0].phone, "5550002");
  assert.equal((await call("DELETE", "/admin/block/5550002")).status, 200);
  assert.equal((await call("DELETE", "/admin/block/5550002")).status, 404);
  // (unblocked numbers work again once their cooldown has passed; here a fresh number proves the path is open)
  const c = llmCalls; await msg("5550006", "hi"); assert.equal(c + 1, llmCalls);
});

test("daily AI budget: once used up, customers get a 'we're busy' note, the AI isn't called, and it appears in Needs you", async () => {
  const used = (await call("GET", "/admin/safety")).json.stats.repliesToday;
  await call("POST", "/admin/settings", { SAFETY_DAILY_CAP: String(used + 1) });
  const b = llmCalls;
  await msg("5550007", "one more please");                        // the last one in the budget
  assert.equal(llmCalls, b + 1);
  await msg("5550008", "and another");                            // over budget
  assert.equal(llmCalls, b + 1, "no AI call once the cap is reached");
  const item = (await call("GET", "/admin/escalations")).json.items.find((e) => e.phone === "5550008");
  assert.match(item.reason, /daily limit of \d+ AI replies reached/);
  const logs = (await call("GET", "/admin/logs")).json.filter((l) => l.phone === "5550008");
  assert.match(logs[0].reply, /very busy/);
  await call("POST", "/admin/settings", { SAFETY_DAILY_CAP: "0" });   // unlimited again
  const c = llmCalls; await msg("5550009", "back to normal"); assert.equal(llmCalls, c + 1);
});

test("with safety switched off nothing is throttled", async () => {
  await call("POST", "/admin/settings", { SAFETY_ENABLED: "false" });
  const b = llmCalls;
  for (let i = 0; i < 8; i++) await msg("5550010", "same message");
  assert.equal(llmCalls, b + 8);
  await call("POST", "/admin/settings", { SAFETY_ENABLED: "true" });
});

test("the server stayed healthy", () => {
  assert.doesNotMatch(out.join(""), /ReferenceError|TypeError|Unhandled/);
});
