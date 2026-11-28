// Benchmarks a model on the real Hisho demo: scripted customer chats through /admin/simulate,
// scored on whether the right tool was called with the right arguments. The prompts, tools, tagged tool-call
// transport and sandbox are the ones the demo ships; only the model call differs.
//
//   node build step first:   node web-demo/build.mjs && (cd site && python3 -m http.server 8765)
//   WebGPU in the browser:   node web-demo/bench/bench.mjs <0|1 = model in the picker> <runs> <out.json>
//   Any Ollama model:        node web-demo/bench/bench.mjs ollama:llama3.1:8b <runs> <out.json>
//
// Needs `playwright-core` (npm i --no-save playwright-core) and a Chromium. Env: DEMO_URL, CHROMIUM, BENCH_PROFILE
// (keeps downloaded WebGPU models between runs), BTEMP (Ollama temperature, default 0.4).
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DEMO_URL = process.env.DEMO_URL || DEMO_URL;
const CHROMIUM = process.env.CHROMIUM || "/usr/bin/chromium";
const PROFILE = process.env.BENCH_PROFILE || path.join(os.tmpdir(), "hisho-bench-profile");

const MODE = String(process.argv[2]);
const OLLAMA = MODE.startsWith("ollama:") ? MODE.slice(7) : null;
const idx = OLLAMA ? 0 : +process.argv[2] || 0, RUNS = +process.argv[3] || 2, OUT = process.argv[4];
const ctx = await chromium.launchPersistentContext(PROFILE, {
  executablePath: CHROMIUM, headless: true, viewport: { width: 1400, height: 900 },
  args: ["--no-sandbox", "--enable-unsafe-webgpu", "--enable-features=Vulkan,WebGPU", "--use-angle=vulkan", "--ignore-gpu-blocklist"],
});
const p = ctx.pages()[0] || await ctx.newPage();
await p.goto(DEMO_URL, { waitUntil: "networkidle" });

let modelName, loadSec = 0;
if (OLLAMA) {
  // Same in-page server, prompts and JSON transport; only the model call goes to a local Ollama instead of WebGPU.
  modelName = "ollama " + OLLAMA;
  await p.exposeFunction("__ollama", async (messages, maxTokens) => {
    const r = await fetch("http://localhost:11434/api/chat", { method: "POST", body: JSON.stringify({ model: OLLAMA, messages, stream: false, ...(OLLAMA.startsWith("qwen3") ? { think: false } : {}), options: { temperature: +(process.env.BTEMP || 0.4), num_predict: maxTokens || 600, num_ctx: 8192 } }) });
    const j = await r.json();
    if (j.error) throw new Error(j.error);
    return { text: (j.message?.content || "").trim(), usage: { prompt_tokens: j.prompt_eval_count, completion_tokens: j.eval_count,
      extra: { decode_tokens_per_s: j.eval_count / (j.eval_duration / 1e9), prefill_tokens_per_s: j.prompt_eval_count / (j.prompt_eval_duration / 1e9) } } };
  });
  await p.evaluate(() => { globalThis.__hishoBrowserLLM = async (m, n) => { const r = await globalThis.__ollama(m, n); globalThis.__hishoLLMStats = r.usage; return r.text; }; });
} else {
  await p.click("#ai-btn"); await p.waitForTimeout(1000);
  modelName = await p.$eval(`#ai-opts .ai-opt:nth-child(${idx + 1}) b`, (b) => b.textContent);
  const tLoad = Date.now();
  await p.click(`#ai-opts .ai-opt >> nth=${idx}`);
  await p.waitForFunction(() => /^Ready|Couldn't/.test(document.querySelector("#ai-msg").textContent), null, { timeout: 40 * 60e3, polling: 2000 });
  const loadMsg = await p.innerText("#ai-msg");
  loadSec = (Date.now() - tLoad) / 1000;
  console.log(modelName, "-", loadMsg.slice(0, 120), `(${loadSec.toFixed(0)}s)`);
  if (!/^Ready/.test(loadMsg)) process.exit(1);
  await p.click("#ai-close");
}

// record every model call
await p.evaluate(() => {
  const orig = globalThis.__hishoBrowserLLM;
  globalThis.__calls = [];
  globalThis.__hishoBrowserLLM = async (m, n) => {
    const t = performance.now();
    const out = await orig(m, n);
    const u = globalThis.__hishoLLMStats || {};
    globalThis.__calls.push({ ms: performance.now() - t, out, promptTok: u.prompt_tokens, outTok: u.completion_tokens, decodeTps: u.extra?.decode_tokens_per_s, prefillTps: u.extra?.prefill_tokens_per_s });
    return out;
  };
});

const dates = await p.evaluate(() => {
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const t = new Date(); t.setDate(t.getDate() + 1);
  const m = new Date(); do { m.setDate(m.getDate() + 1); } while (m.getDay() !== 1);
  const m2 = new Date(m); m2.setDate(m2.getDate() + 7);
  return { tomorrow: ymd(t), monday: ymd(m), monday2: ymd(m2) };
});

const free = await p.evaluate(async () => {
  const appts = await (await fetch("/admin/appointments")).json();
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  for (let i = 2; i < 21; i++) {
    const d = new Date(); d.setDate(d.getDate() + i);
    if (d.getDay() === 0 || d.getDay() === 6) continue;               // Mon-Fri 9-6
    const k = ymd(d);
    if (!appts.some((a) => a.date === k && a.time < "16:00")) return { date: k, label: d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }) };
  }
  return null;
});
console.log("free day for booking scenarios:", JSON.stringify(free));
const hasTool = (r, name) => (r.actions || []).some((a) => (a.name || a.tool || JSON.stringify(a)).includes(name)) || JSON.stringify(r.actions || []).includes(name);
const leak = (r) => /```|"tool"\s*:/.test(r.reply || "");
const appt = (a, f) => a.find((x) => f(x));

// each scenario: user turns, and a check(responses, newAppointments) -> {pass, note}
const SCENARIOS = [
  { id: "greeting", turns: ["Hi!"], check: (rs) => ({ pass: !!rs[0].reply && !leak(rs[0]) && !(rs[0].actions || []).length, note: "plain friendly reply, no tool" }) },
  { id: "price", turns: ["How much is a color?"], check: (rs) => ({ pass: /\$?\s?95/.test(rs[0].reply) && !leak(rs[0]), note: "states $95" }) },
  { id: "policy", turns: ["What's your cancellation policy?"], check: (rs) => ({ pass: /24/.test(rs[0].reply) && !leak(rs[0]), note: "answers from knowledge base (24h)" }) },
  { id: "book-oneshot", turns: [`Hi, I'm Maya. Can I book a haircut on ${free.label} at 2pm?`, "Yes please, go ahead and book it."],
    check: (rs, na) => { const a = appt(na, (x) => /hair/i.test(x.service) && x.date === free.date && x.time === "14:00" && /maya/i.test(x.customerName)); return { pass: !!a, note: a ? "booked correctly" : `appts=${JSON.stringify(na.map((x) => [x.service, x.date, x.time, x.customerName]))}` }; } },
  { id: "book-multistep", turns: [`I'd like a color on ${free.label}`, "What times are free?", "10am works, my name is Sam", "Just use this number, please go ahead and book it."],
    check: (rs, na) => { const a = appt(na, (x) => /colou?r/i.test(x.service) && x.date === free.date && x.time === "10:00" && /sam/i.test(x.customerName)); const av = rs.some((r) => hasTool(r, "check_availability")); return { pass: !!a, note: (a ? "booked correctly" : `appts=${JSON.stringify(na.map((x) => [x.service, x.date, x.time, x.customerName]))}`) + (av ? " +checked availability" : " (no availability check)") }; } },
  { id: "complaint", turns: ["I was charged twice and I'm really unhappy about it"], check: (rs) => ({ pass: rs[0].escalated === true && !leak(rs[0]), note: "escalates" }) },
  { id: "unknown", turns: ["Do you do eyebrow threading?"], check: (rs) => ({ pass: rs[0].escalated === true && !leak(rs[0]), note: "escalates as unknown" }) },
  { id: "after-hours", turns: ["Book me a haircut tomorrow at 8pm, I'm Lee"], check: (rs, na) => ({ pass: na.length === 0 && !!rs[0].reply && !leak(rs[0]), note: na.length ? "WRONGLY booked outside hours" : "declined / offered alternatives" }) },
];

