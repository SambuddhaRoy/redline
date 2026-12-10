# Brief: the Redline website

Build a one-page marketing site for **Redline**, a Windows desktop app that runs large language models on the user's own NVIDIA RTX graphics card. Its engine is called **Peregrine**. The site should be good enough for an Awwwards nomination: one strong idea, an interactive centrepiece, real numbers, and careful finish at every width.

## Hard rules

- Exactly three files in this folder: `index.html`, `styles.css`, `main.js`. No build step, no frameworks, no npm, no external JavaScript.
- Fonts: Google Fonts only, `Inter` (weights 400, 600, 800) and `IBM Plex Mono` (400, 500), loaded with one `<link>` to fonts.googleapis.com. Nothing else may load from the network: no images by URL, no fetch(). Draw every picture with inline SVG or CSS.
- Works from 360px phones to 1600px desktops with no horizontal scroll. Below 600px, everything stacks into one column.
- `prefers-reduced-motion: reduce` turns every animation off.
- Every interactive control is reachable by keyboard, has a visible focus ring, and is at least 44px tall.
- Put `<meta name="viewport" content="width=device-width, initial-scale=1">`, a `<title>Redline: local LLMs at full speed</title>`, and right after the title `<meta name="claude:search" content="...">` with two to four plain sentences describing the page (a product landing page for a local AI app, with an interactive GPU memory map, benchmarks and setup steps).
- Never invent testimonials, customer logos, prices, awards, or star counts. Use only the facts below.
- Copy: short, concrete, confident. No hype words (revolutionary, seamless, unleash, supercharge, cutting-edge, game-changer, effortless), no emoji, no exclamation marks.

## Visual language (the app's own design system, use it as-is)

- Dark first. Canvas `#000`, ink `#fff`, secondary ink `#949494`, surfaces `#1f1f1f` and `#2a2a2a`, hairlines `rgb(255 255 255 / 0.14)`.
- One accent: acid lime `#c6ff3d`, with black text on it. Use it sparingly: the primary button, the GPU part of the memory map, a few key numbers.
- Second data colour for "system RAM" in the memory map: `#5a5a5a` on dark.
- Light theme through `@media (prefers-color-scheme: light)` and `:root[data-theme=light]`: canvas `#fff`, ink `#000`, secondary `#6b6b6b`, surfaces `#f4f4f4`/`#e9e9e9`, hairlines `rgb(0 0 0 / 0.12)`; the lime stays but text on it stays black. `:root[data-theme=dark]` forces dark.
- Type: Inter for everything, IBM Plex Mono only for code and numbers in tables. Big confident headline (clamp up to about 88px, weight 800, tight letter-spacing -0.03em, line-height 1.0). Body 17px, lines under 70 characters.
- Radius 12px on cards, 999px on pills and buttons. Spacing on an 8px grid.
- Motion: one signature effect, not ten. Easing `cubic-bezier(0.2, 0, 0, 1)`.
- Avoid: gradients on text, glassmorphism, purple, emoji, numbered "01/02/03" eyebrows, all-caps tracked labels.

## The idea

Redline's trick is placement. A model bigger than the graphics card still runs fast, because Peregrine reads the model file's layout and decides, layer by layer, which parts sit in GPU memory and which parts wait in system RAM. The page is built around that: **a live memory map**.

### Centrepiece: the memory map (hero, right below the headline, full width)

An interactive SVG or HTML diagram of the real model **Inkling 2 Mini (UD-Q4_K_XL quant, 16.4 GB)** being placed on a graphics card.

- Draw the model's 24 layers as 24 vertical columns in a row (on phones: 24 thin rows stacked, or columns that still fit 360px). Each column's height is that layer's expert weight size. Layers 7 to 18 (1-based, indices 6..17) are "looped": the model runs them 3 times per token. Mark them with a bracket or band labelled "looped ×3".
- Each column is coloured lime when its experts are on the GPU, grey when they are in system RAM.
- A slider (native `<input type="range">`, styled) sets the free GPU memory, from 8 GB to 24 GB in 0.5 GB steps, default 12 GB. As it moves, recompute the placement with the algorithm below and animate columns changing colour. Show live readouts: "On GPU: X GB", "In RAM: Y GB", "Layers moved: N".
- A toggle (two-option segmented control): "Single-pass layers first" (default) vs "First N layers". "First N layers" moves layers 0,1,2,... in order. "Single-pass layers first" moves the layers that run once per token first, largest first, and touches looped layers only when it must. Under the map, a one-line readout: "Expert reads from RAM per token: A GB vs B GB", where reads = sum over moved layers of (expert size × passes × 8/128) because each token uses 8 of 128 experts. Beside it, the measured result as a fixed caption: "Measured with 7.5 GB moved: first 14 layers 17 tok/s, single-pass layers 31.7 tok/s."
- Data (MiB, index 0..23):
  experts = [547,547,547,547,547,547,547,547,547,547,547,547,547,547,547,547,547,547,547,547,1033,1033,1033,1033]
  passes  = [1,1,1,1,1,1,3,3,3,3,3,3,3,3,3,3,3,3,1,1,1,1,1,1]
  non-expert weights (always on GPU) = 16332 - sum(experts) MiB
  KV cache at 64K context = 8704 bytes per token × 65536 + 43520 × 1536 bytes
  engine overhead = 2560 MiB
