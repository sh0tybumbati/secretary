// ── Schema converters (tools.js JSON Schema -> provider wire shape) ──────────
function toOpenAITools(schemas) {
  return schemas.map((s) => ({ type: "function", function: { name: s.name, description: s.description, parameters: s.parameters } }));
}
function toAnthropicTools(schemas) {
  return schemas.map((s) => ({ name: s.name, description: s.description, input_schema: s.parameters }));
}
function toGeminiTools(schemas) {
  return [{ functionDeclarations: schemas.map((s) => ({ name: s.name, description: s.description, parameters: s.parameters })) }];
}

// ── Response normalizers (provider wire shape -> internal shape) ─────────────
function normalizeOpenAI(resp) {
  const msg = resp.choices?.[0]?.message || {};
  const calls = (msg.tool_calls || []).map((c) => ({
    id: c.id, name: c.function.name,
    args: safeJson(c.function.arguments),
  }));
  return { text: msg.content || null, toolCalls: calls };
}
function normalizeAnthropic(resp) {
  const blocks = resp.content || [];
  const text = blocks.filter((b) => b.type === "text").map((b) => b.text).join("").trim() || null;
  const calls = blocks.filter((b) => b.type === "tool_use").map((b) => ({ id: b.id, name: b.name, args: b.input || {} }));
  return { text, toolCalls: calls };
}
function normalizeGemini(resp) {
  const parts = resp.candidates?.[0]?.content?.parts || [];
  const text = parts.filter((p) => p.text).map((p) => p.text).join("").trim() || null;
  const calls = parts.filter((p) => p.functionCall).map((p, i) => ({
    id: "g" + i, name: p.functionCall.name, args: p.functionCall.args || {},
  }));
  return { text, toolCalls: calls };
}

function safeJson(s) { try { return JSON.parse(s); } catch (_) { return {}; } }

// ── Message translators (internal messages -> provider wire messages) ────────
// OpenAI: assistant tool_calls + role:"tool" results.
function toOpenAIMessages(messages) {
  return messages.map((m) => {
    if (m.role === "assistant" && m.toolCalls?.length) {
      return { role: "assistant", content: m.content || null,
        tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) };
    }
    if (m.role === "tool") return { role: "tool", tool_call_id: m.toolCallId, content: m.content };
    return { role: m.role, content: m.content };
  });
}
// Anthropic: system is a top-level param; tool_use/tool_result are content blocks.
function toAnthropicMessages(messages) {
  const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const out = [];
  for (const m of messages) {
    if (m.role === "system") continue;
    if (m.role === "assistant" && m.toolCalls?.length) {
      const content = [];
      if (m.content) content.push({ type: "text", text: m.content });
      for (const c of m.toolCalls) content.push({ type: "tool_use", id: c.id, name: c.name, input: c.args });
      out.push({ role: "assistant", content });
    } else if (m.role === "tool") {
      out.push({ role: "user", content: [{ type: "tool_result", tool_use_id: m.toolCallId, content: m.content }] });
    } else {
      out.push({ role: m.role, content: m.content });
    }
  }
  return { system, messages: out };
}
// Gemini: roles are "user"/"model"; tool calls/results are functionCall/functionResponse parts.
function toGeminiContents(messages) {
  const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const contents = [];
  for (const m of messages) {
    if (m.role === "system") continue;
    if (m.role === "assistant" && m.toolCalls?.length) {
      contents.push({ role: "model", parts: m.toolCalls.map((c) => ({ functionCall: { name: c.name, args: c.args } })) });
    } else if (m.role === "tool") {
      contents.push({ role: "user", parts: [{ functionResponse: { name: m.name, response: { result: m.content } } }] });
    } else {
      contents.push({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] });
    }
  }
  return { system, contents };
}

module.exports = {
  toOpenAITools, toAnthropicTools, toGeminiTools,
  normalizeOpenAI, normalizeAnthropic, normalizeGemini,
  toOpenAIMessages, toAnthropicMessages, toGeminiContents,
};
