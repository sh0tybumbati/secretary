// ── Tiny sliding-window rate limiter ──────────────────────────────────────────
// Keeps a public demo from being hammered (and, if a real model is plugged in,
// from running up the bill). In-memory, per key (sandbox id and client IP).

function createLimiter({ windowMs, max, now = () => Date.now() }) {
  const hits = new Map(); // key -> [timestamps]
  return {
    // → { ok:true } or { ok:false, retryAfterSec }
    hit(key) {
      const t = now();
      const arr = (hits.get(key) || []).filter((x) => t - x < windowMs);
      if (arr.length >= max) {
        hits.set(key, arr);
        return { ok: false, retryAfterSec: Math.max(1, Math.ceil((arr[0] + windowMs - t) / 1000)) };
      }
      arr.push(t);
      hits.set(key, arr);
      if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((x) => t - x < windowMs)) hits.delete(k);
      return { ok: true };
    },
  };
}

// Express middleware: one limiter per sandbox, a (looser) one per client IP — an office or
// classroom behind one address shouldn't throttle each other, but one visitor opening
// endless sandboxes shouldn't get around the cap either.
function limitMiddleware({ sandbox, ip }, label = "requests") {
  return (req, res, next) => {
    // Sandbox first, and a refused request doesn't also eat the IP's allowance.
    let blocked = req.sandbox ? sandbox.hit("sb:" + req.sandbox.id) : { ok: true };
    if (blocked.ok) blocked = ip.hit("ip:" + (req.ip || "unknown"));
    if (!blocked.ok) {
      res.set("Retry-After", String(blocked.retryAfterSec));
      return res.status(429).json({ error: `Demo limit reached — too many ${label}. Try again in ${blocked.retryAfterSec}s.` });
    }
    next();
  };
}

module.exports = { createLimiter, limitMiddleware };
