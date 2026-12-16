// Every number on the site comes from here. Measured on one PC: RTX 5070 Ti 16 GB, Ryzen 7 9700X, 31 GB RAM, Windows 11.
export const release = 'https://github.com/SambuddhaRoy/redline/releases/latest';
// Tokens per second, 64K context, 13-17K-token prompts, 600 tokens out. stock: llama-server with default settings, same
// build and file. read: prompt processing. write: generation.
export const race = [
  { model: 'Ornith 1.5 9B', stock: { read: 4876, write: 89.8 }, redline: { read: 4736, write: 205.5 } },
  { model: 'Inkling 2 Mini', stock: { read: 580, write: 35.1 }, redline: { read: 1304, write: 48.2 } },
  { model: 'Qwen4 35B-A3B', stock: { read: 1257, write: 73.6 }, redline: { read: 1792, write: 84.7 } },
];
// The app's picks (service/catalog.mjs), measured through Redline itself: medians of at least three runs, at each
// pick's own context. Inkling and Qwen4: llama-server with the settings Redline gives it, at 64K.
export const picks = {
  llama: [
    { size: '2B', name: 'LFM3 1.7B', note: 'Quick edits and simple tool calls', read: 26569, write: 277.9 },
    { size: '4B', name: 'Spark X2.6 4B', note: 'Small, and finishes real coding tasks', read: 8746, write: 140.6 },
    { size: '9B', name: 'Ornith 1.5 9B', note: 'The best all-round coder that fits on the card whole', read: 4736, write: 205.5 },
    { size: '15B', name: 'MiniCPM5 15B', note: 'Uses a sixth of its weights per token', read: 7383, write: 265.4 },
    { size: '25B', name: 'Inkling 2 Mini', note: 'Careful reasoning. Partly in system memory', read: 1304, write: 48.2 },
    { size: '35B', name: 'Qwen4 35B-A3B', note: 'The strongest coder here. Partly in system memory', read: 1792, write: 84.7 },
  ],
  trt: [
    { size: '2B', name: 'Qwen3.5 2B', note: 'Quick questions and single tool calls', read: 20601, write: 171.4 },
    { size: '4B', name: 'Qwen3.5 4B', note: 'Small coding tasks, on RTX 30 and newer', read: 9001, write: 81.2 },
    { size: '9B', name: 'Ornith 1.5 9B', note: 'Finished every coding task. Needs an RTX 50', read: 6248, write: 119.5 },
  ],
};
export const agents = ['OpenCode', 'Cline', 'Codex CLI', 'Claude Code', 'GitHub Copilot CLI', 'Goose', 'Hermes Agent', 'Kilo Code', 'Pi', 'Crush', 'Mistral Vibe'];
