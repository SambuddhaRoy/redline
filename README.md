# Redline (on the Peregrine engine)

**Redline** is a Windows desktop app that runs LLMs on NVIDIA RTX GPUs with TensorRT-LLM. It installs everything itself, downloads models from Hugging Face the way LM Studio does, serves an OpenAI-compatible API, and registers itself with Hermes Agent.

- `app/`: the desktop app (Tauri 2 + Svelte). `npm run tauri dev` to work on it, `npm run tauri build` for the installer (`app/src-tauri/target/release/bundle/nsis/`). `npm run dev` alone runs the UI in a browser against a running backend; add `?setup=check|install|load|ready` to see each setup step.
- `backend/` and `bootstrap.ps1`: everything below. The installer ships both as resources.
- Data lives in `%LOCALAPPDATA%\PeregrineData` (the WSL distro and its download cache), apart from the app itself, so uninstalling the app keeps your models. `bootstrap.ps1 uninstall -Yes` removes the data.
- Chat threads are saved to `%APPDATA%\com.peregrine.app\threads.json`. Closing the app stops the engine and frees the GPU.

## How it fits together

```
Desktop shell (UI, later) ──runs──> bootstrap.ps1  (Windows side: GPU/WSL checks, distro install, start/stop)
        │
        └──HTTP──> 127.0.0.1:47800  gateway (FastAPI, inside the "Peregrine" WSL distro)
                     ├─ /v1/*      OpenAI-compatible proxy ──> trtllm-serve or llama-server on :47801 (one model at a time)
                     ├─ /manage/*  catalog, HF search, downloads, library, load/unload, Hermes, HF token
                     └─ Hermes Agent (WSL and Windows installs) uses /v1 as provider "peregrine"
```

TensorRT-LLM dropped Windows after 0.17, so it runs in a dedicated Ubuntu 24.04 WSL distro that the app creates. That distro leaves your own distros alone and can be removed with `wsl --unregister Peregrine`. All WSL2 distros share one network namespace, and Windows reaches WSL's localhost through forwarding, so `http://127.0.0.1:47800/v1` works from Windows, from every distro, and for both Hermes installs.

Pinned stack: TensorRT-LLM 1.3.0, PyTorch 2.14.0+cu132, CUDA 13.4 (nvcc/NVRTC only, for TensorRT-LLM's JIT kernels), Python 3.12, llama.cpp v1.1.1 (built from source by setup.sh for SM 86/89/120).

## Two engines

Safetensors checkpoints in NVFP4, FP8 or BF16 run on TensorRT-LLM. GGUF files run on llama.cpp, which covers architectures TensorRT-LLM lacks and models bigger than VRAM:

- Before a download, the gateway reads the GGUF header over HTTP (a few MB) and estimates the fit: dense weights and KV cache on the GPU, the experts that don't fit in system RAM. Split GGUFs and CPU-side n-gram embedding tables (Qwen4's 10.7 GB one) are handled.
- At load, llama-server's `--fit` measures the real buffers and offloads partial layers from the back. KV cache is q8_0 (7x faster prefill than f16 on Inkling at the same VRAM).
- Speculative decoding: a model's own MTP head is always on; a separate drafter (Inkling's DSpark) only when every expert fits on the GPU.

Measured on an RTX 5070 Ti 16 GB, Ryzen 7 9700X, WSL capped at 15 GB RAM, 64K context, 13-17K-token prompts:

| Model | On disk | Engine | Prefill tok/s | Generation tok/s |
|---|---|---|---|---|
| Qwen3 8B NVFP4 | 6.0 GB | TensorRT-LLM | 14,000 | 95 |
| Inkling 2 Mini UD-Q4_K_XL | 16.4 GB | llama.cpp | 2,075 | 46 |
| Qwen4 35B-A3B UD-IQ3_XXS (MTP drafting) | 26.8 GB | llama.cpp | 1,840 | 82 |

### Against bare llama.cpp

Same llama-server binary (v1.1.1), same machine, 13-17K-token prompts, 600 tokens out, median of 3. "Bare" is `llama-server -m <model> -c 65536 --jinja` with everything else at its defaults (`--fit` on, f16 KV, 4 slots). Numbers through the gateway match the engine's own to within 1%.

