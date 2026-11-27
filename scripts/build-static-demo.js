#!/usr/bin/env node
// Builds a server-less copy of the demo into site/demo/ so it can live on GitHub Pages.
//   node scripts/build-static-demo.js
// How: boots the real demo server (scripted assistant, sample salon), snapshots everything the admin UI reads
// (GET endpoints), records the real assistant's replies to the suggested prompts, and writes them next to a copy of
// the admin UI plus a tiny fetch shim (public/static-shim.js) that answers from the snapshot. Changes aren't saved.
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path"), http = require("http");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "site", "demo");
const PORT = 48900 + Math.floor(Math.random() * 90);

const GETS = ["/demo/info", "/health", "/admin/setup", "/admin/escalations", "/admin/takeovers", "/admin/logs", "/admin/kb", "/admin/kb/pending",
  "/admin/appointments", "/admin/accounts", "/admin/payments", "/admin/feedback", "/admin/analytics", "/admin/bentos", "/admin/bentos/suggestions",
  "/admin/schedule", "/admin/settings", "/admin/safety", "/admin/models", "/admin/instructions", "/admin/ical", "/admin/busy", "/admin/backups",
  "/admin/digest/preview", "/admin/update", "/admin/preview/owner-messages?after="];
const CUSTOMER_PROMPTS = ["Hi!", "I'd like to book a haircut", "How much is a color?", "What's your cancellation policy?", "Do you sell gift cards?", "I was charged twice and I'm unhappy"];
const BOSS_PROMPTS = ["Track my cancellations", "What couldn't you answer this week?", "We're closed Dec 24 to 26", "Show my schedule"];

function req(method, p, { cookie, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request({ host: "127.0.0.1", port: PORT, path: p, method, headers: { ...(cookie ? { cookie } : {}), ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}) } }, (res) => {
      let t = ""; res.on("data", (c) => (t += c)); res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text: t }));
    });
    r.on("error", reject); if (data) r.write(data); r.end();
  });
}
const cookieOf = (res) => (res.headers["set-cookie"] || []).map((c) => c.split(";")[0]).join("; ");
const json = (r) => { try { return JSON.parse(r.text); } catch { return null; } };

(async () => {
  const srv = spawn("node", ["index.js"], { cwd: ROOT, env: { ...process.env, DEMO_MODE: "true", PORT: String(PORT), DEMO_LLM: "scripted" }, stdio: "ignore" });
  try {
    for (let i = 0; i < 50; i++) { try { if ((await req("GET", "/health")).status === 200) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }

    // Fresh sandbox for the page data (the pristine sample salon).
    const first = await req("GET", "/demo/info"); const cookie = cookieOf(first);
    const snapshot = {};
    for (const p of GETS) { const r = await req("GET", p, { cookie }); if (r.status === 200) snapshot[p] = json(r); }

    // Real scripted-assistant replies, each from its own fresh sandbox so they match the pristine data.
    const replies = { simulate: {}, chat: {} };
    for (const [kind, url, list] of [["simulate", "/admin/simulate", CUSTOMER_PROMPTS], ["chat", "/admin/chat", BOSS_PROMPTS]]) {
      for (const message of list) {
        const c = cookieOf(await req("GET", "/demo/info"));
        const r = await req("POST", url, { cookie: c, body: { message } });
        if (r.status === 200) replies[kind][message.toLowerCase()] = json(r);
      }
    }

    // Banner: no server here, so say so and point "Download" at the project instead of a backup endpoint.
    snapshot["/demo/info"] = { ...snapshot["/demo/info"], assistant: "static", ctaUrl: "../", downloadUrl: "https://github.com/Sh0tybumbati/secretary" };
    fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
    let html = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8");
    html = html.replace(/(src|href)="\/(fuzzy\.js|i18n\.js|i18n-ja\.js|icon\.png)"/g, '$1="$2"');   // relative, so it works under a sub-path
    html = html.replace("<head>", '<head>\n<script src="static-shim.js"></script>');
    fs.writeFileSync(path.join(OUT, "index.html"), html);
    for (const f of ["fuzzy.js", "i18n.js", "i18n-ja.js", "icon.png", "static-shim.js"]) fs.copyFileSync(path.join(ROOT, "public", f), path.join(OUT, f));
    fs.writeFileSync(path.join(OUT, "snapshot.json"), JSON.stringify({ builtAt: new Date().toISOString(), snapshot, replies }));
    console.log(`static demo → site/demo  (${Object.keys(snapshot).length} endpoints, ${Object.keys(replies.simulate).length + Object.keys(replies.chat).length} recorded replies)`);
  } finally { srv.kill(); }
})().catch((e) => { console.error(e); process.exit(1); });
