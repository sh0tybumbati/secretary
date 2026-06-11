// Provider-agnostic tool-execution loop.
// complete(messages, toolSchemas) -> { text, toolCalls:[{id,name,args}] }
// dispatch(name, args) -> result object (controller closure binds phone/channel)
async function runAgent({ messages, complete, dispatch, schemas = [], maxIterations = 4 }) {
  const actions = [];
  const working = messages.slice();

  for (let i = 0; i < maxIterations; i++) {
    const { text, toolCalls } = await complete(working, schemas);
    if (!toolCalls || toolCalls.length === 0) {
      return { reply: text || "", actions };
    }
    working.push({ role: "assistant", content: text || "", toolCalls });
    for (const call of toolCalls) {
      const result = await dispatch(call.name, call.args, call.id);
      actions.push({ name: call.name, args: call.args, result });
      working.push({ role: "tool", toolCallId: call.id, name: call.name, content: JSON.stringify(result) });
    }
  }

  // Cap reached: force a final completion WITHOUT tools so the user gets a reply.
  const final = await complete(working, []);
  return { reply: final.text || "", actions };
}

module.exports = { runAgent };