| | Inkling prefill | Inkling generation | Qwen4 prefill | Qwen4 generation |
|---|---|---|---|---|
| bare llama.cpp | 308 | 14.2 | 1,160 | 61.6 |
| Redline | **2,075** | **46.0** | **1,840** | **82.5** |
| | 6.7x | 3.2x | 1.6x | 1.3x |

What each change is worth, one at a time from the previous Redline config (`-ub 512`, q8 KV, 1 slot, 8 threads):

| Change | Inkling prefill / gen | Qwen4 prefill / gen | Kept |
|---|---|---|---|
| q8 KV + 1 slot (vs bare) | 784 / 44.0 | 1,422 / 65.2 | yes |
| MTP drafting, 3 tokens | | 1,088 / 80.8 | yes |
| `--fit-target 256` (vs 1024 MiB) | 822 / 46.2 | 1,225 / 80.9 | yes |
| `-ub 1024` | 1,271 / 46.1 | 1,782 / 80.7 | yes |
| `-ub 2048` | 856 / 13.8 | 2,346 / 73.3 | no: Inkling's bigger buffers push its looped core to the CPU |
| `--load-mode none` (no mmap; CPU weights repacked) | 1,559 / 45.6 | doesn't fit in RAM | when the CPU share fits |
| `-ub 1024` + `--load-mode none` | 2,050 / 46.3 | | yes |
| 16 threads (SMT) | 761 / 31.7 | 1,054 / 53.1 | no |
| 7 threads, `--prio 2 --poll 100` | no change | | no |
| MTP 2 / 5 draft tokens | | 1,074 / 78.3, 1,072 / 69.2 | no, 3 |

Generation is bound by system RAM bandwidth for the experts on the CPU, which is why only placement moves it. More WSL memory (`.wslconfig`) would let Qwen4 take `--load-mode none` too.

Placement experiments on Inkling 2 Mini (looped core: layers 6-17 run 3x per token), same 7.5 GB of experts moved: first 14 layers 17 tok/s, the 10 single-pass layers 31.7 tok/s; `--fit` 39-41 tok/s. Inkling with its DSpark drafter while experts sit in RAM: 24 tok/s (50% acceptance), so the drafter stays off there.

## Commands

```powershell
.\bootstrap.ps1 check       # GPU, driver, WSL, distro and backend state as JSON
.\bootstrap.ps1 install     # create the distro, copy backend/, run setup.sh (~7-10 GB download). Re-run to repair.
.\bootstrap.ps1 start       # run the gateway (blocks)
.\bootstrap.ps1 sync        # dev loop: copy backend/ into the distro again, then restart
.\bootstrap.ps1 stop
.\bootstrap.ps1 uninstall -Yes   # deletes the distro and every model in it
```

Every command prints JSON lines. Exit code 2 means "run as administrator" (WSL missing). Exit code 3 means "reboot, then run install again".

Tests (offline, rules and VRAM math): `python backend/tests/test_hub.py`.

## API

OpenAI-compatible, for chat UIs and agents:

| Route | Notes |
|---|---|
| `GET /v1/models` | Downloaded models, each with `context_length`. Hermes reads the window from here. |
| `POST /v1/chat/completions`, `/v1/completions` | Proxied to the engine. A request for a downloaded but unloaded model loads it first (TensorRT-LLM: JIT, takes minutes). Unknown request fields are dropped because trtllm-serve rejects them. For GGUF models `reasoning_effort` is passed to the chat template. |

Management, for the desktop UI:

