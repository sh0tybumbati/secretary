const { test } = require("node:test");
const assert = require("node:assert");
const { computeSteps } = require("../setup");

const fresh = { businessName: "", services: "", scheduleSaved: false, kbLength: 0, testedChat: false, whatsapp: false, ownerPhone: "", llm: { provider: "local", reachable: false } };
const done = (r, id) => r.steps.find((s) => s.id === id).done;

test("a fresh install has nothing done and points at the first required step", () => {
  const r = computeSteps(fresh);
  assert.equal(r.steps.length, 7);
  assert.deepEqual([r.requiredDone, r.requiredTotal, r.ready, r.nextId], [0, 5, false, "business"]);
  assert.ok(r.steps.filter((s) => s.optional).map((s) => s.id).join() === "whatsapp,owner");
});

test("each step completes from real state", () => {
  assert.equal(done(computeSteps({ ...fresh, businessName: "Acme" }), "business"), false, "needs services too");
  assert.equal(done(computeSteps({ ...fresh, businessName: "Acme", services: "- Cut" }), "business"), true);
  assert.equal(done(computeSteps({ ...fresh, businessName: "  ", services: "x" }), "business"), false);
  assert.equal(done(computeSteps({ ...fresh, scheduleSaved: true }), "hours"), true);
  assert.equal(done(computeSteps({ ...fresh, kbLength: 39 }), "kb"), false);
  assert.equal(done(computeSteps({ ...fresh, kbLength: 40 }), "kb"), true);
  assert.equal(done(computeSteps({ ...fresh, testedChat: true }), "test"), true);
  assert.equal(done(computeSteps({ ...fresh, whatsapp: true }), "whatsapp"), true);
  assert.equal(done(computeSteps({ ...fresh, ownerPhone: "5551234" }), "owner"), true);
});

test("AI step: local needs a reachable server, cloud needs a key; copy and anchor follow the provider", () => {
  assert.equal(done(computeSteps({ ...fresh, llm: { provider: "local", reachable: true } }), "ai"), true);
  const local = computeSteps({ ...fresh, llm: { provider: "local", reachable: false } }).steps.find((s) => s.id === "ai");
  assert.match(local.desc, /LM Studio/);
  assert.equal(local.action.anchor, "#s-LM_STUDIO_URL");
  const cloudNoKey = computeSteps({ ...fresh, llm: { provider: "openai", hasKey: false } });
  assert.equal(done(cloudNoKey, "ai"), false);
  assert.equal(cloudNoKey.steps.find((s) => s.id === "ai").action.anchor, "#s-LLM_API_KEY");
  assert.equal(done(computeSteps({ ...fresh, llm: { provider: "anthropic", hasKey: true } }), "ai"), true);
  assert.equal(done(computeSteps({ ...fresh, llm: undefined }), "ai"), false);
});

test("ready means all required steps; optional ones don't block and come after", () => {
  const all = { businessName: "A", services: "- x", scheduleSaved: true, kbLength: 100, testedChat: true, whatsapp: false, ownerPhone: "", llm: { provider: "local", reachable: true } };
  const r = computeSteps(all);
  assert.deepEqual([r.ready, r.requiredDone, r.allDone, r.nextId], [true, 5, false, "whatsapp"]);
  const everything = computeSteps({ ...all, whatsapp: true, ownerPhone: "1" });
  assert.deepEqual([everything.allDone, everything.nextId], [true, null]);
  const partial = computeSteps({ ...all, kbLength: 0, testedChat: false });
  assert.deepEqual([partial.ready, partial.nextId], [false, "kb"]);
});

test("every step has an action the UI can follow", () => {
  for (const s of computeSteps(fresh).steps) {
    assert.ok(s.title && s.desc && s.action.view && s.action.anchor && s.action.label, s.id);
  }
});
