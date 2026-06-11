# Tool-Calling Rebuild — Design

**Date:** 2026-06-11
**Status:** Implemented (2026-06-12)
**Author:** Secretary maintainers + Claude

## 1. Problem

Secretary's LLM does not *call tools*. It emits magic text tags inside its reply
(`[BOOK:{…}]`, `[ESCALATE]`, `[ADD_KB:…]`, `[REPLACE_KB:…]`) which are scraped
back out with regex in three places (`/webhook`, `/admin/chat`, `/admin/simulate`).

This has three consequences:

1. **Fragility.** A malformed tag — a stray newline inside the braces, a missing
   bracket, the model wrapping it in a code fence — silently drops the action.
   `extractBookData` already carries a regex fallback *for the JSON parse of a
   single tag*, which is evidence of how often the happy path fails.
2. **Capability ceiling.** Tags are one-shot, fire-and-forget. The model can't
   *look something up* and then react to the result. This is why the customer
   prompt literally says *"Never make up availability — tell them the team will
   confirm"*: the bot has no way to read state mid-conversation.
3. **Claimed-but-fake actions.** The customer prompt advertises
   reschedule/cancel, but only a `[BOOK:]` tag exists. There is no mechanism to
   modify or delete an appointment from a customer message.

## 2. Goals

- Replace tag-scraping with a real **tool-execution loop**: model requests a
  tool → we run it → feed the result back → model continues until it returns a
  plain reply.
- Work across **all current providers** (local, openai, anthropic, gemini,
  nvidia) via a **hybrid** strategy: native function-calling where supported,
  a prompted JSON-action protocol as fallback.
- Ship the **full secretary toolkit**: `check_availability`, `book_appointment`,
  `reschedule_appointment`, `cancel_appointment`, `lookup_appointment`,
  `escalate_to_human`, `save_customer_note` (customer channel) and `add_kb`,
  `replace_kb` (owner channel).
- Extract two focused modules from the 1,105-line `index.js`: an `llm/` adapter
  and a `tools.js` registry.

## 3. Non-Goals (deferred to later tracks)

- **Google Calendar / external calendar** integration. `check_availability`
  operates on `appointments.json` + business-hours parsing only.
- **Payments/deposits** wired into booking.
- **RAG / embeddings** for the knowledge base (KB stays inline in the prompt).
- **Shared-inbox live takeover** for escalations (still notifies the owner as
  today).
- Streaming responses.

## 4. Architecture

### 4.1 Module layout

```
index.js              # Express app, routes, persistence helpers (slimmed)
llm/
  index.js            # runAgent(): the provider-agnostic tool loop
  transport-native.js # native function-calling per provider
  transport-json.js   # prompted JSON-action fallback
  capability.js       # per-model native/fallback decision + cache
tools.js              # tool definitions (JSON schema) + dispatch + channel sets
```

`index.js` keeps owning Express, the data-file helpers (`loadAppointments`,
`saveAppointments`, …), and the system-prompt builders. The new modules import
those helpers; they do not duplicate persistence.

### 4.2 The agent loop — `runAgent(messages, { channel, maxTokens, temperature, phone })`

Single entry point that replaces the three `callLLM(...)` + tag-scrape blocks.

```
1. tools = toolsForChannel(channel)            // customer | owner
2. loop up to MAX_TOOL_ITERATIONS (default 4):
     a. response = transport.complete(messages, tools)   // native or json
     b. if response has no tool calls:
            return { reply: response.text, actions }      // DONE
     c. for each tool call:
            result = dispatchTool(name, args, { phone, channel })
            actions.push({ name, args, result })
            append the tool call + its result to `messages`
3. if loop exhausts: return last text (or a safe fallback reply) + actions
```

`actions` is returned so callers can do channel-specific side effects (e.g. the
webhook calls `notifyEscalation` when an `escalate_to_human` action is present;
the simulator surfaces `book_appointment` results as confirmation cards — exactly
what the current `bookings`/`escalated` response fields do).

`MAX_TOOL_ITERATIONS = 4` bounds latency and cost. Hitting the cap is logged and
returns the model's last text so the customer always gets *a* reply.

### 4.3 Hybrid transport selection (Approach A + error-triggered downgrade)

`capability.js` decides native vs. JSON per `(provider, model)`:

- **Default by provider:** `openai`, `nvidia`, `anthropic`, `gemini` → native.
  `local` → JSON fallback.