| Route | Notes |
|---|---|
| `GET /manage/status` | GPU (VRAM, utilization), engine state (`stopped`/`starting`/`ready`/`error`), last request speed, downloads |
| `GET /manage/catalog` | Curated models with full compatibility verdict and VRAM fit for this GPU |
| `GET /manage/search?q=` | HF search. `status` is `ok`, `no` (with a reason) or `check` (needs inspect) |
| `GET /manage/variants?repo=` | A base model plus its quantized repos, compatible first. TensorRT-LLM's version of LM Studio's quant picker. |
| `GET /manage/inspect?repo=` | Full verdict: quantization, download size, max context that fits, Hermes-ready, tool and reasoning parsers |
| `GET /manage/gguf?repo=[&file=]` | A GGUF repo's quants (split ones listed once by their first part), or the fit for one: context, layers whose experts go to RAM, RAM needed |
| `GET/POST /manage/downloads`, `DELETE /manage/downloads/{id}` | Start (`{"repo": ...}`, plus `"file"` for a GGUF quant), list with byte progress, cancel |
| `GET /manage/library`, `DELETE /manage/library/{id}` | Downloaded models with live fit |
| `POST /manage/load` `{"model", "context"?}`, `POST /manage/unload` | One model at a time. First load of a model takes 3-6 minutes (JIT compile). Later loads take about a minute. |
| `GET /manage/logs?n=`, `GET /manage/stats` | Engine log tail; time to first token and tokens/s per request |
| `GET /manage/hermes`, `POST /manage/hermes/connect`, `POST /manage/hermes/disconnect` | Finds Hermes Agent installs and adds or removes `providers.peregrine` |
| `GET /manage/hf/account`, `PUT /manage/hf/token`, `DELETE /manage/hf/token` | Hugging Face login for gated models |

## Hermes Agent

`POST /manage/hermes/connect` adds a `providers.peregrine` entry to every Hermes install it finds (WSL and native Windows). It registers each downloaded model that has tool calling and fits at least 64K tokens of context, which is the minimum Hermes accepts. Your own `model:` block is not touched, and `config.yaml` is backed up the first time. Then:

```
hermes chat --provider peregrine -m <model id>
```

or `/model custom:peregrine:<model id>` inside a session. Hermes Agent warns that Nous Hermes 3/4 models are not built for agent work, so the catalog lists them as chat models. For coding with Hermes Agent, pick a coding model from the catalog.

## Phone remote

