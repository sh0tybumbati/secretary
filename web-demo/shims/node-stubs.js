// Browser stand-ins for the handful of Node built-ins Hisho's server touches.
// The demo never needs real disk, shell, DNS or outbound HTTP, so these are small
// in-memory or no-op versions. Each export block is selected by an esbuild alias.

const { Buffer } = require("buffer");

// ── fs: a throwaway in-memory file system ────────────────────────────────────
const files = new Map();
const enoent = (p) => Object.assign(new Error(`ENOENT: no such file or directory, '${p}'`), { code: "ENOENT" });
const fs = {
  existsSync: (p) => files.has(String(p)),
  readFileSync(p, enc) {
    if (!files.has(String(p))) throw enoent(p);
    const v = files.get(String(p));
    return enc ? String(v) : Buffer.from(String(v));
  },
  writeFileSync(p, data) { files.set(String(p), typeof data === "string" ? data : Buffer.from(data).toString()); },
  renameSync(a, b) { if (!files.has(String(a))) throw enoent(a); files.set(String(b), files.get(String(a))); files.delete(String(a)); },
  unlinkSync(p) { if (!files.delete(String(p))) throw enoent(p); },
  readdirSync(dir) {
    const d = String(dir).replace(/\/$/, "") + "/";
    return [...files.keys()].filter((k) => k.startsWith(d) && !k.slice(d.length).includes("/")).map((k) => k.slice(d.length));
  },
  statSync(p) { if (!files.has(String(p))) throw enoent(p); return { size: String(files.get(String(p))).length, mtimeMs: Date.now(), mtime: new Date(), isFile: () => true, isDirectory: () => false }; },
  mkdirSync() {},
  chmodSync() {},
  createWriteStream() { throw new Error("Not available in the browser demo"); },
};

// ── path: just the POSIX bits that are used ──────────────────────────────────
const norm = (p) => {
  const abs = p.startsWith("/");
  const out = [];
  for (const seg of p.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") { out.pop(); continue; }
    out.push(seg);
  }
  return (abs ? "/" : "") + out.join("/") || (abs ? "/" : ".");
};
const path = {
  sep: "/",
  join: (...p) => norm(p.filter(Boolean).join("/")),
  resolve: (...p) => norm("/" + p.filter(Boolean).join("/")),
  dirname: (p) => { const i = String(p).replace(/\/$/, "").lastIndexOf("/"); return i < 0 ? "." : i === 0 ? "/" : String(p).slice(0, i); },
  basename: (p, ext) => { let b = String(p).replace(/\/$/, "").split("/").pop(); if (ext && b.endsWith(ext)) b = b.slice(0, -ext.length); return b; },
  extname: (p) => { const b = String(p).split("/").pop(); const i = b.lastIndexOf("."); return i > 0 ? b.slice(i) : ""; },
};

// ── crypto: only randomness and a constant-time compare are needed ───────────
const crypto = {
  randomBytes(n) { const a = new Uint8Array(n); globalThis.crypto.getRandomValues(a); return Buffer.from(a); },
  randomUUID: () => globalThis.crypto.randomUUID(),
  timingSafeEqual(a, b) { if (a.length !== b.length) throw new RangeError("Input buffers must have the same byte length"); let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; },
  createHash() { throw new Error("createHash is not available in the browser demo (only needed for the admin password)"); },
};

// ── async_hooks: one visitor, so "current sandbox" is simply the last one run ─
class AsyncLocalStorage {
  constructor() { this._store = undefined; }
  getStore() { return this._store; }
  run(store, fn, ...args) { this._store = store; return fn(...args); }
}

// ── the rest: nothing to do in a browser ─────────────────────────────────────
const child_process = { exec() {}, spawn() { throw new Error("Not available in the browser demo"); } };
const dns = { promises: { lookup: async () => { throw new Error("DNS is not available in the browser demo"); } } };
const dotenv = { config: () => ({ parsed: {} }), parse: () => ({}) };

// axios: outbound calls (WhatsApp, AI providers, update checks) are all disabled in the demo.
const blocked = async (url) => { throw Object.assign(new Error(`Network access is disabled in the browser demo (${url})`), { code: "DEMO_OFFLINE" }); };
const axios = { get: blocked, post: blocked, put: blocked, delete: blocked };

module.exports = { fs, path, crypto, AsyncLocalStorage, child_process, dns, dotenv, axios };
