// Injected ahead of the bundled server: the Node globals index.js expects, set up for
// a public demo that runs entirely in the visitor's browser.
import { Buffer } from "buffer";

const env = {
  DEMO_MODE: "true",
  DEMO_LLM: "scripted",
  PORT: "47821",
  DEMO_CTA_URL: "https://sh0tybumbati.github.io/secretary/",
  DEMO_DOWNLOAD_URL: "https://github.com/sh0tybumbati/secretary/releases/latest",
};

export const process = {
  env,
  platform: "browser",
  argv: [],
  execPath: "/hisho",
  pkg: undefined,
  cwd: () => "/",
  exit() {},
  on() {},
  once() {},
  nextTick: (fn, ...a) => queueMicrotask(() => fn(...a)),
};

export { Buffer };
