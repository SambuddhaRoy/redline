// Redline's own picks: one model per size for each engine, with the settings measured for it (docs/speed.md, "Tuned models").
// Anything else on Hugging Face still runs, with the general flags in engine.mjs.
import { GiB } from './config.mjs';

// files: best first; `vram` is the smallest card (GB) it's meant for. draft: a drafter that lives in another repo.
// tune.draft_n: tokens drafted at a time, where 2 isn't the fastest.
// tune.on_disk: MiB of the file llama.cpp reads from disk as needed. tune.moe turns on the expert cache (engine.mjs, placement):
// MiB of experts in each layer of that file, and of everything else on the card: `base` plus `per_64k` for each 64K of context.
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
  { size: '25B', name: 'Inkling 2 Mini', engine: 'llama', repo: 'unsloth/Inkling-2-Mini-GGUF',
    files: [{ vram: 12, file: 'Inkling-2-Mini-UD-Q4_K_XL.gguf', bytes: 17629760736, context: 65536 }],
    note: 'Bigger than a 16 GB card: part of it waits in system memory. Careful reasoning. Reads images.', license: 'Apache 2.0',
    tune: {} },
  { size: '35B', name: 'Qwen4 35B-A3B', engine: 'llama', repo: 'unsloth/Qwen4-35B-A3B-GGUF',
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

  // Basalt: RTX 50 only, and the file is its own format. vram and ram: the smallest card and PC it was tested on, in GB.
  // Its Qwen4 pack read 3.4 times as fast as llama.cpp here, but ran system memory down to 2 GB at full speed, so it's left out.
  { size: '25B', name: 'Inkling 2 Mini', engine: 'basalt', repo: 'jesdga/Inkling-2-Mini-Basalt', file: 'Inkling-2-Mini-NVFP4-MX8.basalt', quant: 'NVFP4', bytes: 19606374189, context: 65536, context_max: 131072,
    note: 'The same model as the llama.cpp 25B. Reads and writes three times as fast.', license: 'Apache 2.0',
    basalt: { vram: 16, ram: 32 }, tune: {} },
];

export const entryFor = (m) => CATALOG.find((c) => c.repo === m.repo);

/** VRAM a TensorRT model takes at this context: weights, cache, and 1.5 GiB of buffers and CUDA graphs. */
export const trtNeeds = (c, context) => c.bytes + c.trt.kv * context + 1.5 * GiB;
/** The largest context that fits the card, leaving 1.5 GiB to Windows. 0: not even 16K fits. */
export function trtContext(c, g) {
  if (!g) return 0;
  const room = (g.total_mib - 1536) * 2 ** 20;
  return [262144, 131072, 65536, 32768, 16384].find((n) => n <= c.context_max && trtNeeds(c, n) <= room) ?? 0;
}
