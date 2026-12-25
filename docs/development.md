# How Redline works

- `service/`: the whole backend, one Node process with no dependencies. The app ships with its own Node; `node service/redline.mjs` runs it without the app (Node 22+).
- `app/`: the desktop app (Tauri 2 + Svelte).
- `mobile/`: the Android app.
- `site/`: the website, plain HTML and JavaScript. A push to `main` that changes it publishes it.

Everything Redline downloads or saves lives in `%USERPROFILE%\.redline`: `models\`, the llama.cpp build in `llama\`, `logs\` and `settings.json`. Uninstalling the app leaves it there, and takes Redline out of your agents' configs. Tick "delete the application data" to remove TensorRT's Linux environment as well.

## How it fits together

```
Redline.exe (tray) ──spawns──> redline-service.exe (Node) service/redline.mjs
                                  ├─ 127.0.0.1:47800/v1   OpenAI API ──> llama-server or trtllm-serve on :47801, one model at a time
                                  ├─ 127.0.0.1:47800/api  models, downloads, settings, connect (the desktop app uses this)
                                  └─ 0.0.0.0:47820        phone bridge (pairing code required) + UDP discovery
```

On first start the service downloads llama.cpp's newest Windows build from its GitHub releases. NVIDIA cards from the GTX 16 on, with driver 580 or newer, get the CUDA 13 build. Every other PC gets the Vulkan build, which runs on AMD and Intel cards, older NVIDIA ones, and the processor alone. The settings screen updates it.

Without a graphics card of its own, a PC can still run the small models. LFM3 1.7B on a Ryzen 7 9700X alone reads 239 tokens a second and writes 16.5. That's fine for questions. An agent's first prompt, 13K tokens or so, takes about a minute to read.

TensorRT-LLM has no Windows build, so the models screen offers to set it up in a WSL distro of its own, named `Redline`. [Basalt](basalt.md) runs on Windows directly, in `~/.redline/basalt`, and takes cuBLAS from llama.cpp's folder.

A request that names a model that isn't loaded loads it first, so you never have to open the app to start one. OpenCode or the phone asking for a model is enough.

## Getting models

The models screen starts with Redline's picks. Below them you can search Hugging Face for anything else. Each repo lists its quants with their size and whether they fit: on the GPU, partly in system RAM (slower), or too big. Split GGUFs download as one model. A DSpark drafter in the same repo comes along automatically. So does the vision projector (`mmproj`, F16), which lets the model read screenshots and images the agent opens. It runs on the GPU when the whole model fits there, otherwise on the CPU, so it doesn't push more of the model out of VRAM. Connected agents are told which models take images, so they never send one to a model that can't read it.

Model ids are the file name without the quant's shard suffix, lowercased: `Inkling-2-Mini-UD-Q4_K_XL.gguf` becomes `inkling-2-mini-ud-q4-k-xl`.

## Chat

The chat screen (`app/src/lib/Chat.svelte`) is a client of `/v1/chat/completions` like any agent. Conversations are kept in the window's own database (IndexedDB) on this PC. `files.js` turns every file into text, pictures or sound before it's sent, so the same file works on every engine:

| File | What the model gets |
|---|---|
| Picture | At most 1,536 pixels on its longest side |
| Video | Up to 16 stills with their times, plus the sound if the model can hear |
| Sound | The first 10 minutes. Only llama.cpp takes sound, and only for models whose projector has an audio encoder, such as Gemma 4 12B |
| PDF | The text of each page. Pages without text, up to 20, go as pictures |
| Word, Excel, PowerPoint | Text, headings, tables, cells and speaker notes, without pictures or charts |
| Text and code | As it is |

A video's sound goes before its stills. After them, Gemma 4 12B made up what was said in 5 of 6 tries.

Answers are Markdown with LaTeX (KaTeX) and highlighted code. `markdown.js` treats them as untrusted: a model's own HTML keeps only plain formatting, and pictures in an answer become links, because loading one could send the conversation to its address.

## Running in the background

"Start with Windows" in settings adds Redline to your sign-in startup list (`HKCU\...\Run`, with `--background`). It then starts in the tray with no window, and the GPU stays free until something asks for a model. Closing the window always hides it to the tray; "Quit Redline" in the tray menu stops the service and the model.

## Service API

| Route | |
|---|---|
| `GET /v1/models` | Downloaded models with `context_length` |
| `POST /v1/chat/completions`, `/v1/responses`, `/v1/messages`, ... | Proxied to the engine, loading the model first if needed |
| `GET /api/status` | Engine state, graphics card, memory, llama.cpp build, downloads |
| `GET /api/library`, `DELETE /api/library/:id` | Downloaded models with settings, fit and whether they can hear |
| `POST /api/load {"id"}`, `POST /api/unload` | |
| `GET /api/search?q=&for=`, `GET /api/quants?repo=` | Hugging Face search for GGUFs, or with `for=basalt` for Basalt's files; a repo's quants with fit |
| `POST /api/downloads {"repo","file"}`, `DELETE /api/downloads/:id` | |
| `PUT /api/settings/:id` | `context`, `spec`, `extra` |
| `GET /api/catalog` | Redline's picks, and what this PC lacks for Basalt and TensorRT |
| `GET /api/trending` | New models trending on Hugging Face, each with the file and engine that suit this PC |
| `POST /api/llama` | Install or update llama.cpp |
| `POST`/`DELETE /api/basalt`, `/api/trt` | Set up or remove Basalt or TensorRT |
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
node service/engine.test.mjs      # where a model goes on PCs with more or less memory
node app/src/lib/chat.test.mjs    # what the chat sends, and how it reads LaTeX
cd app; npm run tauri dev         # the app, which starts its own service
```

## Releases and updates

Redline updates itself from this repo's GitHub Releases. Each release carries the installer, its signature and a `latest.json`. The app checks a minute after it starts and every 6 hours after that, downloads any update in the background, and installs it once nothing would be cut off: no request running or made in the last 10 minutes, no model downloading, and the window closed. Redline then restarts the way it was running, in the tray if it started with Windows. To install sooner, click "restart to update" in the app. Updates must be signed with the Redline key (`%USERPROFILE%\.tauri\redline.key`, kept out of the repo), and the app refuses anything else.

To ship one: bump `version` in `app/src-tauri/tauri.conf.json`, then run `.\release.ps1 -Notes "what changed"`.