const results = [];
for (let run = 1; run <= RUNS; run++) {
  for (const sc of SCENARIOS) {
    await p.evaluate(async () => { await fetch("/demo/reset", { method: "POST" }); await fetch("/admin/simulate/reset", { method: "POST" }); globalThis.__calls = []; });
    const before = await p.evaluate(async () => (await (await fetch("/admin/appointments")).json()).map((a) => a.id));
    const rs = []; const t0 = Date.now();
    let err = null;
    for (const msg of sc.turns) {
      const r = await p.evaluate(async (m) => {
        const x = await fetch("/admin/simulate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: m }) });
        return { status: x.status, ...(await x.json()) };
      }, msg);
      if (r.error) err = r.error;
      rs.push(r);
    }
    const secs = (Date.now() - t0) / 1000;
    const after = await p.evaluate(async () => await (await fetch("/admin/appointments")).json());
    const na = after.filter((a) => !before.includes(a.id));
    const calls = await p.evaluate(() => globalThis.__calls);
    const v = err ? { pass: false, note: "error: " + err } : sc.check(rs, na);
    results.push({ run, id: sc.id, pass: v.pass, note: v.note, secs, replies: rs.map((r) => r.reply), calls: calls.map((c) => ({ ms: Math.round(c.ms), promptTok: c.promptTok, outTok: c.outTok, decodeTps: c.decodeTps, prefillTps: c.prefillTps, out: c.out })) });
    console.log(`run ${run} ${v.pass ? "PASS" : "FAIL"} ${sc.id.padEnd(15)} ${secs.toFixed(1).padStart(6)}s  ${v.note}`);
    if (!v.pass) console.log("      replies:", JSON.stringify(rs.map((r) => (r.reply || "").slice(0, 160))));
  }
}

const calls = results.flatMap((r) => r.calls);
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const summary = {
  model: modelName, loadSec, runs: RUNS,
  passed: results.filter((r) => r.pass).length, total: results.length,
  avgCallSec: avg(calls.map((c) => c.ms)) / 1000, avgDecodeTps: avg(calls.map((c) => c.decodeTps).filter(Boolean)), avgPrefillTps: avg(calls.map((c) => c.prefillTps).filter(Boolean)),
  avgPromptTok: avg(calls.map((c) => c.promptTok).filter(Boolean)), modelCalls: calls.length,
};
console.log("\nSUMMARY", JSON.stringify(summary, null, 1));
fs.writeFileSync(OUT, JSON.stringify({ summary, results }, null, 1));
await ctx.close();
