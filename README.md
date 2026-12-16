# Redline

Redline runs open models on your own PC, tuned for agent work, and connects them to the coding agents on your PC: OpenCode, Cline, Hermes Agent, Claude Code, Codex, Copilot CLI, Pi, Goose, Kilo Code, Crush and Mistral Vibe. A phone app drives OpenCode, Hermes and other agents on the PC from anywhere.

It has two engines. llama.cpp runs any GGUF model, including ones bigger than the card, and works with any graphics card or none. TensorRT-LLM is NVIDIA's own engine: an optional install, for a short list of models that fit on an RTX card whole.

You need Windows 11. What else depends on the size of model:

| Size | Graphics card memory | System memory |
|---|---|---|
| 2B | none needed, 4 GB makes it fast | 8 GB |
| 4B | 8 GB | 16 GB |
| 9B | 12 GB, or 8 GB for a smaller file | 16 GB |
| 15B | 12 GB | 16 GB |
| 25B | 12 GB | 32 GB |
| 35B | 16 GB | 32 GB |

These are recommendations. With less card memory a model still runs, partly from system memory and slower. Only TensorRT needs an NVIDIA RTX card.

- `service/`: the whole backend, one Node process with no dependencies. The app ships with its own Node; `node service/redline.mjs` runs it without the app (Node 22+).
- `app/`: the desktop app (Tauri 2 + Svelte). It downloads models, sets them up and shows which agents are connected. There's no chat in it; you chat in your agent or on the phone.
- `mobile/`: the Android app.

Everything lives in `%USERPROFILE%\.redline`: `models\`, the llama.cpp build in `llama\`, `logs\` and `settings.json`. Uninstalling the app leaves it there, and takes Redline out of your agents' configs. Tick "delete the application data" to remove TensorRT's Linux environment as well.

## How it fits together

```
Redline.exe (tray) ──spawns──> redline-service.exe (Node) service/redline.mjs
                                  ├─ 127.0.0.1:47800/v1   OpenAI API ──> llama-server or trtllm-serve on :47801, one model at a time
                                  ├─ 127.0.0.1:47800/api  models, downloads, settings, connect (the desktop app uses this)
                                  └─ 0.0.0.0:47820        phone bridge (pairing code required) + UDP discovery
