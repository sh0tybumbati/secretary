function renderToolPrompt(schemas) {
  if (!schemas.length) return "";
  const lines = schemas.map((s) => `- ${s.name}: ${s.description}\n  args schema: ${JSON.stringify(s.parameters.properties)}; required: ${JSON.stringify(s.parameters.required || [])}`);
  return `

AVAILABLE TOOLS — you may call one by replying with ONLY a fenced block:
\`\`\`action
{"tool": "<name>", "args": { ... }}
\`\`\`
Reply with normal text when you do NOT need a tool. Call one tool at a time.

${lines.join("\n")}`;
}

function parseAction(text) {
  if (!text) return { text: "", toolCalls: [] };
  // Prefer a fenced ```action block.
  const fenced = /```(?:action)?\s*({[\s\S]*?})\s*```/i.exec(text);
  const candidate = fenced ? fenced[1] : null;
  const tryParse = (raw) => {
    try {
      const obj = JSON.parse(raw);
      if (obj && typeof obj.tool === "string") {
        return [{ id: "json-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: obj.tool, args: obj.args || {} }];
      }
    } catch (_) {}
    return null;
  };
  let calls = candidate ? tryParse(candidate) : null;
  // Fallback: a bare action object as the entire reply.
  if (!calls) {
    const bare = text.trim();
    if (bare.startsWith("{") && bare.includes('"tool"')) calls = tryParse(bare);
  }
  if (calls) return { text: fenced ? text.slice(0, fenced.index).trim() : "", toolCalls: calls };
  return { text: text.trim(), toolCalls: [] };
}

// Convert canonical messages into a plain chat array the raw model understands,
// folding assistant tool-calls + tool results into readable text turns.
function flatten(messages) {
  return messages.map((m) => {
    if (m.role === "assistant" && m.toolCalls && m.toolCalls.length) {
      const c = m.toolCalls[0];
      return { role: "assistant", content: `\`\`\`action\n${JSON.stringify({ tool: c.name, args: c.args })}\n\`\`\`` };
    }
    if (m.role === "tool") {
      return { role: "user", content: `TOOL RESULT (${m.name}): ${m.content}` };
    }
    return { role: m.role, content: m.content };
  });
}

// rawCall(messages) -> raw assistant string. Returns a `complete()` function.
function makeJsonComplete(rawCall) {
  return async function complete(messages, schemas) {
    const flat = flatten(messages);
    if (schemas && schemas.length) {
      if (flat[0] && flat[0].role === "system") {
        flat[0] = { ...flat[0], content: flat[0].content + renderToolPrompt(schemas) };
      } else {
        flat.unshift({ role: "system", content: renderToolPrompt(schemas).trimStart() });
      }
    }
    const raw = await rawCall(flat);
    return parseAction(raw);
  };
}

module.exports = { makeJsonComplete, parseAction, renderToolPrompt };
