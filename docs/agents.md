# Connecting the agents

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

Redline's guides, in [service/guides](../service/guides), are a separate switch on the OpenCode row, off unless you already had them. They are short coding rules that every session gets (read before writing, check APIs instead of guessing, run the project's checks, review the diff), and a `frontend-design` skill the model loads for UI work. Left alone, open models design the average landing page: centered hero, three icon cards, purple gradient. The skill makes the model pick a direction from the subject before writing code, lists the patterns that mark AI-made design, and has it screenshot its page with headless Edge at desktop and phone widths, look at the screenshots and fix what's wrong. Asked for a landing page for a Kolkata bicycle repair shop, Qwen4 without the guides made a generic pill-button page whose sections stayed blank until scrolled into view; with them it built a shop rate card and live opening hours, with Bengali signage, and caught its own phone layout problem from a screenshot. The guides apply to every model in OpenCode, not just Redline's.

**Cline.** Its own "add provider" form saves model ids only. Without a context window Cline shows no context meter, and its automatic compaction never knows when to run. A Redline provider added by hand gets upgraded in place, keeping a name or temperature set on a model. Cline treats its settings file as empty when a single value in it is wrong, so Redline runs the same checks first and names the part Cline can't read.

**Hermes Agent** (the native Windows install). Only models with 64K+ of context, Hermes's minimum.

**Mistral Vibe** asks for a Mistral key at start while its default model is one of Mistral's, even if you then use Redline's.

**Codex CLI.** Plain `codex` is unchanged. Codex only speaks the Responses API; Redline drops the items in it that llama-server refuses. llama-server also skips grouped tools, so MCP servers you set up in Codex don't reach a local model.

**Claude Code** has room for one provider only, so Redline never edits its settings. `redline-claude.cmd` starts Claude Code with the local model for that one process; `claude` keeps your account and models. Arguments pass through, and `set REDLINE_MODEL=<id>` picks another model. Inside it, choose models in `/model` with `s` (this session), not Enter, which would save the local model as the default for your normal sessions too.

Anything else that speaks the OpenAI API can use `http://127.0.0.1:47800/v1` directly. The API only listens on 127.0.0.1, and it refuses browser requests from other origins, so a web page can't use your GPU.
