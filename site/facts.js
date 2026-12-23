// Every number on the site comes from here. Measured on one PC: RTX 5070 Ti 16 GB, Ryzen 7 9700X, 32 GB RAM (one stick), Windows 11.
// Tokens per second, 64K context, 13-17K-token prompts, 600 tokens out. stock: llama-server with default settings, same
// build and file. read: prompt processing. write: generation.
export const race = [
  { model: 'Ornith 1.5 9B', stock: { read: 4876, write: 89.8 }, redline: { read: 4736, write: 205.5 } },
  { model: 'Inkling 2 Mini', stock: { read: 580, write: 35.1 }, redline: { read: 2109, write: 48.2 } },
  { model: 'Qwen4 35B-A3B', stock: { read: 1257, write: 73.6 }, redline: { read: 1724, write: 161.8 } },
];
// The app's picks (service/catalog.mjs), measured through Redline itself: medians of at least three runs, at each
// pick's own context.
export const picks = {
  llama: [
    { size: '2B', name: 'LFM3 1.7B', note: 'Quick edits and simple tool calls', read: 24950, write: 291.5, quant: 'Q8', context: '128K', passed: 5, minutes: 15 },
    { size: '4B', name: 'Spark X2.6 4B', note: 'Small, and finishes real coding tasks', read: 8746, write: 140.6, quant: 'Q8', context: '128K', passed: 6, minutes: 4 },
    { size: '9B', name: 'Ornith 1.5 9B', note: 'The best all-round coder that fits on the card whole', read: 4736, write: 205.5, quant: 'Q6_K', context: '64K', passed: 6, minutes: 3.5 },
    { size: '15B', name: 'MiniCPM5 15B', note: 'Uses a sixth of its weights per token', read: 7383, write: 265.4, quant: 'Q4_K_M', context: '64K', passed: 6, minutes: 2 },
    { size: '25B', name: 'Inkling 2 Mini', note: 'Careful reasoning. Partly in system memory', read: 2109, write: 48.2, quant: 'Q4_K_XL', context: '64K', passed: 6, minutes: 5.5 },
    { size: '35B', name: 'Qwen4 35B-A3B', note: 'The strongest coder here. Partly in system memory', read: 1724, write: 161.8, quant: 'IQ3_XXS', context: '64K', passed: 6, minutes: 5 },
  ],
  // tasks: functions with hidden checks, not the six small jobs of the others (docs/basalt.md). Inkling was measured on Basalt 0.8.0
  basalt: [
    { size: '35B', name: 'Qwen4 35B-A3B', note: 'The fastest writer on Basalt. Partly in system memory', read: 5947, write: 273.1, quant: 'STQ 3-bit', context: '64K', tasks: '63 of 72' },
    { size: '30B', name: 'Muse Glimmer 1.5 30B', note: 'Codes well, writes slowly. Fits on the card whole', read: 2395, write: 66.1, quant: 'STQ 2.5-bit', context: '64K', tasks: '24 of 24' },
    { size: '26B', name: 'Gemma 4 26B-A4B', note: 'Partly in system memory', read: 6822, write: 140.4, quant: 'NVFP4', context: '64K', tasks: '21 of 24' },
    { size: '25B', name: 'Inkling 2 Mini', note: 'Three times the speed of the same model on llama.cpp', read: 7136, write: 150.3, quant: 'NVFP4', context: '64K', tasks: '72 of 72' },
  ],
  trt: [
    { size: '2B', name: 'Qwen3.5 2B', note: 'Quick questions and single tool calls', read: 20601, write: 171.4, quant: 'BF16', context: '128K', passed: 1, minutes: 32 },
    { size: '4B', name: 'Qwen3.5 4B', note: 'Small coding tasks, on RTX 30 and newer', read: 9001, write: 81.2, quant: 'BF16', context: '64K', passed: 4, minutes: 16 },
    { size: '9B', name: 'Ornith 1.5 9B', note: 'Finished every coding task. Needs an RTX 50', read: 6248, write: 119.5, quant: 'NVFP4', context: '64K', passed: 6, minutes: 8 },
  ],
};
// Inkling 2 Mini on both engines, through OpenCode: four jobs, twice each
export const basalt = [
  { on: 'llama.cpp', read: 2109, write: 48.2, passed: 8, minutes: 29 },
  { on: 'Basalt', read: 7136, write: 150.3, passed: 8, minutes: 9.5 },
];
export const agents = ['OpenCode', 'Cline', 'Codex CLI', 'Claude Code', 'GitHub Copilot CLI', 'Goose', 'Hermes Agent', 'Kilo Code', 'Pi', 'Crush', 'Mistral Vibe'];

// llama-bench, LFM3 1.7B Q8_0, 2,048-token prompt, 64 tokens out, llama.cpp b13361's Vulkan build
export const noCard = [
  { on: 'Ryzen 7 9700X, processor alone', read: 239, write: 16.5 },
  { on: 'Its built-in Radeon graphics', read: 171, write: 11.9 },
];
// What each size runs well on, from the file sizes and contexts in service/catalog.mjs
export const specs = [
  { size: '2B', card: 'None needed. 4 GB makes it fast', ram: '8 GB', disk: '2 GB' },
  { size: '4B', card: '8 GB', ram: '16 GB', disk: '5 GB' },
  { size: '9B', card: '12 GB, or 8 GB for a smaller file', ram: '16 GB', disk: '8 GB' },
  { size: '15B', card: '12 GB', ram: '16 GB', disk: '10 GB' },
  { size: '25B', card: '12 GB', ram: '32 GB', disk: '18 GB' },
  { size: '35B', card: '16 GB', ram: '32 GB', disk: '29 GB' },
];
