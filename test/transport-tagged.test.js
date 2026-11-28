const test = require("node:test");
const assert = require("node:assert");
const { makeTaggedComplete, parseToolCalls } = require("../llm/transport-tagged");

const schemas = [
  { name: "escalate_to_human", description: "hand over", parameters: { type: "object", properties: { reason: {}, kind: {} }, required: ["reason"] } },
  { name: "book_appointment", description: "book", parameters: { type: "object", properties: { name: {}, service: {}, date: {}, time: {} }, required: ["name", "service", "date", "time"] } },
];

test("parses tagged tool calls and keeps the text before them", () => {
  const r = parseToolCalls('Sure!\n<tool_call>\n{"name":"book_appointment","arguments":{"name":"Maya"}}\n</tool_call>', schemas);
  assert.strictEqual(r.text, "Sure!");
  assert.deepStrictEqual(r.toolCalls.map((c) => [c.name, c.args]), [["book_appointment", { name: "Maya" }]]);
});

test("accepts a bare JSON call, an unclosed tag and a dangling tag", () => {
  assert.strictEqual(parseToolCalls('{"name":"escalate_to_human","arguments":{"reason":"x"}}', schemas).toolCalls[0].name, "escalate_to_human");
  assert.strictEqual(parseToolCalls('<tool_call>{"name":"escalate_to_human","arguments":{"reason":"x"}}', schemas).toolCalls.length, 1);
  assert.strictEqual(parseToolCalls('{"name":"escalate_to_human","arguments":{"reason":"x"}}\n<tool_call>', schemas).toolCalls.length, 1);
});

test("infers the function when the model leaves its name out", () => {
  const r = parseToolCalls('<tool_call>{"reason":"charged twice","kind":"complaint"}</tool_call>', schemas);
  assert.strictEqual(r.toolCalls[0].name, "escalate_to_human");
  assert.deepStrictEqual(r.toolCalls[0].args, { reason: "charged twice", kind: "complaint" });
});

test("plain text and unfittable JSON are not tool calls", () => {
  assert.deepStrictEqual(parseToolCalls("Hello there", schemas), { text: "Hello there", toolCalls: [] });
  assert.strictEqual(parseToolCalls('{"foo":1}', schemas).toolCalls.length, 0);
});

test("the tool block goes first in the system prompt and results come back as tool_response", async () => {
  let seen;
  const complete = makeTaggedComplete(async (flat) => { seen = flat; return "ok"; });
  await complete([
    { role: "system", content: "BUSINESS" },
    { role: "user", content: "hi" },
    { role: "assistant", content: "", toolCalls: [{ id: "1", name: "book_appointment", args: { name: "A" } }] },
    { role: "tool", toolCallId: "1", name: "book_appointment", content: JSON.stringify({ booked: true }) },
  ], schemas);
  assert.ok(seen[0].content.startsWith("You can call functions"));
  assert.ok(seen[0].content.includes("<tools>") && seen[0].content.endsWith("BUSINESS"));
  assert.match(seen[2].content, /<tool_call>[\s\S]*book_appointment/);
  assert.match(seen[3].content, /<tool_response>[\s\S]*"booked":true/);
});

const claims = [{ tool: "book_appointment", re: /\bbooked\b/i }];

test("a claimed-but-uncalled action is turned into the real call by a focused pass", async () => {
  const outs = ["Great, I've booked it!", '<tool_call>{"name":"book_appointment","arguments":{"name":"Maya","service":"Haircut","date":"2026-12-14","time":"14:00"}}</tool_call>'];
  const prompts = [];
  const complete = makeTaggedComplete(async (flat) => { prompts.push(flat); return outs.shift(); }, { claims });
  const r = await complete([{ role: "system", content: "Today is Friday." }, { role: "user", content: "Haircut Dec 14 2pm, I'm Maya" }], schemas);
  assert.strictEqual(r.toolCalls[0].name, "book_appointment");
  assert.strictEqual(r.toolCalls[0].args.name, "Maya");
  assert.ok(prompts[1][0].content.includes("Today is Friday.") && prompts[1][0].content.length < 1200, "extraction prompt is short and dated");
});

test("no claim guard when the tool was already called this turn, or the extraction is incomplete", async () => {
  let n = 0;
  const done = makeTaggedComplete(async () => { n++; return "All booked!"; }, { claims });
  const r = await done([{ role: "user", content: "go" }, { role: "assistant", content: "", toolCalls: [{ id: "1", name: "book_appointment", args: {} }] }, { role: "tool", toolCallId: "1", name: "book_appointment", content: "{}" }], schemas);
  assert.strictEqual(n, 1); assert.strictEqual(r.toolCalls.length, 0);

  const outs = ["Booked it!", '<tool_call>{"name":"book_appointment","arguments":{"name":"Maya","service":"","date":"2026-12-14","time":"14:00"}}</tool_call>', "Which service would you like?"];
  const partial = makeTaggedComplete(async () => outs.shift(), { claims });
  const r2 = await partial([{ role: "user", content: "book me" }], schemas);
  assert.strictEqual(r2.toolCalls.length, 0);
  assert.strictEqual(r2.text, "Which service would you like?");
});

test("finds a call written inline after prose, and never shows the JSON to the customer", () => {
  const avail = [{ name: "check_availability", description: "x", parameters: { type: "object", properties: { date: {}, service: {} }, required: ["date"] } }];
  const r = parseToolCalls('Let me check our availability. {"tool": "check_availability", "args": {"date": "2026-11-28", "service": "Cut"}}}', avail);
  assert.deepStrictEqual(r.toolCalls.map((c) => [c.name, c.args]), [["check_availability", { date: "2026-11-28", service: "Cut" }]]);
  assert.strictEqual(r.text, "Let me check our availability.");
});

test("ignores JSON in prose that is not a call to one of our tools", () => {
  const r = parseToolCalls('Our hours are {"open": "9am"} daily. Or {"name": "made_up_tool", "arguments": {}}', schemas);
  assert.strictEqual(r.toolCalls.length, 0);
  assert.match(r.text, /Our hours/);
});
