// Tool calling for open instruct models (Llama 3, Qwen, Hermes...) over a plain chat function, with no native
// tool API needed from the runtime. Signatures go in <tools></tools> in the system prompt, calls come back as
// <tool_call>{"name": ..., "arguments": {...}}</tool_call>, results are fed back in <tool_response>. That tagged-JSON
// shape (popularised by Hermes) is familiar to most of these models; the parser also forgives the usual slips.
//
// makeTaggedComplete(rawCall) -> complete(messages, schemas) -> { text, toolCalls }
// rawCall(messages) -> the model's raw reply string (messages use only system / user / assistant roles).

function renderToolBlock(schemas, extra) {
  const tools = schemas.map((s) => ({ type: "function", function: { name: s.name, description: s.description, parameters: s.parameters } }));
  return `You can call functions to act for the customer. Function signatures are inside <tools></tools> XML tags. Never invent values: ask the customer for anything a function needs. Do not say something is done (booked, cancelled, escalated) until you have called the function and seen its result.
<tools>
${tools.map((t) => JSON.stringify(t)).join("\n")}
</tools>
To call a function, reply with ONLY this, one call at a time:
<tool_call>
{"name": "<function-name>", "arguments": {<args-dict>}}
</tool_call>
Results come back inside <tool_response></tool_response>. When no function is needed, just reply in plain text. Reply in the customer's language, and in English unless they write in another.${extra ? "\n" + extra : ""}`;
}

// A call whose function name was left out is matched to the one tool whose parameters fit its arguments.
function inferName(args, schemas) {
  if (!args || typeof args !== "object" || !schemas) return null;
  const keys = Object.keys(args);
  if (!keys.length) return null;
  const fit = schemas.filter((s) => {
    const props = Object.keys((s.parameters && s.parameters.properties) || {});
    const req = (s.parameters && s.parameters.required) || [];
    return keys.every((k) => props.includes(k)) && req.every((k) => keys.includes(k));
  });
  return fit.length === 1 ? fit[0].name : null;
}

function toCall(obj, schemas, n) {
  if (!obj || typeof obj !== "object") return null;
  let name = obj.name || obj.tool || obj.function;
  let args = obj.arguments || obj.args || obj.parameters;
  if (typeof args === "string") { try { args = JSON.parse(args); } catch (_) { args = null; } }
  if (!name) { name = inferName(args || obj, schemas); if (name && !args) args = obj; }
  if (typeof name !== "string") return null;
  return { id: "call-" + Date.now().toString(36) + n, name, args: args || {} };
}

const parseJson = (body) => {
  body = body.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const end = body.lastIndexOf("}");
  try { return JSON.parse(end >= 0 ? body.slice(0, end + 1) : body); } catch (_) { return null; }
};

// → { text, toolCalls:[{id,name,args}] }
function parseToolCalls(raw, schemas) {
  const out = String(raw || "");
  const calls = [];
  const re = /<tool_call>\s*([\s\S]*?)\s*(?:<\/tool_call>|$)/gi;
  let m;
  while ((m = re.exec(out))) { const c = toCall(parseJson(m[1]), schemas, calls.length); if (c) calls.push(c); }
  if (calls.length) return { text: out.slice(0, out.search(/<tool_call>/i)).trim(), toolCalls: calls };
  // The model sometimes drops the tags and answers with the bare JSON object.
  const bare = out.trim();
  if (bare.startsWith("{") || bare.startsWith("```")) {
    const c = toCall(parseJson(bare), schemas, 0);
    if (c) return { text: "", toolCalls: [c] };
  }
  // Or prose followed by the call as a bare object ("Let me check. {"tool": "check_availability", ...}").
  const inline = findInlineCall(out, schemas);
  if (inline) return { text: (out.slice(0, inline.start) + " " + out.slice(inline.end)).replace(/\s+/g, " ").trim(), toolCalls: [inline.call] };
  return { text: out.trim(), toolCalls: [] };
}

// First balanced {...} in the text that parses as a call to a tool we actually have.
function findInlineCall(out, schemas) {
  if (!schemas || !schemas.length) return null;
  const known = new Set(schemas.map((s) => s.name));
  for (let i = out.indexOf("{"); i >= 0; i = out.indexOf("{", i + 1)) {
    let depth = 0, str = false;
    for (let j = i; j < out.length; j++) {
      const ch = out[j];
      if (str) { if (ch === "\\") j++; else if (ch === '"') str = false; continue; }
      if (ch === '"') str = true;
      else if (ch === "{") depth++;
      else if (ch === "}" && --depth === 0) {
        let end = j + 1;
        const obj = parseJson(out.slice(i, end));
        const call = obj && toCall(obj, schemas, 0);
        if (call && known.has(call.name)) {
          while (out[end] === "}") end++;          // a stray extra closing brace after the call
          return { call, start: i, end };
        }
        break;
      }
    }
  }
  return null;
}

