// Tiny UI translation layer. English is the source language and stays the default.
//   • A dictionary of whole UI phrases ([english, translation] pairs) is matched exactly — never fuzzily — so
//     customer names, chat messages and other data are left alone.
//   • Phrases may carry decorations ("✓ Saved", "+ Add holiday", "Why:") — leading/trailing symbols are kept as they are.
//   • Dynamic wording ("3 waiting for you") is handled by a few regex patterns.
//   • In the browser it walks the page, then keeps up with anything the app renders later (MutationObserver).
//     Original text is remembered, so switching back to English restores the page exactly.
// Loaded as a plain <script> and require()'d by the tests.
(function () {
  const norm = (s) => String(s).replace(/\s+/g, " ").trim();
  // "✓ Saved!" → prefix "✓ ", core "Saved", suffix "!" (non-letters at the edges are decoration)
  const EDGE = /^([^\p{L}\p{N}]*)([\s\S]*?)([^\p{L}\p{N}]*)$/u;

  function createTranslator({ pairs = [], patterns = [] } = {}) {
    const exact = new Map();
    for (const [en, tr] of pairs) exact.set(norm(en), tr);

    function lookup(core) {
      if (exact.has(core)) return exact.get(core);
      for (const [re, fn] of patterns) { const m = re.exec(core); if (m) return fn(...m); }
      return null;
    }

    // → the translation, or the input unchanged. Surrounding whitespace is preserved.
    function translate(str) {
      if (str === null || str === undefined) return str;
      const s = String(str);
      const lead = /^\s*/.exec(s)[0], trail = /\s*$/.exec(s)[0];
      const body = norm(s);
      if (!body) return s;
      let tr = lookup(body);                                   // whole thing first ("+ Add holiday" may be its own entry)
      if (tr !== null) return lead + tr + trail;
      const m = EDGE.exec(body);
      const [, pre, core, post] = m;
      if (core && (pre || post)) { tr = lookup(core); if (tr !== null) return lead + pre + tr + post + trail; }
      return s;
    }
    return { translate, has: (s) => translate(s) !== s };
  }

  // ── Browser: apply to the page ───────────────────────────────────────────────
  const ATTRS = ["placeholder", "title", "aria-label", "alt", "data-help"];
  const SKIP = "script,style,textarea,code,pre,.bubble,.log-line,.inbox-thread,.ctx-text,.cal-appt-tag,.cal-time-appt,.customer-name,.customer-phone,.pending-question,[data-no-i18n]";

  function createDom(translator, doc) {
    const origText = new WeakMap(), written = new WeakMap(), origAttr = new WeakMap();
    let lang = "en", observer = null;

    const skipped = (el) => !el || (el.closest && el.closest(SKIP));

    function doText(node) {
      if (skipped(node.parentElement)) return;
      const cur = node.nodeValue;
      if (written.get(node) === cur) return;                   // our own write
      const tr = translator.translate(cur);
      if (tr !== cur) { origText.set(node, cur); written.set(node, tr); node.nodeValue = tr; }
    }
    function doAttrs(el) {
      if (skipped(el)) return;
      for (const a of ATTRS) {
        if (!el.hasAttribute || !el.hasAttribute(a)) continue;
        const cur = el.getAttribute(a);
        const mem = origAttr.get(el) || {};
        if (mem[a] && mem[a].written === cur) continue;
        const tr = translator.translate(cur);
        if (tr !== cur) { mem[a] = { orig: cur, written: tr }; origAttr.set(el, mem); el.setAttribute(a, tr); }
      }
    }
    function walk(root) {
      if (root.nodeType === 3) return doText(root);
      if (root.nodeType !== 1 && root.nodeType !== 11) return;
      if (root.nodeType === 1) doAttrs(root);
      const w = doc.createTreeWalker(root, 1 | 4);             // elements + text
      for (let n = w.nextNode(); n; n = w.nextNode()) (n.nodeType === 3 ? doText(n) : doAttrs(n));
    }
    function restore(root) {
      const w = doc.createTreeWalker(root, 1 | 4);
      for (let n = w.currentNode; n; n = w.nextNode()) {
        if (n.nodeType === 3 && origText.has(n) && written.get(n) === n.nodeValue) { n.nodeValue = origText.get(n); written.delete(n); origText.delete(n); }
        else if (n.nodeType === 1 && origAttr.has(n)) {
          const mem = origAttr.get(n);
          for (const a of Object.keys(mem)) if (n.getAttribute(a) === mem[a].written) n.setAttribute(a, mem[a].orig);
          origAttr.delete(n);
        }
      }
    }

    function start() {
      if (observer) return;
      observer = new MutationObserver((muts) => {
        for (const m of muts) {
          if (m.type === "characterData") doText(m.target);
          else if (m.type === "attributes") doAttrs(m.target);
          else m.addedNodes.forEach((n) => walk(n));
        }
      });
      observer.observe(doc.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    }
    function stop() { if (observer) { observer.disconnect(); observer = null; } }

    return {
      apply(next) {
        lang = next;
        doc.documentElement.lang = next;
        if (next === "en") { stop(); restore(doc.body); }
        else { walk(doc.body); start(); }
      },
      get lang() { return lang; },
    };
  }

  const api = { createTranslator, createDom, norm };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else window.HishoI18n = api;
})();
