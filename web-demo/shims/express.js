// A tiny in-browser stand-in for Express, just big enough for Hisho's server.
// The real route handlers in index.js run unchanged: `handle()` turns a fetch()
// into a req/res pair, walks the same middleware/route stack, and returns a Response.

function compile(pattern, prefix) {
  const names = [];
  const src = String(pattern)
    .split(/(:\w+)/)
    .map((tok) => {
      if (tok[0] === ":" && tok.length > 1) { names.push(tok.slice(1)); return "([^/]+?)"; }
      return tok.replace(/[.+*?^${}()|[\]\\]/g, "\\$&");
    })
    .join("");
  return { re: new RegExp("^" + src + (prefix ? "(?=/|$)" : "/?$")), names };
}

function matchPath(paths, pathname, prefix) {
  for (const p of paths) {
    const { re, names } = compile(p, prefix);
    const m = re.exec(pathname);
    if (m) {
      const params = {};
      names.forEach((n, i) => { params[n] = decodeURIComponent(m[i + 1]); });
      return params;
    }
  }
  return null;
}

function express() {
  const layers = [];
  const settings = {};

  const add = (method, args) => {
    let paths = ["/"];
    if (typeof args[0] === "string" || Array.isArray(args[0])) paths = [].concat(args.shift());
    const handlers = args.flat();
    layers.push({ method, paths, handlers, prefix: method === null });
  };

  const app = {
    set(k, v) { settings[k] = v; return app; },
    use(...args) { add(null, args); return app; },
    listen(_port, cb) { if (cb) setTimeout(cb, 0); return { on() { return this; } }; },
  };
  for (const m of ["post", "put", "delete", "patch"]) app[m] = (...a) => { add(m.toUpperCase(), a); return app; };
  app.get = (...a) => {
    if (a.length === 1 && typeof a[0] === "string") return settings[a[0]]; // express's settings getter
    add("GET", a); return app;
  };

  app.handle = async (req, res) => {
    for (const layer of layers) {
      if (layer.method && layer.method !== req.method) continue;
      const params = matchPath(layer.paths, req.path, layer.prefix);
      if (!params) continue;
      req.params = params;
      for (const fn of layer.handlers) {
        if (res.finished) return;
        let advanced = false;
        await new Promise((resolve) => {
          const next = () => { advanced = true; resolve(); };
          res._onEnd = resolve; // handler answered instead of calling next()
          try {
            const r = fn(req, res, next);
            if (r && typeof r.then === "function") r.then(null, (e) => { console.error(e); if (!res.finished) res.status(500).json({ error: String(e && e.message || e) }); });
          } catch (e) { console.error(e); if (!res.finished) res.status(500).json({ error: String(e && e.message || e) }); }
        });
        if (res.finished) return;
        if (!advanced) return;
      }
    }
    if (!res.finished) res.status(404).send("Not found");
  };

  globalThis.__hishoApp = app;
  return app;
}

express.json = () => (_req, _res, next) => next();   // the fetch shim hands over an already-parsed body
express.static = () => (_req, _res, next) => next(); // static files come from the web server
express.Router = () => { throw new Error("Router is not supported in the browser demo"); };

module.exports = express;
module.exports.default = express;