```

On first start the service downloads llama.cpp's newest Windows build from its GitHub releases. NVIDIA cards from the GTX 16 on, with driver 580 or newer, get the CUDA 13 build. Every other PC gets the Vulkan build, which runs on AMD and Intel cards, older NVIDIA ones, and the processor alone. The settings screen updates it.

Without a graphics card of its own, a PC can still run the small models. LFM3 1.7B on a Ryzen 7 9700X alone reads 239 tokens a second and writes 16.5. That's fine for questions. An agent's first prompt, 13K tokens or so, takes about a minute to read.

TensorRT-LLM has no Windows build, so the models screen offers to set it up in a WSL distro of its own, named `Redline`.

A request that names a model that isn't loaded loads it first, so you never have to open the app to start one. OpenCode or the phone asking for a model is enough.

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

## TensorRT

The models screen sets it up under "TensorRT". It downloads Ubuntu, PyTorch, the CUDA compiler and TensorRT-LLM 1.3.0 into a WSL distro named `Redline`, about 18 GB in `~/.redline/trt`, and never touches your other distros. It needs an RTX 30 card or newer (RTX 50 for the NVFP4 models), driver 615 or newer, and WSL 2.4.4 or newer. "Remove" in settings deletes the distro and everything in it.

How it compares with llama.cpp:

- The model, its cache and its buffers must all fit in VRAM. Nothing spills into system memory. Redline checks before it loads, and says how much is missing.
- Loading takes 60 to 95 seconds instead of seconds, because the engine compiles its kernels each time. WSL reads Windows files at 130 MB/s, so Redline pipes the model in as a tar stream (520 MB/s) and keeps the last one on the Linux disk.
- The models with recurrent layers (the 2B, 4B and 9B) can only resume a prompt where the engine kept a snapshot of that state. Redline turns that on. Without it every agent turn read the whole conversation again.
- It refuses requests with fields it doesn't know, so Redline drops those.

## Getting models

The models screen starts with Redline's picks. Below them you can search Hugging Face for anything else. Each repo lists its quants with their size and whether they fit: on the GPU, partly in system RAM (slower), or too big. Split GGUFs download as one model. A DSpark drafter in the same repo comes along automatically. So does the vision projector (`mmproj`, F16), which lets the model read screenshots and images the agent opens. It runs on the GPU when the whole model fits there, otherwise on the CPU, so it doesn't push more of the model out of VRAM. Connected agents are told which models take images, so they never send one to a model that can't read it.

Model ids are the file name without the quant's shard suffix, lowercased: `Inkling-2-Mini-UD-Q4_K_XL.gguf` becomes `inkling-2-mini-ud-q4-k-xl`.

## Connecting the agents

Redline finds the coding agents installed on the PC and adds itself to each one's list of providers. It looks at start, after a download, a deletion or a settings change, and every five minutes, so an agent you install later gets picked up too. It does nothing until you have a model.

What it adds is one provider named Redline with your models, their context and output limits, and whether they read images. Your default model, keys and other providers stay as they are. The agents screen says what was connected, with an undo. An agent you disconnect there stays disconnected until you connect it again. Deleting the entry by hand doesn't count: Redline puts it back. With "connect agents automatically" off it connects nothing new and leaves an entry you deleted alone, but still keeps what's connected current.

| Agent | Where Redline's entry goes | Use it |
|---|---|---|
| OpenCode | `provider.peregrine` in `~/.config/opencode/opencode.json` | `/models` |
| Cline | `redline` in `models.json` and `providers.json` in `~/.cline/data/settings` | restart Cline, pick the provider |
| Hermes Agent | `providers.peregrine` in its `config.yaml`, through `hermes config` | `hermes chat --provider peregrine` |
| Pi | `providers.redline` in `~/.pi/agent/models.json` | `/model` |
| Goose | its own file, `custom_providers/custom_redline.json` | `goose session --provider custom_redline --model <id>` |
| GitHub Copilot CLI | `redline` in `~/.copilot/providers.json` | `copilot --model redline/<id>` |
| Kilo Code | `provider.redline` in the Kilo config you already have, or a new `~/.config/kilo/kilo.jsonc` | restart Kilo, `/models` |
| Crush 1.0+ | a marked block in `~/.config/crush/crushrc`, or an entry in an older `crush.json` | the model switcher |
| Mistral Vibe | its own file, `~/.vibe/config.d/redline.toml` | `/model` |
| Codex CLI | its own files, `redline.config.toml` and `redline-models.json` in `~/.codex` | `codex --profile redline` |
| Claude Code | nothing in its settings; a command in `~/.redline/bin` | copy the command from the agents screen |

How it edits files that aren't its own: it reads the file again right before writing, writes only when something changes, swaps the new file in whole, and leaves one `.bak-redline` copy from before its first edit. The copy can hold your API keys, like the original. A file with comments, one that doesn't parse or one that's read-only stays untouched; the agents screen says which file and why, and Redline tries again every five minutes. Disconnecting removes only Redline's entry; if nothing else changed since, the file is byte for byte what it was and the copy goes too. `curl.exe -X DELETE http://127.0.0.1:47800/api/connect` disconnects everything. Uninstalling the app does it for you.

Some details per agent:

**OpenCode.** Options you set on a model by hand are kept. The output limit is a quarter of the context (at most 32K), since OpenCode compacts the conversation at context minus output. If your config is `opencode.jsonc`, Redline writes an `opencode.json` next to it; OpenCode merges the two.

