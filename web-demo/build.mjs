// Builds the static, server-less demo into site/demo/ (published by GitHub Pages).
//   node web-demo/build.mjs
// It bundles the real server (index.js, DEMO_MODE) for the browser with small stand-ins
// for Express and Node built-ins, and copies the admin UI with a few path fixes.
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "site", "demo");
const stubs = path.join(root, "web-demo", "shims", "node-stubs.js");
const expressShim = path.join(root, "web-demo", "shims", "express.js");

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// node module name -> the stand-in exported by shims/node-stubs.js
const stubbed = { fs: "fs", path: "path", crypto: "crypto", child_process: "child_process", dns: "dns", dotenv: "dotenv", axios: "axios" };

const nodeStubs = {
  name: "node-stubs",
  setup(b) {
    b.onResolve({ filter: /^express$/ }, () => ({ path: expressShim }));
    b.onResolve({ filter: /^(async_hooks|fs|path|crypto|child_process|dns|dotenv|axios)$/ }, (a) => ({ path: a.path, namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, (a) => {
      const load = `const s = require(${JSON.stringify(stubs)});`;
      const body = a.path === "async_hooks" ? "module.exports = { AsyncLocalStorage: s.AsyncLocalStorage };" : `module.exports = s.${stubbed[a.path]};`;
      return { contents: load + body, loader: "js", resolveDir: root };
    });
  },
};

await build({
  entryPoints: [path.join(root, "web-demo", "entry.js")],
  outfile: path.join(out, "hisho-server.js"),
  bundle: true, format: "iife", platform: "browser", target: "es2020", minify: true, legalComments: "none",
  inject: [path.join(root, "web-demo", "inject.js")],
  define: { __dirname: '"/"', __filename: '"/index.js"', global: "globalThis" },
  plugins: [nodeStubs],
  logLevel: "warning",
});

// The in-browser model runtime (WebLLM) is a separate ES module, fetched only if a visitor opts in.
await build({
  stdin: { contents: 'export * from "@mlc-ai/web-llm";', resolveDir: root, loader: "js" },
  outfile: path.join(out, "webllm.js"),
  bundle: true, format: "esm", platform: "browser", target: "es2022", minify: true, legalComments: "none",
  logLevel: "warning",
});
fs.copyFileSync(path.join(root, "web-demo", "browser-ai.js"), path.join(out, "browser-ai.js"));

// The admin UI: same file the server serves, with root-absolute asset links made relative
// (Pages serves it from a sub-path), the server bundle loaded first, and downloads as blobs.
let html = fs.readFileSync(path.join(root, "public", "index.html"), "utf8");
html = html
  .replace(/(href|src)="\/icon\.png"/g, '$1="icon.png"')
  .replace(/<script src="\/(fuzzy|i18n|i18n-ja)\.js"><\/script>/g, '<script src="$1.js"></script>')
  .replace(/(id="demo-cta"[^>]*>)hisho\.ai →/, "$1About Hisho →")
  .replace(/location\.href\s*=\s*('\/admin\/[^;]*?)\s*;/g, "hishoDownload($1);");
if (!html.includes('<script src="fuzzy.js">')) throw new Error("build: could not rewrite asset links in public/index.html");
html = html.replace("<head>", '<head>\n<script src="hisho-server.js"></script>\n<script src="browser-ai.js" defer></script>');
fs.writeFileSync(path.join(out, "index.html"), html);

for (const f of ["fuzzy.js", "i18n.js", "i18n-ja.js", "icon.png"]) fs.copyFileSync(path.join(root, "public", f), path.join(out, f));

const kb = (fs.statSync(path.join(out, "hisho-server.js")).size / 1024).toFixed(0);
console.log(`Demo built → site/demo/ (hisho-server.js ${kb} kB, webllm.js ${(fs.statSync(path.join(out, "webllm.js")).size / 1024).toFixed(0)} kB, loaded only on opt-in)`);
