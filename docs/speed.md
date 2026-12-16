# Speed

## Why it's faster than plain llama.cpp

Redline starts llama-server with flags measured on this machine, not the defaults:

- q8_0 KV cache, `-ub 1024 -b 2048`, one slot (it gets the whole context window).
- llama.cpp's own `--fit` places the layers, at its default 1 GiB of headroom. Don't lower it: at 256 MiB the Windows driver spills VRAM into shared system memory, and Qwen4 fell from 1,400/80 to 135/24 tok/s.
- Speculative decoding: a model's own MTP head drafts 2 tokens, or the number that measured fastest for that model (see [Tuned models](#tuned-models)). A separate DSpark drafter is used only when the whole model fits on the GPU; with experts in system RAM it slowed Inkling down.
- When the whole model fits in free RAM, weights load without mmap, so llama.cpp repacks the CPU-side experts for its CPU kernels (Inkling prefill 308 -> 2,163 tok/s in one test). With less RAM free it keeps mmap: on Windows, no-mmap commits a copy of the whole file, and paging that copy to disk cut Inkling's generation to 17 tok/s.
- `reasoning_effort` from the client reaches the chat template. Templates accept different words (Qwen4 only `low`, `high`, `xhigh`), so when llama-server refuses one, Redline retries with the nearest the model accepts: `max` becomes `xhigh`, `medium` becomes `high`.
- Reasoning works the way Claude's thinking does: the model keeps it for the tool calls of the current request and drops it once you send a new message. OpenCode sends it back, so the model doesn't lose its plan between tool calls, and the cached conversation still matches what the model wrote, so each tool call reads only the new tokens.
- Long conversations compact themselves, like Claude Code's autocompact. When a request passes 85% of the context window, the model summarizes the older part and Redline sends that summary plus the recent messages instead, keeping each tool result with its call. Clients keep sending the full history, so Redline remembers the summary and swaps it in on every later request. On Qwen4 a 15K-token conversation compacts in 4 to 9 seconds, because llama-server already has it cached. OpenCode compacts on its own at three quarters of the window, so for OpenCode this is a backstop; it matters for clients that don't compact, which ran into llama-server's "exceeds the available context size" error before.

Measured natively on an RTX 5070 Ti 16 GB, Ryzen 7 9700X, 31 GB RAM, llama.cpp b13267, 64K context, 13-17K-token prompts, 600 tokens out, the median of three runs. "Bare" is `llama-server -m <model> -c 65536 --jinja` with everything else at its defaults. Neither model fits in 16 GB, so part of each sits in system RAM.

| tok/s | Inkling 2 Mini UD-Q4_K_XL (16.4 GB) prefill / generation | Qwen4 35B-A3B UD-IQ3_XXS (26.8 GB) prefill / generation |
|---|---|---|
| bare llama.cpp | 580 / 35.1 | 1,257 / 73.6 |
| Redline | **1,304 / 48.2** | **1,792 / 84.7** |
| | 2.2x / 1.37x | 1.43x / 1.15x |

Each change on its own, from bare, on an older build (b13171):

| Change | Inkling | Qwen4 |
|---|---|---|
| one slot | 757 / 43.0 | 1,399 / 79.6 |
| + q8 KV | 945 / 52.0 | 1,690 / 84.0 |
| + q8 KV + `-ub 1024` | 1,412 / 51.3 | 2,538 / 85.0 |
| + q8 KV + `-ub 2048` | 1,596 / 41.9 | |
| + q8 KV + `-ub 1024` + MTP (2 drafts) | | 1,956 / 92.5 |
| one slot + `--fit-target 256` | 183 / 50.1 | 135 / 24.3 |
| one slot + `--no-host` | 759 / 43.0 | 1,382 / 80.4 |

MTP trades a quarter of Qwen4's prefill for 9% more generation. That's the right trade for agents, because the prompt cache means each turn only prefills what's new. Turn it off in the model's settings if you mostly paste long documents.

Generation on MoE models bigger than the card is bound by system RAM bandwidth for the experts on the CPU, which is why placement matters more than anything else.

Each model's settings, under it on the models screen, set context (16K to 256K, capped at what the model supports), speculative decoding on or off, and extra llama-server flags. Settings apply at the next load; "reload with these settings" applies them now.

Context is the biggest speed setting. A bigger window needs a bigger KV cache in VRAM, and llama.cpp moves more of the model to system RAM to make room. Inkling generates about 46 tok/s at 64K and 22 at 256K; Qwen4 loses about a fifth going from 64K to 128K. A model's settings show the speeds measured on your PC at each context you've used.

## Tuned models

The models screen starts with one pick per size for each engine. `service/catalog.mjs` holds them with their settings, which were measured on the PC described above. Speeds are medians of at least three runs with prompts of 13K to 17K tokens and 600 tokens out. OpenCode was the agent for the coding tasks. Spark ran those at 64K and Qwen4 at 128K.

The coding column counts passes out of six runs: fix a bug until the test passes, add a flag to a small program, and add key expiry to a two-file store, twice each, with a seven-minute limit. Six runs is a small sample. It separates models that finish work from models that don't, and little more.

**llama.cpp**

| Size | Model | Context | tok/s read / written | Coding | All six took |
|---|---|---|---|---|---|
| 2B | LFM3 1.7B Q8_0 | 128K | 26,569 / 277.9 | 5 of 6 | 15 min |
| 4B | Spark X2.6 4B Q8_0 | 128K | 8,746 / 140.6 | 6 of 6 | 4 min |
| 9B | Ornith 1.5 9B Q6_K | 64K | 4,736 / 205.5 | 6 of 6 | 3.5 min |
| 15B | MiniCPM5 15B Q4_K_M | 64K | 7,383 / 265.4 | 6 of 6 | 2 min |
| 25B | Inkling 2 Mini UD-Q4_K_XL | 64K | 1,304 / 48.2 | 6 of 6 | 5.5 min |
| 35B | Qwen4 35B-A3B UD-IQ3_XXS | 64K | 1,792 / 84.7 | 6 of 6 | 5 min |

**TensorRT**

| Size | Model | Context | tok/s read / written | Coding | All six took |
|---|---|---|---|---|---|
| 2B | Qwen3.5 2B BF16 | 128K | 20,601 / 171.4 | 1 of 6 | 32 min |
| 4B | Qwen3.5 4B BF16 | 64K | 9,001 / 81.2 | 4 of 6 | 16 min |
| 9B | Ornith 1.5 9B NVFP4 | 64K | 6,248 / 119.5 | 6 of 6 | 8 min |

The TensorRT 2B answers questions and makes single tool calls correctly, but repeats itself in a loop on a whole coding task. For coding on an RTX card, take Ornith 9B or anything larger on llama.cpp.

What tuning changed, against `llama-server` with default settings on the same file:

- Ornith 9B writes 2.2 times as fast (89.8 to 200.8) with its own MTP head drafting 4 tokens instead of none.
- Spark writes 35% faster with its DSpark drafter at 4 tokens, and reads 6% slower. MiniCPM5 writes 21% faster at 3.
- LFM3 gains nothing from tuning. It uses a 16-bit cache, because the q8 cache Redline uses elsewhere costs it 8% of its writing speed.
- Inkling and Qwen4 don't fit in 16 GB, so their gains come from a smaller cache and bigger batches (the table above).