Redline's guides, in [service/guides](service/guides), are a separate switch on the OpenCode row, off unless you already had them. They are short coding rules that every session gets (read before writing, check APIs instead of guessing, run the project's checks, review the diff), and a `frontend-design` skill the model loads for UI work. Left alone, open models design the average landing page: centered hero, three icon cards, purple gradient. The skill makes the model pick a direction from the subject before writing code, lists the patterns that mark AI-made design, and has it screenshot its page with headless Edge at desktop and phone widths, look at the screenshots and fix what's wrong. Asked for a landing page for a Kolkata bicycle repair shop, Qwen4 without the guides made a generic pill-button page whose sections stayed blank until scrolled into view; with them it built a shop rate card and live opening hours, with Bengali signage, and caught its own phone layout problem from a screenshot. The guides apply to every model in OpenCode, not just Redline's.

**Cline.** Its own "add provider" form saves model ids only. Without a context window Cline shows no context meter, and its automatic compaction never knows when to run. A Redline provider added by hand gets upgraded in place, keeping a name or temperature set on a model. Cline treats its settings file as empty when a single value in it is wrong, so Redline runs the same checks first and names the part Cline can't read.

**Hermes Agent** (the native Windows install). Only models with 64K+ of context, Hermes's minimum.

**Mistral Vibe** asks for a Mistral key at start while its default model is one of Mistral's, even if you then use Redline's.

**Codex CLI.** Plain `codex` is unchanged. Codex only speaks the Responses API; Redline drops the items in it that llama-server refuses. llama-server also skips grouped tools, so MCP servers you set up in Codex don't reach a local model.

**Claude Code** has room for one provider only, so Redline never edits its settings. `redline-claude.cmd` starts Claude Code with the local model for that one process; `claude` keeps your account and models. Arguments pass through, and `set REDLINE_MODEL=<id>` picks another model. Inside it, choose models in `/model` with `s` (this session), not Enter, which would save the local model as the default for your normal sessions too.

Anything else that speaks the OpenAI API can use `http://127.0.0.1:47800/v1` directly. The API only listens on 127.0.0.1, and it refuses browser requests from other origins, so a web page can't use your GPU.

## Phone remote

