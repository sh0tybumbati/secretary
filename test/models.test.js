const test = require("node:test");
const assert = require("node:assert");
const { listModels, modelFor } = require("../llm/models");

// A fake HTTP get that answers by URL and records what it was asked.
function fake(routes) {
  const calls = [];
  const get = async (url, config = {}) => {
    calls.push({ url, config });
    const hit = Object.keys(routes).find((k) => url.startsWith(k));
    if (!hit) throw Object.assign(new Error("connect ECONNREFUSED"), {});
    const r = routes[hit];
    if (r instanceof Error) throw r;
    return { data: typeof r === "function" ? r(url, config) : r };
  };
  return { get, calls };
}
const http = (status, data) => Object.assign(new Error(`Request failed with status code ${status}`), { response: { status, data } });

test("Anthropic: lists models in the order the service gives (newest first), sending the key as a header", async () => {
  const f = fake({ "https://api.anthropic.com/v1/models": { data: [{ id: "claude-haiku-5-5" }, { id: "claude-sonnet-5-5" }, { id: "claude-haiku-5-5" }] } });
  const r = await listModels({ provider: "anthropic", key: "  sk-ant-1 ", get: f.get });
  assert.deepStrictEqual(r.models, ["claude-haiku-5-5", "claude-sonnet-5-5"]);
  assert.strictEqual(f.calls[0].config.headers["x-api-key"], "sk-ant-1");
  assert.ok(f.calls[0].config.headers["anthropic-version"]);
  assert.ok(!/sk-ant/.test(f.calls[0].url), "the key is never in the URL");
});

test("OpenAI: only chat models, sorted; embeddings, speech and image models are left out", async () => {
  const f = fake({ "https://api.openai.com/v1/models": { data: ["gpt-4o", "text-embedding-3-small", "whisper-1", "gpt-4o-mini", "dall-e-3", "o3-mini", "tts-1", "gpt-4o-realtime-preview", "gpt-4o-mini-transcribe", "davinci-002"].map((id) => ({ id })) } });
  const r = await listModels({ provider: "openai", key: "k", get: f.get });
  assert.deepStrictEqual(r.models, ["gpt-4o", "gpt-4o-mini", "o3-mini"]);
  assert.strictEqual(f.calls[0].config.headers.Authorization, "Bearer k");
});

test("Groq: drops inactive and non-chat models", async () => {
  const f = fake({ "https://api.groq.com/openai/v1/models": { data: [{ id: "llama-3.3-70b-versatile", active: true }, { id: "whisper-large-v3" }, { id: "old-model", active: false }, { id: "llama-guard-4-12b" }, { id: "gemma2-9b-it" }] } });
  const r = await listModels({ provider: "groq", key: "k", get: f.get });
  assert.deepStrictEqual(r.models, ["gemma2-9b-it", "llama-3.3-70b-versatile"]);
});

test("Gemini: only models that can generate text, names without the models/ prefix, and it follows pages", async () => {
  const f = fake({ "https://generativelanguage.googleapis.com/v1beta/models": (url, c) => c.params.pageToken
    ? { models: [{ name: "models/gemini-2.5-pro", supportedGenerationMethods: ["generateContent"] }] }
    : { models: [{ name: "models/gemini-2.0-flash", supportedGenerationMethods: ["generateContent", "countTokens"] }, { name: "models/text-embedding-004", supportedGenerationMethods: ["embedContent"] }], nextPageToken: "p2" } });
  const r = await listModels({ provider: "gemini", key: "k", get: f.get });
  assert.deepStrictEqual(r.models, ["gemini-2.0-flash", "gemini-2.5-pro"]);
  assert.strictEqual(f.calls.length, 2);
  assert.strictEqual(f.calls[0].config.headers["x-goog-api-key"], "k");
});

test("NVIDIA: the live catalog, sorted", async () => {
  const f = fake({ "https://integrate.api.nvidia.com/v1/models": { data: [{ id: "meta/llama-3.3-70b-instruct" }, { id: "google/gemma-3-12b-it" }] } });
  assert.deepStrictEqual((await listModels({ provider: "nvidia", key: "k", get: f.get })).models, ["google/gemma-3-12b-it", "meta/llama-3.3-70b-instruct"]);
});

test("a local server: loaded models first (Ollama), otherwise everything installed", async () => {
  const running = fake({ "http://box:11434/api/ps": { models: [{ name: "llama3.1:8b" }] } });
  const a = await listModels({ provider: "local", url: "http://box:11434/", get: running.get });
  assert.deepStrictEqual([a.models, a.source], [["llama3.1:8b"], "running"]);
  const lmstudio = fake({ "http://localhost:1234/v1/models": { data: [{ id: "qwen3-8b" }, { id: "gemma-3" }] } }); // no /api/ps → falls through
  const b = await listModels({ provider: "local", get: lmstudio.get });
  assert.deepStrictEqual([b.models, b.source], [["qwen3-8b", "gemma-3"], "installed"]);
});

test("a missing key is explained without calling the service", async () => {
  const f = fake({});
  for (const [provider, name] of [["anthropic", "Anthropic"], ["openai", "OpenAI"], ["groq", "Groq"], ["gemini", "Gemini"], ["nvidia", "NVIDIA"]]) {
    const r = await listModels({ provider, key: "  ", get: f.get });
    assert.deepStrictEqual(r.models, []);
    assert.match(r.error, new RegExp(`Enter your ${name} API key`));
  }
  assert.strictEqual(f.calls.length, 0);
});

test("failures come back as a plain message, never a throw", async () => {
  assert.match((await listModels({ provider: "openai", key: "bad", get: fake({ "https://api.openai.com": http(401, {}) }).get })).error, /key was not accepted/);
  assert.match((await listModels({ provider: "groq", key: "k", get: fake({ "https://api.groq.com": http(429, {}) }).get })).error, /rate-limiting/);
  assert.match((await listModels({ provider: "anthropic", key: "k", get: fake({ "https://api.anthropic.com": http(500, { error: { message: "overloaded" } }) }).get })).error, /overloaded/);
  assert.match((await listModels({ provider: "local", get: fake({}).get })).error, /ECONNREFUSED/);
  assert.match((await listModels({ provider: "openai", key: "k", get: fake({ "https://api.openai.com": { data: [] } }).get })).error, /no models/);
  assert.match((await listModels({ provider: "nope", key: "k", get: fake({}).get })).error, /Unknown/);
});

test("modelFor: the placeholder from a fresh install is replaced by a real default on cloud services only", () => {
  assert.strictEqual(modelFor("anthropic", { LM_MODEL: "local-model" }), "claude-haiku-4-5-20251001");
  assert.strictEqual(modelFor("openai", {}), "gpt-4o-mini");
  assert.strictEqual(modelFor("gemini", { LM_MODEL: "" }), "gemini-2.0-flash");
  assert.strictEqual(modelFor("anthropic", { LM_MODEL: "claude-haiku-5-5" }), "claude-haiku-5-5", "a real choice is kept");
  assert.strictEqual(modelFor("local", { LM_MODEL: "local-model" }), "local-model");
  assert.strictEqual(modelFor("local", { LM_MODEL: "llama3.1:8b" }), "llama3.1:8b");
});
