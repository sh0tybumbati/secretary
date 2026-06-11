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
