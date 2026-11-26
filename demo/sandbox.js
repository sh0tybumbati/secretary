// ── Demo sandboxes ────────────────────────────────────────────────────────────
// One isolated in-memory copy of the demo business per visitor, keyed by a cookie.
// Idle sandboxes expire and the total is capped, so a public demo can't grow
// without bound. Nothing here touches disk.

const crypto = require("crypto");
const ctx = require("../context");

const COOKIE = "hisho_demo";
const ID_RE = /^[a-f0-9]{32}$/;

function parseCookie(header, name) {
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

function createManager({ seed, ttlMs = 60 * 60000, max = 200, now = () => Date.now() }) {
  const boxes = new Map(); // id -> { id, kv, mem, createdAt, lastSeen }

  function make(id) {
    const { kv, mem } = seed(new Date(now()));
    const box = { id, kv, mem, createdAt: now(), lastSeen: now() };
    boxes.set(id, box);
    return box;
  }

  function sweep() {
    const t = now();
    for (const [id, b] of boxes) if (t - b.lastSeen > ttlMs) boxes.delete(id);
    // Over the cap: drop the least recently used.
    while (boxes.size > max) {
      let oldest = null;
      for (const b of boxes.values()) if (!oldest || b.lastSeen < oldest.lastSeen) oldest = b;
      boxes.delete(oldest.id);
    }
  }

  // Returns { box, isNew }.
  function acquire(id) {
    sweep();
    const existing = id && ID_RE.test(id) ? boxes.get(id) : null;
    if (existing) { existing.lastSeen = now(); return { box: existing, isNew: false }; }
    const box = make(crypto.randomBytes(16).toString("hex"));
    sweep();
    return { box, isNew: true };
  }

  function reset(id) {
    const box = boxes.get(id);
    if (!box) return null;
    const fresh = seed(new Date(now()));
    box.kv = fresh.kv; box.mem = fresh.mem; box.createdAt = now(); box.lastSeen = now();
    return box;
  }

  // Express middleware: attach the visitor's sandbox to the request context.
  function middleware({ secure = false } = {}) {
    return (req, res, next) => {
      const { box, isNew } = acquire(parseCookie(req.headers.cookie, COOKIE));
      if (isNew) {
        res.setHeader("Set-Cookie", `${COOKIE}=${box.id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.round(ttlMs / 1000)}${secure ? "; Secure" : ""}`);
      }
      req.sandbox = box;
      ctx.run(box, next);
    };
  }

  return { acquire, reset, sweep, middleware, size: () => boxes.size, get: (id) => boxes.get(id) };
}

module.exports = { createManager, parseCookie, COOKIE };
