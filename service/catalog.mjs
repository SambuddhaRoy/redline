// Redline's own picks: one model per size for each engine, with the settings measured for it (README, "Tuned models").
// Anything else on Hugging Face still runs, with the general flags in engine.mjs.
import { GiB } from './config.mjs';

// files: best first; `vram` is the smallest card (GB) it's meant for. draft: a drafter that lives in another repo.
// tune.draft_n: tokens drafted at a time, where 2 isn't the fastest.
// tune.sampling fills in what a request leaves out. tune.kv is the KV cache type for keys and values.
export const CATALOG = [
  { size: '2B', name: 'LFM3 1.7B', engine: 'llama', repo: 'LiquidAI/LFM3-1.7B-GGUF',
    files: [{ vram: 4, file: 'LFM3-1.7B-Q8_0.gguf', bytes: 1846238496, context: 131072 }],
    note: 'Very fast. Good for quick edits and simple tool calls, not for long jobs on its own.',
    license: 'LFM license: free unless your company makes over $10M a year',
    tune: { kv: ['f16', 'f16'] } }, // q8 saves 0.3 GB and costs 8% of its writing speed
  // Nanbeige 4.3 3B scores higher in public tests. Here both passed every coding task it finished, and Spark took a fifth
  // of the time, reads 2.5 times as fast and has room for twice the context.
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
    tune: { sampling: { min_p: 0 } } },

  // TensorRT-LLM: the whole model and its context must fit in VRAM. cc: oldest GPU generation (12 = RTX 50, 8.9 = RTX 40).
  // kv: bytes of cache per token. think: the parser expects thinking, but the template only does it when asked.
  { size: '2B', name: 'Qwen3.5 2B', engine: 'trt', repo: 'Qwen/Qwen3.5-2B', quant: 'BF16', bytes: 4548221488, context: 131072, context_max: 262144,
    note: 'Unquantized. Better at calling tools than its size suggests.', license: 'Apache 2.0',
    trt: { cc: 8.6, kv: 12288, recurrent: true, think: true, args: ['--tool_parser', 'qwen3_coder', '--reasoning_parser', 'qwen3_5'] },
    tune: { sampling: { temperature: 0.6, top_p: 0.95, top_k: 20 } } },
  { size: '4B', name: 'Nemotron 3 Nano 4B', engine: 'trt', repo: 'nvidia/NVIDIA-Nemotron-3-Nano-4B-FP8', quant: 'FP8', bytes: 5267055808, context: 131072, context_max: 262144,
    note: "NVIDIA's own small agent model. Built for speed and very long inputs.", license: 'NVIDIA Nemotron Open Model License',
    trt: { cc: 8.9, kv: 8192, kv_dtype: 'fp8', recurrent: true, args: ['--tool_parser', 'qwen3_coder', '--reasoning_parser', 'nano-v3'] }, tune: {} },
  { size: '9B', name: 'Ornith 1.5 9B', engine: 'trt', repo: 'ornith-ai/Ornith-1.5-9B-NVFP4', quant: 'NVFP4', bytes: 8818103892, context: 65536, context_max: 262144,
    note: 'The same model as the llama.cpp 9B, on the engine that reads prompts fastest.', license: 'MIT',
    trt: { cc: 12, kv: 16384, kv_dtype: 'fp8', recurrent: true, think: true, args: ['--tool_parser', 'qwen3_coder', '--reasoning_parser', 'qwen3_5'] },
    tune: { sampling: { temperature: 0.6, top_p: 0.95, top_k: 20 } } },
  { size: '14B', name: 'Qwen3 14B', engine: 'trt', repo: 'nvidia/Qwen3-14B-NVFP4', quant: 'NVFP4', bytes: 10544431632, context: 32768, context_max: 40960,
    note: 'The biggest that fits a 16 GB card on this engine. Its short context limits it to small tasks.', license: 'Apache 2.0',
    trt: { cc: 12, kv: 81920, kv_dtype: 'fp8', args: ['--tool_parser', 'qwen3', '--reasoning_parser', 'qwen3'] }, tune: {} },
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
