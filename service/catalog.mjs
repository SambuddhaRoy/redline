// Redline's own picks: one model per size for each engine, with the settings measured for it (docs/speed.md, "Tuned models").
// Anything else on Hugging Face still runs, with the general flags in engine.mjs.
import { GiB } from './config.mjs';

// files: best first; `vram` is the smallest card (GB) it's meant for. draft: a drafter that lives in another repo.
// tune.draft_n: tokens drafted at a time, where 2 isn't the fastest.
// tune.on_disk: MiB of the file llama.cpp reads from disk as needed. tune.moe turns on the expert cache (engine.mjs, placement):
// MiB of experts in each layer of that file, and of everything else on the card: `base` plus `per_64k` for each 64K of context.
// base: the original model's repo, which ties its versions for different engines together.
// tune.sampling fills in what a request leaves out. tune.kv is the KV cache type for keys and values.
export const CATALOG = [
  { size: '2B', name: 'LFM3 1.7B', engine: 'llama', repo: 'LiquidAI/LFM3-1.7B-GGUF',
    files: [{ vram: 4, file: 'LFM3-1.7B-Q8_0.gguf', bytes: 1846238496, context: 131072 }],
    note: 'Very fast. Good for quick edits and simple tool calls, not for long jobs on its own.',
    license: 'LFM license: free unless your company makes over $10M a year',
    draft: { repo: 'rasyosef/LFM3-1.7B-DSpark-GGUF', file: 'LFM3-1.7B-DSpark-Q8_0.gguf', spec: 'draft-dspark' }, // 285 -> 383 tok/s
    tune: { draft_n: 4, kv: ['f16', 'f16'] } }, // q8 saves 0.3 GB and costs 8% of its writing speed
  // Nanbeige 4.3 3B scores higher in public tests. Here it passed 5 of 6 coding tasks to Spark's 6 and took five times as
  // long, and Spark has room for twice the context.
  { size: '4B', name: 'Spark X2.6 4B', engine: 'llama', repo: 'XHToken/Spark-X2.6-4B-GGUF',
    files: [{ vram: 12, file: 'Spark-X2.6-4B-Q8_0.gguf', bytes: 4375021824, context: 131072 },
      { vram: 8, file: 'Spark-X2.6-4B-Q4_K_M.gguf', bytes: 3543441312, context: 65536 }],
    draft: { repo: 'XHToken/Spark-X2.6-4B-DSpark-GGUF', file: 'Spark-X2.6-4B-DSpark.gguf', spec: 'draft-dspark' },
    note: 'A small model that finishes real coding tasks, with room for long inputs.', license: 'Apache 2.0',
    tune: { draft_n: 4, sampling: { temperature: 1, top_p: 0.95, top_k: 0, min_p: 0 } } },
  { size: '9B', name: 'Ornith 1.5 9B', engine: 'llama', repo: 'ornith-ai/Ornith-1.5-9B-GGUF',
    files: [{ vram: 12, file: 'Ornith-1.5-9B-Q6_K.gguf', bytes: 7558901696, context: 65536 },
      { vram: 8, file: 'Ornith-1.5-9B-Q4_K_M.gguf', bytes: 5780090816, context: 32768 }],
    note: 'The best all-round coder that fits on the card whole. Reads images.', license: 'MIT',
    tune: { draft_n: 4, sampling: { temperature: 0.6, top_p: 0.95, top_k: 20, min_p: 0 } } },
  { size: '15B', name: 'MiniCPM5 15B', engine: 'llama', repo: 'openbmb/MiniCPM5-15B-A2.5B-GGUF',
    files: [{ vram: 12, file: 'MiniCPM5-15B-A2.5B-Q4_K_M.gguf', bytes: 9115883936, context: 65536 }],
    draft: { repo: 'openbmb/MiniCPM5-15B-A2.5B-DSpark-GGUF', file: 'MiniCPM5-15B-A2.5B-DSpark.gguf', spec: 'draft-dspark' },
    note: 'Uses a sixth of its weights per token, so it answers like a much smaller model.', license: 'Apache 2.0',
    tune: { draft_n: 3, sampling: { temperature: 1, top_p: 0.95, min_p: 0 } } },
  { size: '25B', name: 'Inkling 2 Mini', engine: 'llama', base: 'thinkingmachines/Inkling-2-Mini', repo: 'unsloth/Inkling-2-Mini-GGUF',
    files: [{ vram: 12, file: 'Inkling-2-Mini-UD-Q4_K_XL.gguf', bytes: 17629760736, context: 65536 }],
    note: 'Bigger than a 16 GB card: part of it waits in system memory. Careful reasoning. Reads images.', license: 'Apache 2.0',
    tune: {} },
  { size: '35B', name: 'Qwen4 35B-A3B', engine: 'llama', base: 'Qwen/Qwen4-35B-A3B', repo: 'unsloth/Qwen4-35B-A3B-GGUF',
    files: [{ vram: 12, file: 'UD-IQ3_XXS/Qwen4-35B-A3B-UD-IQ3_XXS-00001-of-00002.gguf', bytes: 28735222048, context: 65536 }],
    note: 'The strongest coder here, and fast for its size. Needs 32 GB of system memory. Reads images.', license: 'Apache 2.0',
    tune: { on_disk: 10986, sampling: { min_p: 0 },
      moe: { layers: [...Array(24).fill(306), ...Array(8).fill(416), ...Array(8).fill(356)], base: 3550, per_64k: 1200 } } },

  // TensorRT-LLM: the whole model and its context must fit in VRAM. cc: oldest GPU generation (12 = RTX 50, 8.9 = RTX 40).
  // kv: bytes of cache per token. think: the parser expects thinking, but the template only does it when asked.
  // Tried and left out: Nemotron 3 Nano 4B (passed 1 coding task of 12), Qwen3 14B (2 of 6), Gemma 4 12B (runs out of
  // memory on 16 GB: the engine builds it unquantized first).
  { size: '2B', name: 'Qwen3.5 2B', engine: 'trt', repo: 'Qwen/Qwen3.5-2B', quant: 'BF16', bytes: 4548221488, context: 131072, context_max: 262144,
    note: 'For quick questions and single tool calls. Too small to finish a coding job.', license: 'Apache 2.0',
    trt: { cc: 8.6, kv: 12288, recurrent: true, think: true, args: ['--tool_parser', 'qwen3_coder', '--reasoning_parser', 'qwen3_5'] },
    tune: { sampling: { temperature: 1, top_p: 0.95, top_k: 20, presence_penalty: 1.5 } } },
  { size: '4B', name: 'Qwen3.5 4B', engine: 'trt', repo: 'Qwen/Qwen3.5-4B', quant: 'BF16', bytes: 9319828096, context: 65536, context_max: 262144,
    note: 'Finishes small coding tasks, though not every time. Runs on RTX 30 cards and newer.', license: 'Apache 2.0',
    trt: { cc: 8.6, kv: 16384, recurrent: true, think: true, args: ['--tool_parser', 'qwen3_coder', '--reasoning_parser', 'qwen3_5'] },
    tune: { sampling: { temperature: 0.6, top_p: 0.95, top_k: 20 } } },
  { size: '9B', name: 'Ornith 1.5 9B', engine: 'trt', repo: 'ornith-ai/Ornith-1.5-9B-NVFP4', quant: 'NVFP4', bytes: 8818103892, context: 65536, context_max: 262144,
    note: 'The same model as the llama.cpp 9B, on the engine that reads prompts fastest.', license: 'MIT',
    trt: { cc: 12, kv: 16384, kv_dtype: 'fp8', recurrent: true, think: true, args: ['--tool_parser', 'qwen3_coder', '--reasoning_parser', 'qwen3_5'] },
    tune: { sampling: { temperature: 0.6, top_p: 0.95, top_k: 20 } } },

  // Basalt: RTX 50 only, and the files are its own format. Every model it runs (docs/models in its repo), each with the best
  // file per card and PC: vram and ram are the least it's meant for, in GB. ways: settings to load it with, the fastest first, and
  // the free GB on the card each takes: `card`, plus per_64k for each 64K of context. locked: see memoryPlan in basalt.mjs.
  // tested: ran here, on 16 GB and 32 GB. The screen says so for the rest, which go by Basalt's own documentation.
  { size: '30B', name: 'Muse Glimmer 1.5 30B', engine: 'basalt', base: 'meta-models/Muse-Glimmer-1.5-30B', context_max: 262144, license: 'Apache 2.0',
    files: [{ vram: 24, ram: 16, whole: true, repo: 'jesdga/Muse-Glimmer-1.5-Basalt', file: 'Muse-Glimmer-1.5-30B-NVFP4.basalt', quant: 'NVFP4', bytes: 19307681408, context: 131072 },
      { vram: 16, ram: 16, whole: true, repo: 'florian862-art/Muse-Glimmer-1.5-30B-STQ-Basalt', file: 'Muse-Glimmer-1.5-30B-STQ-2.50bpw-Attn3.00.basalt', quant: 'STQ 2.5-bit', bytes: 13305826627, context: 65536, tested: true,
        ways: [{ card: 12.8, per_64k: 0.42, args: { spec: 16, 'vram-reserve-mib': 300 } }, { card: 10, per_64k: 0.42, args: { spec: 0, 'vram-reserve-mib': 512 } }] },
      { vram: 12, ram: 16, whole: true, repo: 'florian862-art/Muse-Glimmer-1.5-30B-STQ-Basalt', file: 'Muse-Glimmer-1.5-30B-STQ-2.00bpw-Attn2.50.basalt', quant: 'STQ 2-bit', bytes: 11735059552, context: 65536,
        ways: [{ card: 11.3, per_64k: 0.42, args: { spec: 16, 'vram-reserve-mib': 300 } }, { card: 8.5, per_64k: 0.42, args: { spec: 0, 'vram-reserve-mib': 512 } }] }],
    note: "Codes better than Qwen4, but writes slowly. Fits on the card whole, so it needs little system memory. Reads images.", tune: {} },
  { size: '35B', name: 'Qwen4 35B-A3B', engine: 'basalt', base: 'Qwen/Qwen4-35B-A3B', context_max: 262144, license: 'Apache 2.0',
    files: [{ vram: 24, ram: 32, whole: true, repo: 'jesdga/Qwen4-35B-A3B-Basalt', file: 'Qwen4-35B-A3B-NVFP4.basalt', quant: 'NVFP4', bytes: 34384266513, context: 131072 },
      { vram: 16, ram: 16, repo: 'florian862-art/Qwen4-35B-A3B-STQ-Basalt', file: 'Qwen4-35B-A3B-STQ-3.000bpw-16GB.basalt', quant: 'STQ 3-bit', bytes: 28511192485, context: 65536, tested: true },
      { vram: 12, ram: 16, repo: 'florian862-art/Qwen4-35B-A3B-STQ-Basalt', file: 'Qwen4-35B-A3B-STQ-2.750bpw-12GB.basalt', quant: 'STQ 2.75-bit', bytes: 27504559555, context: 65536 },
      { vram: 8, ram: 16, repo: 'florian862-art/Qwen4-35B-A3B-STQ-Basalt', file: 'Qwen4-35B-A3B-STQ-2.500bpw-8GB.basalt', quant: 'STQ 2.5-bit', bytes: 26497926593, context: 65536 }],
    note: 'Writes four times as fast as Muse Glimmer, and codes almost as well. Reads images.', tune: {} },
  { size: '25B', name: 'Inkling 2 Mini', engine: 'basalt', base: 'thinkingmachines/Inkling-2-Mini', context_max: 131072, license: 'Apache 2.0',
    files: [{ vram: 16, ram: 32, locked: true, tested: true, repo: 'jesdga/Inkling-2-Mini-Basalt', file: 'Inkling-2-Mini-NVFP4-MX8.basalt', quant: 'NVFP4', bytes: 19606374189, context: 65536 }],
    note: 'The strongest coder here. Three times the speed of its llama.cpp version, but it needs 13 to 15 GB of free system memory. Reads images.', tune: {} },
  { size: '26B', name: 'Gemma 4 26B-A4B', engine: 'basalt', base: 'google/gemma-4-26B-A4B-it', context_max: 262144, license: 'Apache 2.0',
    files: [{ vram: 16, ram: 32, repo: 'jesdga/Gemma-4-Basalt', file: 'Gemma-4-26B-A4B-it-NVFP4-F8.basalt', quant: 'NVFP4', bytes: 18425226881, context: 65536, tested: true }],
    note: 'Codes about as well as Qwen4 and writes half as fast. Part of it waits in system memory. Reads images.', tune: {} },
  { size: '12B', name: 'Gemma 4 12B', engine: 'basalt', base: 'google/gemma-4-12B-it', context_max: 131072, license: 'Apache 2.0',
    files: [{ vram: 16, ram: 16, whole: true, repo: 'jesdga/Gemma-4-Basalt', file: 'Gemma-4-12B-it-F8.basalt', quant: 'FP8', bytes: 14386134288, context: 32768 }],
    note: 'Text only. Takes nearly all of a 16 GB card.', tune: {} },
  { size: '27B', name: 'Qwen3.8 27B', engine: 'basalt', base: 'Qwen/Qwen3.8-27B', context_max: 262144, license: 'Apache 2.0',
    files: [{ vram: 24, ram: 16, whole: true, repo: 'jesdga/Qwen3.8-27B-Basalt', file: 'Qwen3.8-27B-QUASAR-NVFP4.basalt', quant: 'NVFP4', bytes: 21149505930, context: 65536 }],
    note: 'Must fit on the card whole. Reads images.', tune: {} },
  { size: '31B', name: 'Gemma 4 31B', engine: 'basalt', base: 'google/gemma-4-31B-it', context_max: 131072, license: 'Apache 2.0',
    files: [{ vram: 32, ram: 16, whole: true, repo: 'jesdga/Gemma-4-Basalt', file: 'Gemma-4-31B-it-NVFP4-F8.basalt', quant: 'NVFP4', bytes: 26128119876, context: 65536 }],
    note: 'Must fit on the card whole. Reads images.', tune: {} },
  { size: '35B', name: 'Qwen3.6 35B-A3B', engine: 'basalt', base: 'Qwen/Qwen3.6-35B-A3B', context_max: 262144, license: 'Apache 2.0',
    files: [{ vram: 24, ram: 16, whole: true, repo: 'jesdga/Qwen3.6-35B-A3B-Basalt', file: 'Qwen3.6-35B-A3B-NVFP4.basalt', quant: 'NVFP4', bytes: 22642604981, context: 65536 }],
    note: 'The model before Qwen4. Take Qwen4 unless you have a reason not to.', tune: {} },
  { size: '95B', name: 'Mistral 5 Nano Preview', engine: 'basalt', base: 'mistralai/NemoChonk-Nano-95B-A7B-Preview', context_max: 262144, license: "Mistral's own license, read it before commercial use",
    files: [{ vram: 16, ram: 64, repo: 'jesdga/Mistral-5-Nano-Basalt', file: 'Mistral-5-Nano-Preview-MXFP4.basalt', quant: 'MXFP4', bytes: 59214119810, context: 65536 }],
    note: 'Uses 7B of its 95B a token. The rest waits in system memory. Reads images.', tune: {} },
  { size: 'XL', name: 'Qwen3.8 Flash-Next', engine: 'basalt', base: 'Qwen/Qwen3.8-Flash-Next', context_max: 262144, license: 'Qwen Community license',
    files: [{ vram: 16, ram: 128, repo: 'jesdga/Qwen3.8-Flash-Next-Basalt', file: 'Qwen3.8-FN-NVFP4-DQ6_K.basalt', quant: 'NVFP4', bytes: 131681979197, context: 65536 },
      { vram: 16, ram: 96, repo: 'jesdga/Qwen3.8-Flash-Next-Basalt', file: 'Qwen3.8-FN-UD-IQ3_XXS.basalt', quant: 'UD-IQ3_XXS', bytes: 87602085467, context: 65536 },
      { vram: 16, ram: 64, repo: 'jesdga/Qwen3.8-Flash-Next-Basalt', file: 'Qwen3.8-FN-UD-IQ1_M.basalt', quant: 'UD-IQ1_M', bytes: 72032776054, context: 65536 }],
    note: 'For PCs with a lot of system memory. Reads images.', tune: {} },
  { size: 'XL', name: 'ERNIE 5.5 Flash', engine: 'basalt', base: 'baidu/ERNIE-5.5-Flash-Preview', context_max: 262144, license: 'Apache 2.0',
    files: [{ vram: 16, ram: 192, repo: 'florian862-art/ERNIE-5.5-Flash-Preview-Basalt', file: 'ERNIE-5.5-Flash-Preview-MXFP4.basalt', quant: 'MXFP4', bytes: 166719235602, context: 65536 },
      { vram: 16, ram: 128, repo: 'florian862-art/ERNIE-5.5-Flash-Preview-STQ-Basalt', file: 'ERNIE-5.5-Flash-Preview-STQ-2.750bpw-v2.basalt', quant: 'STQ 2.75-bit', bytes: 116512631166, context: 65536 }],
    note: 'Text only. For workstations.', tune: {} },
  { size: 'XL', name: 'Hy4 Flash', engine: 'basalt', base: 'tencent/Hy4-flash', context_max: 262144, license: 'Tencent Hy license',
    files: [{ vram: 16, ram: 192, repo: 'jesdga/Hy4-flash-Basalt', file: 'Hy4-flash-NVFP4.basalt', quant: 'NVFP4', bytes: 158746168309, context: 65536 },
      { vram: 16, ram: 96, repo: 'florian862-art/Hy4-flash-Hybrid-Q4_K-Q3_K-Basalt', file: 'Hy4-flash-Hybrid-25L-Q4_K-16L-Q3_K.basalt', quant: 'Q4_K and Q3_K', bytes: 150001043051, context: 65536 }],
    note: 'For workstations. Reads images.', tune: {} },
  { size: 'XL', name: 'GLM 5.3 Flash', engine: 'basalt', base: 'zai-org/GLM-5.3-Flash', context_max: 131072, license: 'MIT',
    files: [{ vram: 16, ram: 192, repo: 'jabbatheduck/GLM-5.3-Flash-NVFP4-Basalt', file: 'GLM-5.3-Flash-NVFP4.basalt', quant: 'NVFP4', bytes: 182628126866, context: 65536 }],
    note: "Text only, for workstations. Basalt's support for it is early.", tune: {} },
  { size: 'XL', name: 'DeepSeek V4.1 Flash', engine: 'basalt', base: 'deepseek-ai/DeepSeek-V4.1-Flash-1214', context_max: 262144, license: 'MIT',
    files: [{ vram: 16, ram: 256, repo: 'jesdga/DeepSeek-V4.1-Flash-1214-Basalt', file: 'DeepSeek-V4.1-Flash-1214-UD-IQ1_M.basalt', quant: 'UD-IQ1_M', bytes: 259957052610, context: 65536 }],
    note: 'For servers. With less memory it reads from the SSD, at about 3 tokens a second.', tune: {} },
];

/** The pick a downloaded or offered model belongs to. By file first: Gemma's three share a repo. */
export const entryFor = (m) => CATALOG.find((c) => c.files?.some((f) => f.file === m.file && (f.repo ?? c.repo) === m.repo)) ?? CATALOG.find((c) => c.repo && c.repo === m.repo);

/** VRAM a TensorRT model takes at this context: weights, cache, and 1.5 GiB of buffers and CUDA graphs. */
export const trtNeeds = (c, context) => c.bytes + c.trt.kv * context + 1.5 * GiB;
/** The largest context that fits the card, leaving 1.5 GiB to Windows. 0: not even 16K fits. */
export function trtContext(c, g) {
  if (!g) return 0;
  const room = (g.total_mib - 1536) * 2 ** 20;
  return [262144, 131072, 65536, 32768, 16384].find((n) => n <= c.context_max && trtNeeds(c, n) <= room) ?? 0;
}