`mobile/` is an Android app for driving coding agents on this PC from a phone: OpenCode, Hermes Agent, or anything else that speaks the [Agent Client Protocol](https://agentclientprotocol.com). The PC side is a small bridge, `remote/bridge.mjs`. Redline starts it with the system's Node (18+, not bundled) and stops it on quit; the **phone** screen shows the pairing code (kept in `~/.redline-remote.json`) and whether the bridge is up. Without Redline, run it by hand with `node remote/bridge.mjs`. If one is already running, the one Redline starts sees the port taken and exits. Windows asks once whether Node may accept connections on private networks; allow it.

"Run in the background" on the phone screen adds Redline to your sign-in startup list (`HKCU\...\Run`, with `--background`). Redline then starts in the tray with no window, and closing the window hides it there instead of quitting; quit from the tray icon. The engine starts too, but loads a model only when the first request names one, so the GPU stays free until the phone uses it. Opening Redline while it's in the tray brings up that copy instead of starting a second one.

Pairing: open the app on the same Wi-Fi. It finds the PC by UDP broadcast on port 47820 (the reply carries the PC's name and addresses, never the code), so you only type the code, once. The app saves every address the PC reports: its LAN addresses, plus its Tailscale IP and MagicDNS name when Tailscale is running. On launch, and whenever the current address stops answering, it tries them all at once and keeps the first that answers. If none answer it broadcasts again, in case DHCP moved the PC. Leaving the house is then just a matter of turning Tailscale on.

From anywhere: install [Tailscale](https://tailscale.com) on the PC and the phone, signed in to the same account, and keep it on. The bridge's port never opens to the internet, and the traffic is WireGuard-encrypted end to end. Pair once at home (or type the PC's `100.x` address or `name.tailnet.ts.net`), and the phone reaches the PC through the tailnet from mobile data or other Wi-Fi. Don't forward 47820 on your router instead: the bridge is plain HTTP, guarded only by the pairing code.

On the phone:

- **Sessions.** Start one in a recent folder, any git repo in your home folder, or any folder on the PC; the browser can also make a new folder for a new project. Inside a session, "new" starts a fresh conversation in the same harness, and an empty session lists the folder's earlier ones (including ones from the desktop TUI, when the harness can list them: OpenCode and Hermes both can) to pick back up, replayed in full.
- **Output.** Agent text renders as GitHub-flavored markdown: headings, nested and task lists, tables, quotes, links, and fenced code with syntax colors, a language label and a copy button. Long-press selects any text.
- **Files.** Attach files from the phone with "+". They upload to `<project>/.redline/uploads` (git-ignored by the bridge) and go to the agent as ACP `resource_link`s. "files" browses the project; tool calls and diffs link to the files they touched. The viewer shows code with line numbers, markdown, and images, and "save" copies any file to the phone.
- **Agent control.** Approve or deny tool calls, read diffs, and switch the model, effort and mode the harness offers. The engine's live speed shows while it works.
- **Theme.** Light, dark, or following the system: the circle in the home screen's header cycles them, and the whole app cross-fades.

Sessions keep running on the PC when the phone sleeps; reopening one replays it from the bridge's log.

More harnesses go in `~/.redline-remote.json`:

```json
{ "harnesses": { "claude": { "name": "Claude Code", "command": ["npx", "-y", "@zed-industries/claude-code-acp"] } } }
```

The bridge speaks plain HTTP with the pairing code as a bearer token, and locks an address out for a minute after ten wrong codes. Keep it on your LAN or a tailnet; don't forward the port to the internet.

Build the app with `mobile/gradlew assembleRelease` (JDK 17+, Android SDK 37). `REDLINE_REMOTE_PORT` moves the bridge's HTTP port; discovery stays on UDP 47820.

## Limits worth knowing

- Model formats: safetensors only, in BF16/FP16, FP8 (per-tensor), NVFP4 or MXFP4 on RTX 50-series. GGUF, AWQ and GPTQ repos don't run. Most "4-bit" repos people know from LM Studio are GGUF.
- No CPU offload. The whole model and its KV cache must fit in free VRAM, so a 16 GB card tops out around 14B at NVFP4.
- Speed: for one person chatting, expect roughly 1.0-1.3x LM Studio's decode speed at the same bit width. The big multiples come from many requests at once, such as agents running sub-tasks in parallel, plus prefix caching on long coding contexts.
- GeForce cards aren't on TensorRT-LLM's official hardware list, though RTX 50-series kernels exist and are being worked on.
- Passing the metadata checks doesn't guarantee a load. Both Qwen3.5-9B NVFP4 uploads crash TensorRT-LLM 1.3.0 (`KNOWN_BAD` in hub.py). Repos saved by a newer transformers than TensorRT-LLM ships get a warning.

## Tested on an RTX 5070 Ti (16 GB, driver 621)

| Model | Result |
|---|---|
| nvidia/NVIDIA-Nemotron-3-Nano-4B-FP8, 64K context | Loads in 111 s cold, ~60 s warm. 147-154 tokens/s, 30-40 ms to first token. Tool calls and reasoning come back parsed. Hermes Agent ran a file-read task through it with 13.5K-token prompts. |
| RedHatAI/Qwen3.5-9B-NVFP4 | Fails: vision rope type `axial` (config from transformers 5.21) |
| AxionML/Qwen3.5-9B-NVFP4 | Fails: TensorRT-LLM's Qwen3.5 weight loader raises IndexError, same code in 1.4.0rc4 |

The other catalog entries pass the metadata checks but haven't been loaded yet.

## Answer style

Every model in Redline's chat answers under two built-in rules, sent as the system prompt (`app/src/lib/skills.js`): Unslop always (plain, specific writing with no chatbot tells) and Ponytail when the question is about code (the least code that correctly solves it). Hermes Agent keeps its own prompt.

## Design

Black canvas, ultralight lowercase Inter for display, text links instead of buttons, and one accent that the loaded model's family picks, adjusted to read at 4.5:1 on both themes. The visual language follows the Verza site.

## Releases and updates

Redline updates itself from this repo's GitHub Releases. Each release carries the installer, its signature and a `latest.json`. The app checks a few seconds after it starts and shows an update button in the header. Updates must be signed with the Redline key (`%USERPROFILE%\.tauri\redline.key`, kept out of the repo), so nothing else can pose as one. When an update starts, the engine stops to free the GPU, and the new version copies its own backend into WSL on the next start.

To ship one: bump `version` in `app/src-tauri/tauri.conf.json`, then run `.\release.ps1 -Notes "what changed"`.

## License

All rights reserved: see [LICENSE](LICENSE). The code is public to read. Using, copying or modifying it needs written permission; the official release builds may be run for personal use.
