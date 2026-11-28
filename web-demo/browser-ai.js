// "Run real AI in your browser": an opt-in panel for the static demo. The visitor picks a Llama 3
// model; it is downloaded once (cached by the browser), runs on their GPU through WebGPU, and answers
// the demo chats in place of the scripted assistant. Nothing is sent to any server.
//
// It hands the in-page server a plain chat function as globalThis.__hishoBrowserLLM(messages, maxTokens);
// index.js then drives it with tagged tool calls (llm/transport-tagged.js). The WebLLM runtime
// (webllm.js, built next to this file) is loaded on demand.
(function () {
  "use strict";

  // Chosen by benchmark: Hisho's real prompt and tools, scripted booking / escalation chats (web-demo/bench/RESULTS.md).
  // Llama 3.1 8B booked and escalated correctly in 23 of 24 runs; Llama 3.2 3B in 18 of 24.
  // q4f16 needs the GPU's shader-f16 feature; q4f32 is the same weights with 32-bit maths for GPUs without it.
  const MODELS = [
    { key: "small", name: "Llama 3.2 · 3B", base: "Llama-3.2-3B-Instruct", download: "1.8 GB",
      blurb: "Faster and lighter. Fine for questions and prices, but it often fumbles bookings and changes. Pick the 8B model if your graphics card can take it." },
    { key: "large", name: "Llama 3.1 · 8B", base: "Llama-3.1-8B-Instruct", download: "4.5 GB",
      blurb: "Recommended. Reliably books, reschedules and hands over to a person. Needs a decent GPU (about 5 GB of graphics memory)." },
  ];
  const modelId = (m, f16) => `${m.base}-${f16 ? "q4f16_1" : "q4f32_1"}-MLC`;

  const $ = (sel, root = document) => root.querySelector(sel);
  const el = (tag, attrs = {}, html = "") => { const e = document.createElement(tag); Object.assign(e, attrs); e.innerHTML = html; return e; };

  let gpu = null;        // { ok, f16, why }
  let webllm = null;     // the loaded runtime
  let engine = null;     // the active MLCEngine
  let active = null;     // the model entry currently answering
  let busy = false;      // a download / load is in progress
  let queue = Promise.resolve();

  async function detectGpu() {
    if (gpu) return gpu;
    try {
      if (!navigator.gpu) return (gpu = { ok: false, why: "This browser doesn't offer WebGPU. Desktop Chrome or Edge works best." });
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) return (gpu = { ok: false, why: "No usable graphics adapter was found for WebGPU." });
      return (gpu = { ok: true, f16: adapter.features.has("shader-f16") });
    } catch (e) {
      return (gpu = { ok: false, why: "WebGPU isn't available here (" + (e.message || e) + ")." });
    }
  }

  async function runtime() {
    if (!webllm) webllm = await import("./webllm.js");
    return webllm;
  }

  // ── UI ─────────────────────────────────────────────────────────────────────
  const css = `
  #ai-btn.on { background: var(--green-solid); border-color: var(--green); color: #fff; }
  #ai-dlg { margin: auto; inset: 0; height: fit-content; border: 1px solid var(--border-bright); border-radius: 14px; background: var(--surface); color: var(--text); padding: 0; width: min(520px, calc(100vw - 32px)); font-family: var(--sans); box-shadow: 0 24px 80px rgba(0,0,0,.5); }
  #ai-dlg::backdrop { background: rgba(5,8,14,.6); }
  #ai-dlg .ai-in { padding: 22px 24px 20px; }
  #ai-dlg h3 { margin: 0 0 6px; font-size: 17px; }
  #ai-dlg p { margin: 0 0 12px; font-size: 13px; line-height: 1.5; color: var(--text-dim); }
  #ai-dlg .ai-opt { display: block; width: 100%; text-align: left; margin: 0 0 10px; padding: 12px 14px; border-radius: 10px; border: 1px solid var(--border); background: var(--raised); color: var(--text); font-family: var(--sans); cursor: pointer; }
  #ai-dlg .ai-opt:hover:not(:disabled) { border-color: var(--accent); }
  #ai-dlg .ai-opt:disabled { opacity: .5; cursor: not-allowed; }
  #ai-dlg .ai-opt.cur { border-color: var(--green); background: var(--green-glow); }
  #ai-dlg .ai-opt b { font-size: 14px; }
  #ai-dlg .ai-opt small { display: block; margin-top: 3px; font-size: 12px; line-height: 1.4; color: var(--text-muted); }
  #ai-dlg .ai-tag { float: right; font-size: 11px; color: var(--text-muted); }
  #ai-dlg .ai-tag.ok { color: var(--green); }
  #ai-dlg .ai-bar { height: 8px; border-radius: 99px; background: var(--raised); overflow: hidden; margin: 12px 0 6px; display: none; }
  #ai-dlg .ai-bar i { display: block; height: 100%; width: 0; background: var(--accent); transition: width .2s; }
  #ai-dlg .ai-msg { font-size: 12px; color: var(--text-muted); min-height: 16px; word-break: break-word; }
  #ai-dlg .ai-msg.err { color: var(--red); }
  #ai-dlg .ai-foot { display: flex; gap: 8px; justify-content: flex-end; margin-top: 14px; }
  #ai-dlg .ai-foot button { background: var(--raised); border: 1px solid var(--border-bright); color: var(--text); border-radius: 8px; padding: 7px 14px; font-size: 12px; font-family: var(--sans); cursor: pointer; }
  `;

  const btn = el("button", { id: "ai-btn", title: "Run a real AI model on your own device" }, "🧠 Real AI");
  const dlg = el("dialog", { id: "ai-dlg" }, `
    <div class="ai-in">
      <h3>Run real AI in your browser</h3>
      <p>The demo assistant is scripted. You can instead download a language model that runs on <b>your own graphics card</b> through WebGPU. It's saved in your browser so you only download it once, and nothing you type leaves your device.</p>
      <div id="ai-opts"></div>
      <div class="ai-bar"><i></i></div>
      <div class="ai-msg" id="ai-msg"></div>
      <div class="ai-foot"><button id="ai-off" style="display:none">Back to scripted assistant</button><button id="ai-close">Close</button></div>
    </div>`);

  function setMsg(text, err) { const m = $("#ai-msg", dlg); m.textContent = text || ""; m.className = "ai-msg" + (err ? " err" : ""); }
  function setBar(frac) {
    const bar = $(".ai-bar", dlg);
    bar.style.display = frac == null ? "none" : "block";
    if (frac != null) $("i", bar).style.width = Math.round(Math.max(0, Math.min(1, frac)) * 100) + "%";
  }

  async function render() {
    const g = await detectGpu();
    const box = $("#ai-opts", dlg);
    box.innerHTML = "";
    if (!g.ok) { setMsg(g.why, true); return; }
    const lib = await runtime().catch(() => null);
    for (const m of MODELS) {
      const id = modelId(m, g.f16);
      let cached = false;
      try { cached = lib ? await lib.hasModelInCache(id) : false; } catch (_) {}
      const isCur = active === m && engine;
      const b = el("button", { className: "ai-opt" + (isCur ? " cur" : ""), disabled: busy },
        `<span class="ai-tag ${cached || isCur ? "ok" : ""}">${isCur ? "● running" : cached ? "✓ downloaded" : m.download + " download"}</span><b>${m.name}</b><small>${m.blurb}</small>`);
      b.onclick = () => load(m, id);
      box.appendChild(b);
    }
    $("#ai-off", dlg).style.display = engine ? "" : "none";
  }

  async function load(m, id) {
    if (busy) return;
    busy = true; setBar(0); setMsg("Starting…"); await render();
    try {
      const lib = await runtime();
      if (engine) { try { await engine.unload(); } catch (_) {} engine = null; active = null; globalThis.__hishoBrowserLLM = undefined; }
      const next = await lib.CreateMLCEngine(id, {
        initProgressCallback: (p) => { setBar(p.progress); setMsg(p.text); },
      });
      engine = next; active = m;
      globalThis.__hishoBrowserLLM = chat;
      try { sessionStorage.setItem("hisho-ai", m.key); } catch (_) {}
      btn.classList.add("on"); btn.textContent = "🧠 " + m.name;
      const note = $("#demo-note"); if (note) note.textContent = " · chats are answered by " + m.name + " running on your device";
      setBar(null); setMsg("Ready. Try the assistant in Preview chat.");
    } catch (e) {
      setBar(null);
      setMsg("Couldn't load " + m.name + ": " + (e && e.message ? e.message : e) + ". The scripted assistant is still active.", true);
    }
    busy = false; await render();
  }

  // One request at a time: the GPU engine can't interleave chats.
  function chat(messages, maxTokens) {
    const run = queue.then(async () => {
      if (!engine) throw new Error("The in-browser AI isn't loaded.");
      try {
        const r = await engine.chat.completions.create({ messages, temperature: 0.4, max_tokens: maxTokens || 600, stream: false });
        globalThis.__hishoLLMStats = r.usage;   // token counts and speeds, for benchmarking
        return String(r.choices[0].message.content || "").trim();
      } catch (e) {
        if (/Device was lost|already been disposed|mapAsync|not loaded/i.test(String((e && e.message) || e))) await crashed();
        throw e;
      }
    });
    queue = run.catch(() => {});
    return run;
  }

  // The GPU gave up mid-answer (some GPUs and drivers can't take Hisho's long prompt). The engine is gone,
  // so say so and hand the chat back to the scripted assistant instead of failing every message after.
  async function crashed() {
    const name = active ? active.name : "the model";
    const hint = active && active.key === "large" ? " The smaller model may cope better." : "";
    await off(true);
    setMsg(name + " made your graphics card stop responding, so the scripted assistant is back. This can happen on some GPUs and drivers." + hint, true);
    if (!dlg.open) dlg.showModal();
  }

  async function off(silent) {
    globalThis.__hishoBrowserLLM = undefined;
    try { if (engine) await engine.unload(); } catch (_) {}
    engine = null; active = null;
    try { sessionStorage.removeItem("hisho-ai"); } catch (_) {}
    btn.classList.remove("on"); btn.textContent = "🧠 Real AI";
    const note = $("#demo-note"); if (note) note.textContent = " · the demo assistant is scripted";
    if (!silent) setMsg("Back to the scripted assistant.");
    await render();
  }

  // "Reset demo" reloads the page: quietly bring back a model the visitor already chose (it's cached, so this is quick).
  async function resume() {
    let key = null;
    try { key = sessionStorage.getItem("hisho-ai"); } catch (_) {}
    const m = MODELS.find((x) => x.key === key);
    if (!m) return;
    const g = await detectGpu();
    if (!g.ok) return;
    const id = modelId(m, g.f16);
    try { if (!(await (await runtime()).hasModelInCache(id))) return; } catch (_) { return; }
    btn.textContent = "🧠 loading " + m.name + "…";
    await load(m, id);
    if (!engine) btn.textContent = "🧠 Real AI";
  }

  function init() {
    const bar = $("#demo-bar");
    if (!bar) return;
    document.head.appendChild(el("style", {}, css));
    document.body.appendChild(dlg);
    bar.insertBefore(btn, bar.querySelector("button"));
    btn.onclick = () => { if (!busy) { setMsg(""); setBar(null); } render(); if (!dlg.open) dlg.showModal(); };
    $("#ai-close", dlg).onclick = () => dlg.close();
    $("#ai-off", dlg).onclick = off;
    resume();
    dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