- **Error-triggered downgrade:** if a native call throws a *tools-shaped* error
  (HTTP 400/422 mentioning `tools`/`function`, or the provider's "tools not
  supported" message), we cache `(provider, model) → json` in-memory and retry
  the same turn via the JSON transport. No probe round-trip on the happy path.
- The cache is process-memory only (a `Map`), reset on restart. A model that
  gains/loses tool support is re-evaluated next boot.

**Both transports return the same internal shape**, so the loop above is
transport-agnostic:

```js
{ text: string|null, toolCalls: [{ id, name, args }] }
```

### 4.4 Native transport (`transport-native.js`)

Three wire formats behind one function:

- **OpenAI-compatible** (`openai`, `nvidia`, `groq`, `local`): `tools: [{type:
  "function", function: {...}}]`, `tool_choice: "auto"`. Tool calls come back in
  `choices[0].message.tool_calls`; results are appended as
  `{role:"tool", tool_call_id, content}`.
- **Anthropic:** `tools: [{name, description, input_schema}]`. Tool calls arrive
  as `content` blocks of `type:"tool_use"`; results go back as a `user` message
  containing `tool_result` blocks.
- **Gemini:** `tools:[{functionDeclarations:[…]}]`; `functionCall` parts in the
  response; results returned as `functionResponse` parts.

A small per-provider translation maps each wire format to/from the internal
shape. The JSON-Schema tool definitions in `tools.js` are the single source of
truth; each native adapter reshapes them to its wire format.

### 4.5 JSON fallback transport (`transport-json.js`)

For models without native tools (default: `local`). The tool catalog is rendered
into the system prompt as an instruction block, and the model is told to reply
with **either** a normal message **or** a single fenced action:

````
```action
{"tool": "check_availability", "args": {"date": "2026-06-12"}}
```
````

The transport parses the first ` ```action ` block (tolerant of missing fences,
matching today's defensiveness). Tool *results* are fed back as a system/user
note: `TOOL RESULT (check_availability): { … }` and the loop continues. If no
action block is present, the text is the final reply.

This is strictly more robust than today's tags: one well-known wrapper, one
parser, structured args — and it is the *fallback*, not the primary path for
cloud providers.

## 5. Tool registry (`tools.js`)

Each tool: `{ name, description, parameters (JSON Schema), channels, handler }`.
`toolsForChannel(channel)` filters by the `channels` array.

| Tool | Channels | Handler does |
|------|----------|--------------|
| `check_availability` | customer | Returns open slots for a date (§6). |
| `book_appointment` | customer | Creates appt in `appointments.json` (reuses `processBookTag`'s creation logic, refactored into a plain `createAppointment(data, phone)`); returns the created record. |
| `reschedule_appointment` | customer | Finds the caller's appt by id or by (service+date) match; updates date/time after a re-availability check; returns updated record or a not-found error the model can relay. |
| `cancel_appointment` | customer | Soft-cancels the caller's appt by setting `status:"cancelled"` (row retained for history/CRM, excluded from availability); returns confirmation. |
| `lookup_appointment` | customer | Returns the caller's upcoming appointment(s) for `phone` so the model can reference them before reschedule/cancel. |
| `escalate_to_human` | customer | Pushes to the pending queue (today's `[ESCALATE]` behavior); returns `{escalated:true}`. The caller (webhook) fires `notifyEscalation`. |
| `save_customer_note` | customer | Appends a free-text note to the customer's account record (§7). |
| `add_kb` | owner | Appends raw fact to KB file (today's `[ADD_KB:]`). |
| `replace_kb` | owner | Overwrites KB file with merged content (today's `[REPLACE_KB:]`). |

**Safety scoping:** customer-channel handlers only ever read/write appointments
**for the calling `phone`** — passed by the loop, never taken from model args —
so the model cannot look up or cancel another customer's booking. This enforces
the existing prompt rule *"Never share other customers' information"* in code
rather than by request.

`dispatchTool` validates args against the tool's JSON Schema before calling the
handler; a schema violation returns a structured error to the model
(`{error: "..."}`) instead of throwing, so the model can self-correct within the
loop.

## 6. `check_availability` (no external calendar)

Inputs: `date` (YYYY-MM-DD), optional `service`.
Logic:
1. Parse `BUSINESS_HOURS` into open/close times (best-effort; fall back to a
   configurable default window, e.g. 09:00–18:00, when unparseable).
2. Generate candidate slots on a fixed interval (default 30 min, configurable via
   `SLOT_MINUTES`).
3. Subtract slots already taken in `appointments.json` for that date
   (non-cancelled).
4. Return up to N open slots `[{time, available:true}]`.

This makes the bot able to **offer real times and avoid double-booking** —
without any third-party dependency. The Google Calendar track later swaps this
one handler's data source.

### Booking-confirmation policy (decision)

Because the bot can now verify a slot, it can confirm directly. We gate this with
a setting:

- `AUTO_CONFIRM=true` (default): bot books the verified slot and confirms.
- `AUTO_CONFIRM=false`: bot says the team will confirm (today's behavior),
  still records the appointment as pending.

This preserves the old safety net for owners who want it while unlocking the
real-secretary experience by default.

## 7. Customer memory injection

`save_customer_note(note)` appends `{ts, note}` to the caller's record in the
accounts store (the existing `/admin/accounts` data). On each customer turn,
`getCustomerSystemPrompt()` gains a **CUSTOMER CONTEXT** block built from that
record: name (if known), past/upcoming appointments for `phone`, and saved notes.
This is the minimal memory needed for the toolkit; the full CRM track expands it
later. No new store is introduced.

## 8. Integration points

All three call sites swap `callLLM(...)` + regex scrape for `runAgent(...)`:

- **`/webhook`** → `runAgent(messages, {channel:"customer", phone:from, temperature:0.35, maxTokens:300})`.
  React to returned `actions`: send reply, and if an `escalate_to_human` action
  is present, call `notifyEscalation` + push pending (preserving current logic).
  The feedback-rating shortcut (numeric reply after a feedback request) stays
  *before* the agent call, unchanged.
- **`/admin/chat`** → `runAgent(messages, {channel:"owner", maxTokens:1000})`.
  The `add_kb`/`replace_kb` actions set the response's `kbAdded` flag. The
  existing heuristic that auto-saves behavioural instructions stays as-is.
- **`/admin/simulate`** → same as webhook but channel `customer`, writing to the
  simulator's throwaway session; returns `reply`, `bookings` (from
  `book_appointment` actions), and `escalated` (from `escalate_to_human`) so the
  preview UI is unchanged.

The provider auth/baseURL/request logic currently inside
`callOpenAICompat/callAnthropic/callGemini` is reused by the native transport,
**extended to accept an optional `tools` argument** (today they send a no-tools
body). The existing no-tools `callLLM` stays available for any internal
completion that doesn't need tools. The legacy tag-scraping functions
(`processBookTag`, the inline `[ESCALATE]`/`[ADD_KB]`/`[REPLACE_KB]` regexes) are
removed once the three call sites are migrated.

## 9. Backward compatibility & migration

- **Data files unchanged.** Same `appointments.json`, accounts, KB file, pending
  queue. No migration of stored data.
- **Settings:** new optional `AUTO_CONFIRM` (default `true`), `SLOT_MINUTES`
  (default `30`), `MAX_TOOL_ITERATIONS` (default `4`) added to
  `/admin/settings` + the settings UI + `_.env.example.txt`. All have safe
  defaults so existing `.env` files keep working.
- **Transition:** the tag-scraping path is deleted in the same change, not run in
  parallel — keeping both would reintroduce the fragility we're removing. The
  test plan (§10) covers the swap.

## 10. Testing

- **Unit (tools):** each handler tested against a temp `appointments.json`
  fixture — book creates, reschedule updates, cancel removes, lookup scopes to
  `phone`, check_availability subtracts taken slots, cross-customer access is
  refused.
- **Unit (transports):** feed canned provider responses (an OpenAI `tool_calls`
  payload, an Anthropic `tool_use` block, a Gemini `functionCall`, a JSON
  ```action``` block) and assert each normalizes to the same internal shape.
- **Loop:** a mock transport scripted to request a tool then return text; assert
  the loop executes the tool, threads the result, and terminates; assert the cap
  is enforced.
- **Capability downgrade:** a mock native transport that throws a tools-shaped
  400; assert one cached downgrade to JSON and a successful retry.
- **Integration (live, opt-in):** with the NVIDIA key already in `.env`, run a
  scripted "book me a haircut Friday 2pm" through `/admin/simulate` and assert an
  appointment row appears. (Mirrors how the NVIDIA live-fetch was verified.)

## 11. Rollout / phasing

1. Scaffold `tools.js` + `llm/` modules; move `createAppointment` out of
   `processBookTag`.
2. Implement JSON fallback transport + loop; wire **`/admin/simulate`** first
   (safest, no real WhatsApp traffic) and verify end-to-end on `local` + nvidia.
3. Implement native transports (OpenAI-family, then Anthropic, then Gemini).
4. Migrate `/webhook` and `/admin/chat`; delete tag-scraping.
5. Add `check_availability` + memory injection + `AUTO_CONFIRM`; settings UI.

Each phase is independently verifiable; the simulator is the safety harness
throughout.

## Open decisions for reviewer

- **`AUTO_CONFIRM` default** — proposed `true` (bot confirms verified slots). Flip
  to `false` if you'd rather keep the human-confirm safety net as the default.
- **Slot interval** — proposed 30 min default. Adjust if your services are longer.