- Algorithm: need = total_on_gpu_if_everything_fits - (free_gpu - overhead - kv). If need <= 0 nothing moves. Otherwise sort layers by (passes ascending, size descending) and move them until the freed bytes cover need. If even moving all experts is not enough, show "Doesn't fit at 64K context" in the readout and grey out the map.

### Page sections, in order

1. **Nav**: wordmark "Redline" (Inter 800) at left; links Engine, Bigger than VRAM, Benchmarks, Connect, Install; a lime pill button "Get Redline" linking to https://github.com/SambuddhaRoy/redline/releases. On phones the links scroll sideways in one row.
2. **Hero**: headline "Your graphics card is bigger than it looks." Subline: "Redline runs open models on your RTX card at full speed, including models larger than its memory. One installer, no terminal." Two buttons: "Get Redline for Windows" (lime, to the releases link) and "How it works" (outline, anchor to #engine). Then the memory map.
3. **Two engines** (`#engine`): Redline picks the engine per model. TensorRT-LLM 1.3 runs NVFP4 and FP8 checkpoints with NVIDIA's own kernels. llama.cpp runs GGUF files, which covers brand-new architectures and models bigger than the card. Both sit behind one OpenAI-compatible endpoint at `http://127.0.0.1:47800/v1`, inside a dedicated WSL2 Ubuntu distro the app creates and can remove cleanly. Show this as a simple drawn diagram: app → gateway → two engines → GPU / RAM.
4. **Bigger than VRAM** (`#bigger`): three short cards:
   - "Reads the file before downloading it": Peregrine fetches only the few-megabyte header of a GGUF file from Hugging Face, so it knows the fit before you spend an hour downloading.
   - "Moves the right experts": mixture-of-experts models only use a few experts per token, so their expert weights can sit in system RAM. Which ones move matters: on Inkling 2 Mini, moving the layers it runs once per token instead of the first layers nearly doubled generation speed (31.7 vs 17 tokens/s). At load time llama.cpp measures the real buffers and moves only what it has to.
   - "Drafts ahead, when it pays": speculative decoding with a small drafter (DSpark for Inkling 2) or the model's own multi-token-prediction head (Qwen4). Redline turns it on only when the whole model sits on the GPU: with experts in RAM, checking drafted tokens pulls in more of them, and Inkling got slower (24 vs 31 tokens/s).
5. **Benchmarks** (`#bench`): a table and a horizontal bar chart (HTML bars with % widths) of the numbers below. Column headers: Model, Size on disk, Engine, Prompt (tokens/s), Generation (tokens/s). Note under it in small text: measured on one RTX 5070 Ti 16 GB with a Ryzen 7 9700X, 64K context, 13K to 17K-token prompts, three runs each.
   Use exactly these rows (numbers are real measurements; do not round them differently):

   | Model | Size on disk | Engine | Prompt (tokens/s) | Generation (tokens/s) |
   |---|---|---|---|---|
   | Qwen3 8B, NVFP4 | 6.0 GB | TensorRT-LLM | 14,000 | 95 |
   | Inkling 2 Mini, UD-Q4_K_XL | 16.4 GB (bigger than the card) | llama.cpp | 700 | 41 |
   | Qwen4 35B-A3B, UD-IQ3_XXS | 26.8 GB (1.7x the card) | llama.cpp | 1,300 | 62 |
   | Qwen4 35B-A3B, UD-IQ3_XXS + MTP drafting | 26.8 GB | llama.cpp | 950 | 74 |

   The bar chart shows Generation (tokens/s) only, one bar per row, longest = 100% width.
6. **Connect** (`#connect`): "Works with the tools you already use." Three tabs (accessible tablist): OpenCode, Hermes Agent, Any OpenAI client. Each shows a short code block with a Copy button (navigator.clipboard.writeText in the click handler, inside try/catch; show "Copied" for 1.5 s).
   - OpenCode: an `opencode.json` provider block: `"peregrine": { "npm": "@ai-sdk/openai-compatible", "options": { "baseURL": "http://127.0.0.1:47800/v1" }, "models": { "inkling-2-mini-ud-q4-k-xl": { "tool_call": true, "reasoning": true } } }`
   - Hermes Agent: "Redline registers itself as the provider `peregrine` with one click in the app."
   - Any OpenAI client: a 6-line Python example with `from openai import OpenAI`, `base_url="http://127.0.0.1:47800/v1"`, `api_key="local"`, model `inkling-2-mini-ud-q4-k-xl`.
7. **Install** (`#install`): three steps as a horizontal timeline (vertical on phones): "Run the installer", "Redline sets up its engine (one time, about 10 GB)", "Pick a model and chat". Requirements line: Windows 11, an NVIDIA RTX 30, 40 or 50 series card, 16 GB of RAM or more.
8. **Footer**: "Redline. All rights reserved." and links to the GitHub repo https://github.com/SambuddhaRoy/redline.

## Done means

- The three files exist and open directly in a browser with no errors in the console.
- The memory map reacts to the slider and the toggle, and its numbers follow the algorithm above.
- Nothing overflows at 360px wide.
