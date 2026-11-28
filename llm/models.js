// Ask each AI service which models it offers, so the owner can pick one from a list instead of typing a name.
// Every fetcher returns { models: [ids], source, error? } and never throws: the settings page just shows the message.

const DEFAULT_MODEL = {
  anthropic: "claude-haiku-4-5-20251001",
  gemini: "gemini-2.0-flash",
  openai: "gpt-4o-mini",
  groq: "llama-3.3-70b-versatile",
  nvidia: "meta/llama-3.3-70b-instruct",
};

// The model to send to a service. A fresh install stores "local-model" as a placeholder, which no cloud service
// knows: if the owner switched provider without picking a model, use that service's default instead of failing.
function modelFor(provider, env = process.env) {
  const chosen = (env.LM_MODEL || "").trim();
  if (provider === "local") return chosen || "local-model";
  if (!chosen || chosen === "local-model") return DEFAULT_MODEL[provider] || chosen;
  return chosen;
}

const NOT_CHAT = /embed|whisper|tts|transcribe|moderation|dall-e|image|audio|realtime|guard|rerank|ocr|speech|search-preview|davinci|babbage|^text-/i;
const uniqSorted = (ids) => [...new Set(ids.filter(Boolean))].sort((a, b) => a.localeCompare(b));

const needKey = (name) => ({ models: [], error: `Enter your ${name} API key first` });
function explain(err) {
  const s = err && err.response && err.response.status;
  if (s === 401 || s === 403) return "That API key was not accepted";
  if (s === 429) return "The service is rate-limiting requests, try again in a minute";
  const detail = err && err.response && err.response.data && (err.response.data.error && (err.response.data.error.message || err.response.data.error));
  return (typeof detail === "string" && detail) || (err && err.message) || "Could not reach the service";
}

const FETCHERS = {
  async anthropic({ key, get }) {
    if (!key) return needKey("Anthropic");
    const r = await get("https://api.anthropic.com/v1/models?limit=1000", { headers: { "x-api-key": key, "anthropic-version": "2023-06-01" } });
    // Anthropic lists the newest first; keep that order, it is the most useful one.
    return { models: [...new Set((r.data.data || []).map((m) => m.id).filter(Boolean))], source: "anthropic" };
  },
  async openai({ key, get }) {
    if (!key) return needKey("OpenAI");
    const r = await get("https://api.openai.com/v1/models", { headers: { Authorization: `Bearer ${key}` } });
    return { models: uniqSorted((r.data.data || []).map((m) => m.id).filter((id) => /^(gpt-|o\d|chatgpt-)/.test(id) && !NOT_CHAT.test(id))), source: "openai" };
  },
  async groq({ key, get }) {
    if (!key) return needKey("Groq");
    const r = await get("https://api.groq.com/openai/v1/models", { headers: { Authorization: `Bearer ${key}` } });
    return { models: uniqSorted((r.data.data || []).filter((m) => m.active !== false).map((m) => m.id).filter((id) => !NOT_CHAT.test(id))), source: "groq" };
  },
  async nvidia({ key, get }) {
    if (!key) return needKey("NVIDIA");
    const r = await get("https://integrate.api.nvidia.com/v1/models", { headers: { Authorization: `Bearer ${key}` } });
    return { models: uniqSorted((r.data.data || []).map((m) => m.id)), source: "nvidia" };
  },
  async gemini({ key, get }) {
    if (!key) return needKey("Gemini");
    const ids = [];
    let token = "";
    for (let page = 0; page < 5; page++) {
      const r = await get("https://generativelanguage.googleapis.com/v1beta/models", { headers: { "x-goog-api-key": key }, params: { pageSize: 200, ...(token ? { pageToken: token } : {}) } });
      for (const m of r.data.models || []) {
        if ((m.supportedGenerationMethods || []).includes("generateContent")) ids.push(String(m.name || "").replace(/^models\//, ""));
      }
      token = r.data.nextPageToken;
      if (!token) break;
    }
    return { models: uniqSorted(ids.filter((id) => !NOT_CHAT.test(id))), source: "gemini" };
  },
  async local({ url, get }) {
    const base = (url || "http://localhost:1234").replace(/\/+$/, "");
    try { // Ollama: what is loaded right now comes first
      const ps = await get(`${base}/api/ps`, { timeout: 3000 });
      const running = (ps.data.models || []).map((m) => m.name || m.model).filter(Boolean);
      if (running.length) return { models: running, source: "running" };
    } catch (_) { /* not Ollama, or nothing loaded */ }
    const all = await get(`${base}/v1/models`, { timeout: 5000 });
    return { models: (all.data.data || []).map((m) => m.id).filter(Boolean), source: "installed" };
  },
};

// opts: { provider, key, url, get(url, config) -> Promise<{data}> }
async function listModels({ provider, key, url, get }) {
  const fetcher = FETCHERS[provider];
  if (!fetcher) return { models: [], error: "Unknown AI provider" };
  const send = (u, config = {}) => get(u, { timeout: 8000, ...config });
  try {
    const out = await fetcher({ key: (key || "").trim(), url, get: send });
    if (!out.error && !out.models.length) out.error = "The service returned no models";
    return out;
  } catch (err) {
    return { models: [], error: explain(err) };
  }
}

module.exports = { listModels, modelFor, DEFAULT_MODEL, FETCHERS };
