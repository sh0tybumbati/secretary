const { test } = require("node:test");
const assert = require("node:assert");
const { makeJsonComplete, parseAction, renderToolPrompt } = require("../llm/transport-json");

test("parseAction extracts a fenced action block", () => {
  const out = parseAction('Sure!\n```action\n{"tool":"check_availability","args":{"date":"2026-06-12"}}\n```');
  assert.equal(out.toolCalls.length, 1);
  assert.equal(out.toolCalls[0].name, "check_availability");
  assert.deepEqual(out.toolCalls[0].args, { date: "2026-06-12" });
});

test("parseAction tolerates an unfenced JSON action object", () => {
  const out = parseAction('{"tool":"escalate_to_human","args":{"reason":"upset"}}');
  assert.equal(out.toolCalls[0].name, "escalate_to_human");
});

test("parseAction returns plain text when no action present", () => {
  const out = parseAction("Hello, how can I help?");
  assert.equal(out.text, "Hello, how can I help?");
  assert.equal(out.toolCalls.length, 0);
});

test("makeJsonComplete injects tool docs and parses the model's reply", async () => {
  const seen = {};
  const rawCall = async (messages) => { seen.messages = messages; return '```action\n{"tool":"x","args":{}}\n```'; };
  const complete = makeJsonComplete(rawCall);
  const schemas = [{ name: "x", description: "do x", parameters: { type: "object", properties: {}, required: [] } }];
  const out = await complete([{ role: "system", content: "Base." }, { role: "user", content: "go" }], schemas);
  assert.equal(out.toolCalls[0].name, "x");
  // tool docs were appended to the system message
  assert.match(seen.messages[0].content, /AVAILABLE TOOLS/);
  assert.match(seen.messages[0].content, /"tool"/);
});

test("makeJsonComplete renders tool results back as readable text", async () => {
  const seen = {};
  const rawCall = async (messages) => { seen.messages = messages; return "All set!"; };
  const complete = makeJsonComplete(rawCall);
  const messages = [
    { role: "system", content: "Base." },
    { role: "user", content: "book it" },
    { role: "assistant", content: "", toolCalls: [{ id: "t1", name: "book_appointment", args: {} }] },
    { role: "tool", toolCallId: "t1", name: "book_appointment", content: '{"booked":true}' },
  ];
  const out = await complete(messages, []);
  assert.equal(out.text, "All set!");
  const joined = seen.messages.map((m) => m.content).join("\n");
  assert.match(joined, /TOOL RESULT \(book_appointment\)/);
});

const { normalizeOpenAI, normalizeAnthropic, normalizeGemini,
        toOpenAITools, toAnthropicTools, toGeminiTools } = require("../llm/transport-native");

test("normalizeOpenAI maps tool_calls to the internal shape", () => {
  const resp = { choices: [{ message: { content: null, tool_calls: [
    { id: "c1", function: { name: "check_availability", arguments: '{"date":"2026-06-12"}' } },
  ] } }] };
  const out = normalizeOpenAI(resp);
  assert.equal(out.toolCalls[0].name, "check_availability");
  assert.deepEqual(out.toolCalls[0].args, { date: "2026-06-12" });
});

test("normalizeOpenAI returns plain text when no tool_calls", () => {
  const out = normalizeOpenAI({ choices: [{ message: { content: "hi there" } }] });
  assert.equal(out.text, "hi there");
  assert.equal(out.toolCalls.length, 0);
});

test("normalizeAnthropic maps tool_use blocks", () => {
  const resp = { content: [
    { type: "text", text: "let me check" },
    { type: "tool_use", id: "tu1", name: "book_appointment", input: { name: "A" } },
  ] };
  const out = normalizeAnthropic(resp);
  assert.equal(out.toolCalls[0].name, "book_appointment");
  assert.deepEqual(out.toolCalls[0].args, { name: "A" });
});

test("normalizeGemini maps functionCall parts", () => {
  const resp = { candidates: [{ content: { parts: [
    { functionCall: { name: "cancel_appointment", args: { id: "a" } } },
  ] } }] };
  const out = normalizeGemini(resp);
  assert.equal(out.toolCalls[0].name, "cancel_appointment");
  assert.deepEqual(out.toolCalls[0].args, { id: "a" });
});

test("tool schema converters produce each provider's wire shape", () => {
  const schemas = [{ name: "x", description: "do x", parameters: { type: "object", properties: { a: { type: "string" } }, required: ["a"] } }];
  assert.equal(toOpenAITools(schemas)[0].type, "function");
  assert.equal(toOpenAITools(schemas)[0].function.name, "x");
  assert.equal(toAnthropicTools(schemas)[0].name, "x");
  assert.ok(toAnthropicTools(schemas)[0].input_schema);
  assert.equal(toGeminiTools(schemas)[0].functionDeclarations[0].name, "x");
});

const { defaultMode, isToolsError, makeCapabilityCache } = require("../llm/capability");

test("defaultMode: cloud providers native, local json", () => {
  assert.equal(defaultMode("openai"), "native");
  assert.equal(defaultMode("nvidia"), "native");
  assert.equal(defaultMode("anthropic"), "native");
  assert.equal(defaultMode("gemini"), "native");
  assert.equal(defaultMode("local"), "json");
});

test("isToolsError detects tools-shaped failures", () => {
  assert.equal(isToolsError({ response: { status: 400, data: { error: { message: "tools not supported" } } } }), true);
  assert.equal(isToolsError({ response: { status: 422, data: "function calling unavailable" } }), true);
  assert.equal(isToolsError({ response: { status: 500, data: "server boom" } }), false);
  assert.equal(isToolsError({ message: "network down" }), false);
});

test("capability cache remembers a downgrade per provider+model", () => {
  const cache = makeCapabilityCache();
  assert.equal(cache.mode("openai", "gpt-x"), "native");
  cache.downgrade("openai", "gpt-x");
  assert.equal(cache.mode("openai", "gpt-x"), "json");
  assert.equal(cache.mode("openai", "other"), "native"); // scoped to model
});

const { makeComplete } = require("../llm/factory");

test("factory uses native, and downgrades to json on a tools-error then retries", async () => {
  const cache = makeCapabilityCache();
  let nativeCalls = 0, jsonCalls = 0;
  const nativeComplete = async () => { nativeCalls++; const e = new Error("bad"); e.response = { status: 400, data: { error: { message: "tools not supported" } } }; throw e; };
  const jsonComplete = async () => { jsonCalls++; return { text: "ok via json", toolCalls: [] }; };
  const complete = makeComplete({
    provider: "openai", model: "gpt-x", cache,
    buildNative: () => nativeComplete, buildJson: () => jsonComplete,
  });
  const out = await complete([{ role: "user", content: "hi" }], []);
  assert.equal(out.text, "ok via json");
  assert.equal(nativeCalls, 1);
  assert.equal(jsonCalls, 1);
  // a subsequent call goes straight to json (cached downgrade)
  await complete([{ role: "user", content: "again" }], []);
  assert.equal(nativeCalls, 1);
  assert.equal(jsonCalls, 2);
});

test("factory uses json transport directly for local provider", async () => {
  const cache = makeCapabilityCache();
  let jsonCalls = 0;
  const complete = makeComplete({
    provider: "local", model: "local-model", cache,
    buildNative: () => { throw new Error("should not build native"); },
    buildJson: () => async () => { jsonCalls++; return { text: "local ok", toolCalls: [] }; },
  });
  const out = await complete([{ role: "user", content: "hi" }], []);
  assert.equal(out.text, "local ok");
  assert.equal(jsonCalls, 1);
});