`mobile/` is an Android app for driving coding agents on this PC from a phone: OpenCode, Hermes Agent, or anything else that speaks the [Agent Client Protocol](https://agentclientprotocol.com). The service runs the bridge (`service/phone.mjs`); the app's phone screen shows the pairing code, kept in `~/.redline-remote.json`. Windows asks once whether it may accept connections on private networks; allow it.

Pairing: open the app on the same Wi-Fi. It finds the PC by UDP broadcast on port 47820 (the reply carries the PC's name and addresses, never the code), so you only type the code, once. The app saves every address the PC reports: its LAN addresses, plus its Tailscale IP and MagicDNS name when Tailscale is running. On launch, and whenever the current address stops answering, it tries them all and keeps the first that answers.

From anywhere: install [Tailscale](https://tailscale.com) on the PC and the phone, signed in to the same account. The traffic is WireGuard-encrypted and the port never opens to the internet. Don't forward 47820 on your router instead: the bridge is plain HTTP, guarded only by the pairing code, and it locks an address out for a minute after ten wrong codes.

On the phone:

- **Sessions.** Start one in a recent folder, any git repo in your home folder, or any folder on the PC. An empty session lists the folder's earlier ones, including desktop TUI sessions, to pick back up.
- **Output.** Markdown with tables, task lists and highlighted code with a copy button.
- **Files.** "+" uploads to `<project>/.redline/uploads` (git-ignored) and passes them to the agent. "files" browses the project; tool calls and diffs link to the files they touched.
- **Agent control.** Approve or deny tool calls, read diffs, and switch the model, effort and mode the harness offers. The engine's live speed shows while it works.

Sessions keep running on the PC when the phone sleeps; reopening one replays it.

More harnesses go in `~/.redline-remote.json`:

```json
{ "harnesses": { "claude": { "name": "Claude Code", "command": ["npx", "-y", "@zed-industries/claude-code-acp"] } } }
```

The app is `Redline-Android.apk` on the [releases page](https://github.com/SambuddhaRoy/redline/releases/latest) (Android 11 or newer). To build it yourself: `mobile/gradlew assembleRelease` (JDK 17+, Android SDK 37).

## Running in the background

"Start with Windows" in settings adds Redline to your sign-in startup list (`HKCU\...\Run`, with `--background`). It then starts in the tray with no window, and the GPU stays free until something asks for a model. Closing the window always hides it to the tray; "Quit Redline" in the tray menu stops the service and the model.

## Service API

| Route | |
|---|---|
| `GET /v1/models` | Downloaded models with `context_length` |
| `POST /v1/chat/completions`, `/v1/responses`, `/v1/messages`, ... | Proxied to the engine, loading the model first if needed |
| `GET /api/status` | Engine state, graphics card, memory, llama.cpp build, downloads |
| `GET /api/library`, `DELETE /api/library/:id` | Downloaded models with settings and fit |
| `POST /api/load {"id"}`, `POST /api/unload` | |
| `GET /api/search?q=`, `GET /api/quants?repo=` | Hugging Face search, a repo's quants with fit |
| `POST /api/downloads {"repo","file"}`, `DELETE /api/downloads/:id` | |
| `PUT /api/settings/:id` | `context`, `spec`, `extra` |
| `GET /api/catalog` | Redline's picks, and what this PC lacks for TensorRT |
| `POST /api/llama` | Install or update llama.cpp |
| `POST`/`DELETE /api/trt` | Set up or remove TensorRT |
| `POST /api/opencode` | Install OpenCode with winget |
| `GET /api/connect` | Each agent: installed, connected, turned off, error, command |
| `PUT /api/connect {"auto"}` | Connect agents automatically, or not |
| `POST`/`DELETE /api/connect/:id`, `DELETE /api/connect` | Connect or disconnect one; disconnect all |
| `PUT /api/connect/opencode {"guides"}` | Redline's guides in OpenCode |
| `GET /api/phone` | Pairing code, port, addresses, harnesses |

`REDLINE_HOME`, `REDLINE_PORT` and `REDLINE_REMOTE_PORT` move the data folder and ports. `REDLINE_GPU=other` ignores NVIDIA cards, to test the rest. The engine runs on `REDLINE_PORT + 1`. Logs: `~/.redline/logs/engine.log` for the engine, and the app's `service.log` in `%LOCALAPPDATA%\com.peregrine.app\logs`.

## Working on it

```powershell
node service/redline.mjs          # the service alone
node service/compact.test.mjs     # autocompact against a fake llama-server
node service/connect.test.mjs     # connecting agents, in a throwaway home folder
node service/catalog.test.mjs     # the picks against Hugging Face: do the files exist, and at these sizes
cd app; npm run tauri dev         # the app, which starts its own service
```

## Releases and updates

Redline updates itself from this repo's GitHub Releases. Each release carries the installer, its signature and a `latest.json`. The app checks a minute after it starts and every 6 hours after that, downloads any update in the background, and installs it once nothing would be cut off: no request running or made in the last 10 minutes, no model downloading, and the window closed. Redline then restarts the way it was running, in the tray if it started with Windows. To install sooner, click "restart to update" in the app. Updates must be signed with the Redline key (`%USERPROFILE%\.tauri\redline.key`, kept out of the repo), and the app refuses anything else.

To ship one: bump `version` in `app/src-tauri/tauri.conf.json`, then run `.\release.ps1 -Notes "what changed"`.

## License

All rights reserved: see [LICENSE](LICENSE). The code is public to read. Using, copying or modifying it needs written permission; the official release builds may be run for personal use.