// internal messages -> plain system/user/assistant chat, with the tool block appended to the system prompt
function flatten(messages, schemas, extra) {
  const flat = messages.map((m) => {
    if (m.role === "assistant" && m.toolCalls && m.toolCalls.length) {
      const calls = m.toolCalls.map((c) => `<tool_call>\n${JSON.stringify({ name: c.name, arguments: c.args })}\n</tool_call>`).join("\n");
      return { role: "assistant", content: (m.content ? m.content + "\n" : "") + calls };
    }
    if (m.role === "tool") return { role: "user", content: `<tool_response>\n${JSON.stringify({ name: m.name, content: safe(m.content) })}\n</tool_response>` };
    return { role: m.role, content: m.content };
  });
  if (schemas && schemas.length) {
    const block = renderToolBlock(schemas, extra);
    // Tool block first: that is where these models were trained to find it, and it keeps the rules from
    // being buried under a long business prompt.
    if (flat[0] && flat[0].role === "system") flat[0] = { ...flat[0], content: block + "\n\n" + flat[0].content };
    else flat.unshift({ role: "system", content: block });
  }
  return flat;
}
function safe(s) { try { return JSON.parse(s); } catch (_) { return s; } }

// opts.extra:  app-specific rules appended to the tool block.
// opts.claims: [{ tool, re }] - small models like to say "I've booked it" without calling the function. When a
//   plain reply matches a claim whose tool wasn't called this turn, the model is told it hasn't happened and
//   asked once more, so a made-up confirmation never reaches the customer.
function makeTaggedComplete(rawCall, opts = {}) {
  return async function complete(messages, schemas) {
    const res = parseToolCalls(await rawCall(flatten(messages, schemas, opts.extra)), schemas);
    if (res.toolCalls.length || !opts.claims) return res;

    let from = messages.length - 1;
    while (from > 0 && messages[from].role !== "user") from--;       // this turn = everything after the customer's last message
    const called = new Set(messages.slice(from).flatMap((m) => (m.toolCalls || []).map((c) => c.name)));
    const miss = opts.claims.find((c) => c.re.test(res.text) && !called.has(c.tool) && schemas.some((s) => s.name === c.tool));
    if (!miss) return res;

    // The long business prompt pulls small models toward prose, but they call functions well from a short,
    // focused prompt. So turn the conversation into the one promised call there.
    const call = await extractCall(rawCall, miss.tool, messages, res.text, schemas);
    if (call) return { text: res.text, toolCalls: [call] };

    const retry = [...messages, { role: "assistant", content: res.text },
      { role: "user", content: `(System note, not from the customer) You said that, but you did not call ${miss.tool}, so it has NOT happened yet. If you still need details from the customer, ask for them and do not say it is done.` }];
    return parseToolCalls(await rawCall(flatten(retry, schemas, opts.extra)), schemas);
  };
}

// One focused pass: the recent conversation in, a single <tool_call> out. Null when the arguments can't be filled
// from what the customer actually said.
async function extractCall(rawCall, tool, messages, lastReply, schemas) {
  const schema = schemas.find((s) => s.name === tool);
  if (!schema) return null;
  const today = /^Today is [^\n]+/.exec((messages[0] && messages[0].content) || "");
  const talk = messages.filter((m) => (m.role === "user" || m.role === "assistant") && !(m.toolCalls && m.toolCalls.length) && m.content)
    .slice(-8).map((m) => `${m.role === "user" ? "Customer" : "Assistant"}: ${m.content}`).join("\n");
  const sys = `You turn a conversation into one function call. ${today ? today[0] + "\n" : ""}Use only facts the customer actually stated; never invent a value.
<tools>
${JSON.stringify({ type: "function", function: { name: schema.name, description: schema.description, parameters: schema.parameters } })}
</tools>
Reply with ONLY:
<tool_call>
{"name": "${tool}", "arguments": {<args-dict>}}
</tool_call>`;
  let raw;
  try { raw = await rawCall([{ role: "system", content: sys }, { role: "user", content: `${talk}\nAssistant: ${lastReply}\n\nWrite the ${tool} call.` }]); } catch (_) { return null; }
  const out = parseToolCalls(raw, [schema]).toolCalls.find((c) => c.name === tool);
  if (!out) return null;
  const req = (schema.parameters && schema.parameters.required) || [];
  const empty = (v) => v == null || String(v).trim() === "" || /^(unknown|n\/a|none|null|tbd)$/i.test(String(v).trim());
  return req.every((k) => !empty(out.args[k])) ? out : null;
}

module.exports = { makeTaggedComplete, parseToolCalls, renderToolBlock };
