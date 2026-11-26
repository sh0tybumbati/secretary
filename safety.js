// ── Safety rails for inbound messages ─────────────────────────────────────────
// WhatsApp is an open door: anyone with the number can message it, and every message can
// cost an AI call. These rules keep a flood, a spammer or a runaway loop from becoming a
// big bill or a buried inbox. Pure and clock-injected; index.js decides what to *do* with
// each verdict.
//
//   check(phone, text, now, cfg, { blocked }) →
//     { action: "allow" | "truncate" | "throttle" | "drop" | "capped" | "blocked", text, reason, notifyCustomer, notifyOwner }
//
//   blocked   – on the owner's block list: silently ignored
//   truncate  – message longer than maxChars: shortened before it reaches the AI
//   throttle  – this customer just crossed the rate/flood limit: one polite notice, then cooldown
//   drop      – still in that customer's cooldown: ignored quietly
//   capped    – the day's overall AI-reply budget is used up: no AI call; the owner is told once

const DEFAULTS = { enabled: true, maxMessages: 15, windowMs: 5 * 60000, floodRepeats: 4, maxChars: 1500, dailyCap: 1000 };

const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const norm = (t) => String(t || "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim().slice(0, 200);

// Turn the raw settings (strings from the dashboard) into safe numbers.
function configFrom(env = {}) {
  const num = (v, d, min, max) => { const n = parseFloat(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d; };
  return {
    enabled: env.SAFETY_ENABLED !== "false",
    maxMessages: Math.round(num(env.SAFETY_RATE_MAX, DEFAULTS.maxMessages, 3, 500)),
    windowMs: Math.round(num(env.SAFETY_RATE_WINDOW_MIN, DEFAULTS.windowMs / 60000, 1, 120) * 60000),
    floodRepeats: DEFAULTS.floodRepeats,
    maxChars: Math.round(num(env.SAFETY_MAX_CHARS, DEFAULTS.maxChars, 100, 20000)),
    dailyCap: Math.round(num(env.SAFETY_DAILY_CAP, DEFAULTS.dailyCap, 0, 1000000)),   // 0 = no cap
  };
}

function createGuard() {
  const hits = new Map();       // phone -> [{ t, key }]
  const cooldown = new Map();   // phone -> until (ms)
  let day = null, used = 0, capAlerted = false;
  let stats = { throttled: 0, dropped: 0, blocked: 0, truncated: 0, capped: 0 };

  const rollDay = (now) => { const k = dayKey(now); if (k !== day) { day = k; used = 0; capAlerted = false; stats = { throttled: 0, dropped: 0, blocked: 0, truncated: 0, capped: 0 }; } };

  function check(phone, text, now = Date.now(), cfgIn = {}, { blocked = false } = {}) {
    const cfg = { ...DEFAULTS, ...cfgIn };
    rollDay(now);
    if (blocked) { stats.blocked++; return { action: "blocked", text, reason: "blocked number" }; }
    if (!cfg.enabled) { used++; return { action: "allow", text }; }

    // 1. Still cooling down from an earlier violation → ignore quietly.
    if ((cooldown.get(phone) || 0) > now) { stats.dropped++; return { action: "drop", text, reason: "cooling down" }; }

    // 2. Rate / repetition.
    const key = norm(text);
    const recent = (hits.get(phone) || []).filter((h) => now - h.t < cfg.windowMs);
    const repeats = key ? recent.filter((h) => h.key === key).length : 0;
    if (recent.length >= cfg.maxMessages || repeats + 1 >= cfg.floodRepeats) {
      cooldown.set(phone, now + cfg.windowMs);
      hits.set(phone, recent);
      stats.throttled++;
      return {
        action: "throttle", text, notifyCustomer: true, notifyOwner: true,
        reason: repeats + 1 >= cfg.floodRepeats ? "repeating the same message" : `more than ${cfg.maxMessages} messages in ${Math.round(cfg.windowMs / 60000)} min`,
      };
    }

    // 3. The whole business's daily AI budget.
    if (cfg.dailyCap > 0 && used >= cfg.dailyCap) {
      stats.capped++;
      const alert = !capAlerted; capAlerted = true;
      return { action: "capped", text, reason: `daily limit of ${cfg.dailyCap} AI replies reached`, notifyOwner: alert, notifyCustomer: true };
    }

    // Accepted: it counts toward this customer's window and the day.
    recent.push({ t: now, key });
    hits.set(phone, recent);
    used++;

    // 4. Over-long messages are shortened rather than refused.
    if (String(text).length > cfg.maxChars) {
      stats.truncated++;
      return { action: "truncate", text: String(text).slice(0, cfg.maxChars) + " …[message shortened]", reason: "very long message" };
    }
    return { action: "allow", text };
  }

  return { check, stats: () => ({ ...stats, repliesToday: used }), _reset: () => { hits.clear(); cooldown.clear(); used = 0; } };
}

module.exports = { createGuard, configFrom, DEFAULTS, dayKey };
