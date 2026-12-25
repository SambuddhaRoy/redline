<a href="https://sambuddharoy.github.io/redline/"><img src="site/og.png" alt="Redline. Run coding agents on your own PC."></a>

# Redline

Redline is a Windows app that runs open models on your own PC, tuned to be fast, and connects them to the coding agents you already use. An Android app drives those agents from anywhere.

**[Website](https://sambuddharoy.github.io/redline/)** · **[Download](https://sambuddharoy.github.io/redline/download.html)** · [Benchmarks](https://sambuddharoy.github.io/redline/benchmarks.html) · [Report a bug](https://github.com/SambuddhaRoy/redline/issues)

## What it does

- Suggests one model per size, from 2B to 35B, with settings measured for each. You can also search Hugging Face and run any GGUF.
- Lists the models trending on Hugging Face, each with the best way to run it on your PC.
- Runs models bigger than your graphics card. What doesn't fit goes in system memory.
- Works with NVIDIA, AMD and Intel cards, or none.
- Offers two more engines for NVIDIA cards: Basalt for RTX 50, and NVIDIA's own TensorRT-LLM for RTX 30 and newer.
- Finds the coding agents on your PC and adds its models to them.
- Has a chat of its own, with LaTeX, tables and code, that reads pictures, video, sound, PDFs and Office files.
- Lets you start jobs, read diffs and approve commands from your phone.

![The models screen, with one pick for each size](docs/models.png)

## Speed

The same model file in stock llama.cpp and in Redline, in tokens a second:

| Model | Stock, read / written | Redline, read / written |
|---|---|---|
| Ornith 1.5 9B | 4,876 / 89.8 | 4,736 / **205.5** |
| Inkling 2 Mini, 16.4 GB | 580 / 35.1 | **2,109 / 48.2** |
| Qwen4 35B-A3B, 26.8 GB | 1,257 / 73.6 | **1,724 / 161.8** |

On Basalt, Inkling reads 7,136 and writes 150, and Qwen4 reads 5,947 and writes 273. Both use Basalt's own files, not the ones in the table.

Measured on an RTX 5070 Ti 16 GB, a Ryzen 7 9700X and 32 GB of DDR5-5600. Your results will vary with your hardware. [docs/speed.md](docs/speed.md) has every model, the settings and what each one changed.

## Install

1. [Download Redline](https://sambuddharoy.github.io/redline/download.html) and open it. It gets the right engine for your PC by itself.
2. Pick a model.
3. Open your agent and choose that model.

Windows may say it doesn't know the publisher, because the installer has no paid certificate.

You need Windows 11. These are recommendations for the rest. With less card memory a model still runs, partly from system memory and slower.

| Model size | Graphics card memory | System memory |
|---|---|---|
| 2B | none needed, 4 GB makes it fast | 8 GB |
| 4B | 8 GB | 16 GB |
| 9B | 12 GB, or 8 GB for a smaller file | 16 GB |
| 15B | 12 GB | 16 GB |
| 25B | 12 GB | 32 GB |
| 35B | 16 GB | 32 GB |

The two extra engines need an NVIDIA card: an RTX 30 or newer for TensorRT, an RTX 50 for Basalt.

## Agents

OpenCode, Cline, Hermes Agent, Claude Code, Codex CLI, GitHub Copilot CLI, Pi, Goose, Kilo Code, Crush and Mistral Vibe. Anything else that speaks the OpenAI API can use `http://127.0.0.1:47800/v1`.

## Documentation

- [Speed](docs/speed.md): the measurements and the settings behind them
- [Agents](docs/agents.md): what Redline writes to each agent's config, and how to undo it
- [Phone](docs/phone.md): pairing, and using it away from home
- [Basalt](docs/basalt.md): what it needs and how it compares
- [TensorRT](docs/tensorrt.md): what it needs and how it compares
- [How Redline works](docs/development.md): the code, the API, building and releasing

## License

All rights reserved: see [LICENSE](LICENSE). The code is public to read. Using, copying or modifying it needs written permission. The official release builds are free for personal use.
