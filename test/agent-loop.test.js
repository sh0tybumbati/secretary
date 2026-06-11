const { test } = require("node:test");
const assert = require("node:assert");
const { runAgent } = require("../llm");

test("loop runs a requested tool, threads the result, then returns text", async () => {
  const calls = [];
  // complete: first turn asks for a tool, second turn returns plain text.
  let turn = 0;
  const complete = async (messages) => {
    calls.push(messages.length);
    turn++;
    if (turn === 1) return { text: null, toolCalls: [{ id: "t1", name: "check_availability", args: { date: "2026-06-12" } }] };
    return { text: "You're booked!", toolCalls: [] };
  };
  const dispatched = [];
  const dispatch = async (name, args) => { dispatched.push({ name, args }); return { slots: ["10:00"] }; };

  const r = await runAgent({ messages: [{ role: "user", content: "hi" }], complete, dispatch, maxIterations: 4 });
  assert.equal(r.reply, "You're booked!");
  assert.equal(r.actions.length, 1);
  assert.equal(r.actions[0].name, "check_availability");
  assert.deepEqual(r.actions[0].result, { slots: ["10:00"] });
  assert.equal(dispatched.length, 1);
  assert.ok(calls[1] > calls[0]); // second completion sees more messages (tool result threaded)
});

test("loop enforces the iteration cap and forces a final text reply", async () => {
  let calls = 0;
  // Always asks for a tool; never returns text on its own.
  const complete = async (_m, tools) => {
    calls++;
    if (tools.length === 0) return { text: "final after cap", toolCalls: [] }; // forced final call
    return { text: null, toolCalls: [{ id: "x" + calls, name: "check_availability", args: { date: "d" } }] };
  };
  const dispatch = async () => ({ slots: [] });
  // schemas must be non-empty so the mock can distinguish normal calls from the forced final (tools=[])
  const schemas = [{ name: "check_availability", description: "check", parameters: { type: "object", properties: {}, required: [] } }];
  const r = await runAgent({ messages: [{ role: "user", content: "hi" }], complete, dispatch, maxIterations: 2, schemas });
  assert.equal(r.reply, "final after cap");
  assert.equal(r.actions.length, 2); // exactly maxIterations tool rounds
});

test("loop returns text immediately when no tools requested", async () => {
  const complete = async () => ({ text: "just chatting", toolCalls: [] });
  const dispatch = async () => ({});
  const r = await runAgent({ messages: [{ role: "user", content: "hi" }], complete, dispatch });
  assert.equal(r.reply, "just chatting");
  assert.equal(r.actions.length, 0);
});
