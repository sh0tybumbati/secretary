// Guards the theme system: every colour token the dark theme defines must be redefined for light,
// so a new token can't silently stay dark-only; and the no-flash bootstrap must run before the CSS.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const html = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
const block = (re) => { const m = re.exec(html); assert.ok(m, "block not found: " + re); return m[1]; };
const tokens = (css) => new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));

const dark = tokens(block(/:root\s*\{([^}]*)\}/));
const light = tokens(block(/:root\[data-theme="light"\]\s*\{([^}]*)\}/));
const SAME_IN_BOTH = new Set(["--mono", "--sans", "--green-solid"]);   // fonts and a colour that is deliberately identical

test("light theme overrides every colour token that dark defines", () => {
  const missing = [...dark].filter((t) => !light.has(t) && !SAME_IN_BOTH.has(t));
  assert.deepEqual(missing, [], "tokens defined for dark but not light: " + missing.join(", "));
});

test("every var(--token) used in the stylesheet is defined", () => {
  const css = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
  const used = new Set([...css.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]));
  const undef = [...used].filter((t) => !dark.has(t) && !/^--(accent-2)$/.test(t));      // accent-2 has an inline fallback
  assert.deepEqual(undef, [], "used but undefined: " + undef.join(", "));
});

test("the saved theme is applied in <head> before the stylesheet paints (no flash)", () => {
  const boot = html.indexOf("hisho-theme");
  assert.ok(boot > 0 && boot < html.indexOf("<style>"), "bootstrap script must precede <style>");
  assert.match(html, /prefers-color-scheme: light/);
});

test("controls follow the theme's color-scheme; the only hard-coded `color-scheme: dark` is the dark :root itself", () => {
  assert.equal((html.match(/color-scheme:\s*dark/g) || []).length, 1, "a control hard-codes color-scheme: dark");
  assert.ok(/:root\s*\{[^}]*color-scheme:\s*dark/.test(html), "…and it must be the dark :root");
  assert.ok(/:root\[data-theme="light"\]\s*\{[^}]*color-scheme:\s*light/.test(html));
  assert.match(html, /color-scheme:\s*var\(--cs\)/);
});

test("phone CSS: touch targets are enforced, and month cells can never get a fixed minimum width", () => {
  const css = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
  assert.match(css, /@media \(max-width: 820px\), \(pointer: coarse\)/, "touch/narrow media block exists");
  assert.match(css, /min-height: 40px/);
  // a min-width on .cal-day (the month cell) once made every column 620px wide on phones
  const bad = [...css.matchAll(/([^{}]*\.cal-day[^{}]*)\{[^}]*min-width\s*:\s*\d+px/g)].filter((m) => /(^|[\s,])\.cal-day(\s*[,{]|\s*$)/.test(m[1].trim()));
  assert.deepEqual(bad.map((m) => m[1].trim()), [], "no fixed min-width on .cal-day");
  assert.match(css, /\.cal-week\.single\s*\{\s*min-width:\s*0/, "the one-day view must not be forced wide");
  assert.match(css, /\.bento-tools\s*\{\s*display:\s*flex\s*!important/, "bento tools can't depend on hover on touch screens");
});
