const { test } = require("node:test");
const assert = require("node:assert");
const { execFileSync } = require("child_process");
const fs = require("fs"), path = require("path");

const OUT = path.join(__dirname, "..", "site", "demo");

test("static demo builds: snapshot, recorded replies, relative assets, shim wired first", () => {
  execFileSync("node", [path.join(__dirname, "..", "scripts", "build-static-demo.js")], { stdio: "pipe" });
  const html = fs.readFileSync(path.join(OUT, "index.html"), "utf8");
  assert.match(html, /<head>\s*<script src="static-shim\.js"><\/script>/);
  assert.doesNotMatch(html, /(src|href)="\/(fuzzy|i18n|i18n-ja)\.js"|href="\/icon\.png"/, "assets must be relative to work under a sub-path");
  const { snapshot, replies } = JSON.parse(fs.readFileSync(path.join(OUT, "snapshot.json"), "utf8"));
  for (const p of ["/demo/info", "/admin/escalations", "/admin/appointments", "/admin/schedule"]) assert.ok(snapshot[p], p);
  assert.equal(snapshot["/demo/info"].demo, true);
  assert.ok(Object.keys(replies.simulate).length >= 5 && Object.keys(replies.chat).length >= 3);
  assert.match(replies.simulate["how much is a color?"].reply, /Color/);
});

test("the shim answers reads from the snapshot, replays recorded chat, refuses writes", async () => {
  const snap = { snapshot: { "/admin/kb": { kb: "x" } }, replies: { simulate: { hi: { reply: "hello", escalated: false } }, chat: {} } };
  const calls = [];
  const win = { fetch: async (u) => { calls.push(u); return { json: async () => snap }; } };
  const doc = { addEventListener() {}, getElementById() { return null; } };
  const loc = { href: "http://x/secretary/demo/", origin: "http://x", reload() {} };
  new Function("window", "document", "location", "URL", "Response", fs.readFileSync(path.join(__dirname, "..", "public", "static-shim.js"), "utf8"))(
    win, doc, loc, URL, class { constructor(b, i) { this.b = b; this.status = (i && i.status) || 200; } async json() { return JSON.parse(this.b); } });
  assert.deepEqual(await (await win.fetch("/admin/kb")).json(), { kb: "x" });
  assert.equal((await (await win.fetch("/admin/simulate", { method: "POST", body: JSON.stringify({ message: "Hi" }) })).json()).reply, "hello");
  assert.match((await (await win.fetch("/admin/simulate", { method: "POST", body: JSON.stringify({ message: "zzz" }) })).json()).reply, /static preview/);
  const w = await win.fetch("/admin/settings", { method: "POST", body: "{}" });
  assert.equal(w.status, 403);
  assert.equal((await win.fetch("/admin/nope")).status, 404);
  assert.deepEqual(calls, ["snapshot.json"], "only the snapshot is ever fetched for real");
});
