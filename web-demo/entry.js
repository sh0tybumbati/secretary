// Browser entry: boots the real Hisho server (index.js, in DEMO_MODE) inside the page and
// routes the admin UI's same-origin fetch() calls to it, so the static demo on GitHub
// Pages runs the same booking, chat-tool and calendar code as the real app.
require("../index.js");

const app = globalThis.__hishoApp;
const API = /^\/(admin|demo|health|calendar|webhook)(\/|\?|$)/;
const jar = {}; // the one visitor's cookies (the server keys the demo sandbox on one)

const lower = (h) => {
  const out = {};
  if (!h) return out;
  if (typeof h.forEach === "function" && typeof h.get === "function") h.forEach((v, k) => { out[k.toLowerCase()] = v; });
  else for (const k of Object.keys(h)) out[k.toLowerCase()] = h[k];
  return out;
};

async function handle(input, init = {}) {
  const url = new URL(input, "http://hisho.local");
  const method = (init.method || "GET").toUpperCase();
  const headers = lower(init.headers);
  headers.cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ");

  let body = {};
  if (typeof init.body === "string" && init.body) { try { body = JSON.parse(init.body); } catch (_) { body = {}; } }

  const query = {};
  url.searchParams.forEach((v, k) => { query[k] = k in query ? [].concat(query[k], v) : v; });

  const req = {
    method, url: url.pathname + url.search, originalUrl: url.pathname + url.search, path: url.pathname,
    query, params: {}, headers, body, ip: "127.0.0.1", protocol: "https",
    get: (h) => headers[String(h).toLowerCase()],
  };
  req.header = req.get;

  return new Promise((resolve) => {
    const out = { status: 200, headers: {} };
    const res = {
      statusCode: 200, finished: false,
      status(n) { res.statusCode = n; return res; },
      set(k, v) { if (typeof k === "object") for (const x of Object.keys(k)) res.set(x, k[x]); else res.setHeader(k, v); return res; },
      setHeader(k, v) {
        k = String(k).toLowerCase();
        if (k === "set-cookie") {
          for (const c of [].concat(v)) { const [pair] = String(c).split(";"); const i = pair.indexOf("="); if (i > 0) jar[pair.slice(0, i).trim()] = pair.slice(i + 1).trim(); }
        } else out.headers[k] = String(v);
        return res;
      },
      getHeader: (k) => out.headers[String(k).toLowerCase()],
      get: (k) => out.headers[String(k).toLowerCase()],
      type(t) { res.setHeader("content-type", t.includes("/") ? t : t === "json" ? "application/json" : t === "csv" ? "text/csv" : "text/" + t); return res; },
      end(data) {
        if (res.finished) return res;
        res.finished = true;
        const noBody = res.statusCode === 204 || res.statusCode === 304;
        resolve(new Response(noBody ? null : (data == null ? "" : data), { status: res.statusCode, headers: out.headers }));
        if (res._onEnd) res._onEnd();
        return res;
      },
      json(obj) { if (!out.headers["content-type"]) res.setHeader("content-type", "application/json; charset=utf-8"); return res.end(JSON.stringify(obj)); },
      send(data) {
        if (data !== null && typeof data === "object" && !(data instanceof Uint8Array)) return res.json(data);
        if (!out.headers["content-type"]) res.setHeader("content-type", "text/html; charset=utf-8");
        return res.end(data);
      },
      sendStatus(n) { res.statusCode = n; res.setHeader("content-type", "text/plain; charset=utf-8"); return res.end(String(n)); },
    };
    app.handle(req, res);
  });
}

// Route the app's API calls to the in-page server; everything else goes to the network.
const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = (input, init) => {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.pathname + input.search : null;
  if (raw && API.test(raw)) return handle(raw, init);
  return realFetch(input, init);
};

// Links and location changes that download a server-built file (CSV, backup) become a blob download.
globalThis.hishoDownload = async function (path) {
  const r = await handle(path, {});
  const blob = await r.blob();
  const cd = r.headers.get("content-disposition") || "";
  const name = (/filename="?([^";]+)"?/.exec(cd) || [])[1] || path.split("/").pop().split("?")[0] || "download";
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
};
document.addEventListener("click", (e) => {
  const a = e.target.closest && e.target.closest("a[download][href^='/admin/']");
  if (a) { e.preventDefault(); globalThis.hishoDownload(a.getAttribute("href")); }
});
