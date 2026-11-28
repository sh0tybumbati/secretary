# Which model for the in-browser demo AI?

Hisho's real customer prompt (about 2,200 tokens with the tool block) and real tools, 8 scripted customer chats
(greeting, price, policy, one-shot booking, multi-step booking, complaint, unknown service, after-hours request),
each run 3 times, temperature 0.4. A run passes when the right tool is called with the right arguments (a booking
only counts if the appointment really exists afterwards). 24 runs per model, November 2026.

The model answers came from Ollama's builds of each model (4-bit, close to the WebLLM q4f16 builds), run through the
same in-page server, prompts and tagged tool-call transport as the demo. Speeds are Ollama on an AMD Strix Halo.

| Model | Score | Booking (one-shot / multi-step) | Complaint | Unknown service | ~tokens/s |
|---|---|---|---|---|---|
| **Llama 3.1 8B Instruct** | **22/24, then 24/24** | 3/3, 3/3 | 3/3 | 1/3, then 3/3 | 40 |
| Qwen3 8B | 20/24 | 2/3, 3/3 | 3/3 | 0/3 | 37 |
| Qwen2.5 7B | 19/24 | 2/3, 3/3 | 3/3 | 0/3 | 43 |
| Hermes 3 8B | 17-19/24 | 1-3/3, 1-2/3 | 3/3 | 0/3 | 41 |
| Llama 3.2 3B Instruct | 18/24 | 3/3, 2/3 | 2/3 | 0/3 | 71 |
| Hermes 3 3B | 17/24 | 2/3, 0-1/3 | 2-3/3 | 0/3 | 60-70 |
| Qwen3 4B | 17/24 | 0/3, 0/3 | 3/3 | 3/3 | 60 |

Chosen: **Llama 3.1 8B** (large) and **Llama 3.2 3B** (small).

What moved the numbers: speaking a tagged `<tool_call>` format, a "when to call which tool" block at the top of the
prompt, imperative tool descriptions, and a guard for models that say "I've booked it" without calling the tool
(`llm/transport-tagged.js`). Hermes 3 8B went from 50% (8/16) to about 75% with those; before them the models mostly narrated actions
instead of performing them. All rows above are with the final prompts. Differences of one or two runs are noise
(Llama 3.1 8B itself moved from 22 to 24).

Not covered: WebGPU itself. On the machine used (AMD RDNA 3.5, Mesa 26.2, Chromium 155) WebGPU hangs the GPU on
prompts longer than a few hundred tokens (`ring gfx_0.0.0 timeout` in the kernel log), so the full prompt could not
be run in the browser there. Short prompts load and answer fine (3B about 50-60 tokens/s, 8B about 34). The demo
falls back to the scripted assistant if the GPU gives out. Reproduce with `bench.mjs` in this folder.
