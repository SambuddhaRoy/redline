// Every number on the site comes from here. Measured on one PC: RTX 5070 Ti 16 GB, Ryzen 7 9700X, 31 GB RAM, Windows 11.
export const release = 'https://github.com/SambuddhaRoy/redline/releases/latest';
// Tokens per second, 64K context, 13-17K-token prompts, 600 tokens out. stock: llama-server with default settings, same
// build and file. read: prompt processing. write: generation.
export const race = [
  { model: 'Ornith 1.5 9B', stock: { read: 4876, write: 89.8 }, redline: { read: 4317, write: 159.2 } },
  { model: 'Inkling 2 Mini', stock: { read: 594, write: 37.5 }, redline: { read: 1410, write: 50.9 } },
  { model: 'Qwen4 35B-A3B', stock: { read: 1348, write: 78.3 }, redline: { read: 1942, write: 91.5 } },
];
// The app's picks (service/catalog.mjs), measured through Redline itself: three runs, the last one.
export const picks = {
  llama: [
    { size: '2B', name: 'LFM3 1.7B', note: 'Quick edits and simple tool calls', read: 24176, write: 252.9 },
    { size: '4B', name: 'Nanbeige 4.3 3B', note: 'Thinks for a long time before it answers', read: 3089, write: 105.8 },
    { size: '9B', name: 'Ornith 1.5 9B', note: 'The best all-round coder that fits on the card whole', read: 4275, write: 159.2 },
    { size: '15B', name: 'MiniCPM5 15B', note: 'Uses a sixth of its weights per token', read: 6514, write: 201 },
    { size: '25B', name: 'Inkling 2 Mini', note: 'Careful reasoning. Partly in system memory', read: 1410, write: 50.9 },
    { size: '35B', name: 'Qwen4 35B-A3B', note: 'The strongest coder here. Partly in system memory', read: 1942, write: 91.5 },
  ],
  trt: [
    { size: '2B', name: 'Qwen3.5 2B', note: 'Not compressed at all', read: 18922, write: 158.3 },
    { size: '9B', name: 'Ornith 1.5 9B', note: 'The same model as on llama.cpp', read: 5522, write: 108 },
  ],
};
export const agents = ['OpenCode', 'Cline', 'Codex CLI', 'Claude Code', 'GitHub Copilot CLI', 'Goose', 'Hermes Agent', 'Kilo Code', 'Pi', 'Crush', 'Mistral Vibe'];
