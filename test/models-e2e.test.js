// Real server: the settings page asks /admin/models about a provider that has not been saved yet.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { spawn } = require("node:child_process");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");

let proc, base, dir, fake;
const out = [];
const free = () => new Promise((r, j) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); s.on("error", j); });
const post = async (body) => (await fetch(base + "/admin/models", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "hisho-models-"));
  const llmPort = await free();
  fake = http.createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/api/ps") { res.statusCode = 404; return res.end("{}"); }
    res.end(JSON.stringify({ data: [{ id: "qwen3:8b" }, { id: "llama3.1:8b" }] }));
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

test("the saved local server's models are listed with GET and with POST", async () => {
  const a = await (await fetch(base + "/admin/models")).json();
  assert.deepStrictEqual(a.models, ["qwen3:8b", "llama3.1:8b"]);
  assert.deepStrictEqual((await post({})).models, ["qwen3:8b", "llama3.1:8b"]);
});

test("a cloud provider picked but not saved yet, without a key, says what is missing", async () => {
  for (const provider of ["anthropic", "openai", "groq", "gemini", "nvidia"]) {
    const r = await post({ provider });
    assert.deepStrictEqual(r.models, []);
    assert.match(r.error, /API key first/, provider);
  }
});

test("an unknown provider is a message, not a crash", async () => {
  assert.match((await post({ provider: "nope" })).error, /Unknown/);
});
