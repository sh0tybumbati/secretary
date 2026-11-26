// ── Request-scoped sandbox context ────────────────────────────────────────────
// In demo mode every visitor gets an isolated in-memory sandbox. The Express
// middleware runs each request inside `run(sandbox, …)`; db.js and the in-memory
// stores in index.js then transparently read/write that sandbox instead of the
// process-wide data. Outside demo mode nothing runs in a context, so everything
// behaves exactly as before.
const { AsyncLocalStorage } = require("async_hooks");

const als = new AsyncLocalStorage();

const current = () => als.getStore() || null;
const run = (sandbox, fn) => als.run(sandbox, fn);

// The sandbox's copy of an in-memory store, or the process-wide one outside demo mode.
const mem = (name, fallback) => {
  const s = als.getStore();
  return s ? s.mem[name] : fallback;
};

module.exports = { current, run, mem };
