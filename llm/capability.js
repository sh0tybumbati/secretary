const NATIVE_PROVIDERS = new Set(["openai", "anthropic", "gemini", "nvidia", "groq"]);

function defaultMode(provider) {
  return NATIVE_PROVIDERS.has(provider) ? "native" : "json";
}

function isToolsError(err) {
  const status = err.response?.status;
  if (status !== 400 && status !== 422) return false;
  let body = err.response?.data;
  if (body && typeof body === "object") body = JSON.stringify(body);
  return /tool|function[_\- ]?call/i.test(String(body || ""));
}

function makeCapabilityCache() {
  const downgraded = new Set(); // `${provider}::${model}`
  const key = (p, m) => `${p}::${m}`;
  return {
    mode(provider, model) {
      if (downgraded.has(key(provider, model))) return "json";
      return defaultMode(provider);
    },
    downgrade(provider, model) { downgraded.add(key(provider, model)); },
  };
}

module.exports = { defaultMode, isToolsError, makeCapabilityCache, NATIVE_PROVIDERS };
