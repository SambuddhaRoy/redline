// Models: the local library, Hugging Face search, and downloads. Search finds GGUFs, for llama.cpp; the other engines' models come from the catalog.
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { totalmem } from 'node:os';
import { join } from 'node:path';
import { CATALOG, entryFor, trtContext } from './catalog.mjs';
import { lacks } from './basalt.mjs';
import { GiB, MODELS, fetchTo } from './config.mjs';

const HF = 'https://huggingface.co';
const SHARD = /-(\d{5})-of-(\d{5})\.gguf$/;

/** Downloaded models: one folder each, described by model.json. */
export function library() {
  return readdirSync(MODELS, { withFileTypes: true }).flatMap((d) => {
    const dir = join(MODELS, d.name);
    try { return [{ ...JSON.parse(readFileSync(join(dir, 'model.json'), 'utf8')), dir }]; } catch { return []; } // no model in it, or a damaged one
  });
}

export function remove(id) {
  const m = library().find((x) => x.id === id);
  if (!m) throw new Error(`No downloaded model '${id}'.`);
  rmSync(m.dir, { recursive: true, force: true });
}

/** 'Inkling-2-Mini-UD-Q4_K_XL.gguf' -> id 'inkling-2-mini-ud-q4-k-xl', quant 'UD-Q4_K_XL'. */
const stem = (file) => file.split('/').pop().replace(SHARD, '.gguf').replace(/\.gguf$/, '');
export const modelId = (file) => stem(file).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const quantOf = (file) => stem(file).match(/(?:UD-)?I?Q\d\w*|BF16|F16|MXFP4\w*/i)?.[0] ?? stem(file);
const shards = (file) => {
  const m = file.match(SHARD);
  if (!m) return [file];
  return Array.from({ length: +m[2] }, (_, i) => file.replace(SHARD, `-${String(i + 1).padStart(5, '0')}-of-${m[2]}.gguf`));
};

/** Where a model of this size runs: all on the GPU, partly in system RAM (slower), all in system RAM when there's no
 *  card with memory of its own (slow), or not at all. */
export function fit(bytes, g) {
  const need = bytes + 2.5 * GiB; // ponytail: 64K of q8 KV cache plus compute buffers, measured on Inkling and Qwen4
  if (!g || g.shared) return need <= totalmem() * 0.7 ? 'ram' : 'too big';
  const vram = g.total_mib * 2 ** 20;
  return need <= vram ? 'gpu' : need <= vram + totalmem() * 0.7 ? 'partial' : 'too big';
}

export async function search(q) {
  const url = `${HF}/api/models?search=${encodeURIComponent(q)}&filter=gguf&sort=downloads&direction=-1&limit=30`;
  const res = await fetch(url, { headers: { 'User-Agent': 'redline' } });
  if (!res.ok) throw new Error(`Hugging Face search failed (${res.status}).`);
  return (await res.json()).map((m) => ({ repo: m.id, downloads: m.downloads, likes: m.likes, updated: m.lastModified }));
}

async function repoInfo(repo) {
  const res = await fetch(`${HF}/api/models/${repo}?blobs=true`, { headers: { 'User-Agent': 'redline' } });
  if (res.status === 401 || res.status === 404) throw new Error(`${repo} doesn't exist on Hugging Face, or is gated.`);
  if (!res.ok) throw new Error(`Hugging Face answered ${res.status} for ${repo}.`);
  const info = await res.json();
  return { sha: info.sha, sizes: Object.fromEntries(info.siblings.map((s) => [s.rfilename, s.size ?? 0])) };
}

/** The quants in a GGUF repo, smallest first. A split GGUF is listed once, by its first part, with all parts' size. */
export async function quants(repo, g) {
  const { sizes } = await repoInfo(repo);
  const have = new Set(library().map((m) => m.id));
  return Object.keys(sizes)
    .filter((f) => f.endsWith('.gguf') && !/^(mmproj|dspark|dflash|mtp|imatrix)/i.test(f.split('/').pop()) && (!SHARD.test(f) || /-00001-of-/.test(f)))
    .map((f) => {
      const bytes = shards(f).reduce((n, p) => n + (sizes[p] ?? 0), 0);
      return { file: f, id: modelId(f), quant: quantOf(f), bytes, fit: fit(bytes, g), downloaded: have.has(modelId(f)) };
    })
    .sort((a, b) => a.bytes - b.bytes);
}

/** Key/value metadata of a local GGUF (the tensor list after it is skipped). Long arrays come back as their length. */
export function ggufMeta(path) {
  const fd = openSync(path, 'r');
  const buf = Buffer.alloc(64 * 2 ** 20); // vocab-heavy headers run to a few MB
  readSync(fd, buf, 0, buf.length, 0);
  closeSync(fd);
  let o = 0;
  const u32 = () => { o += 4; return buf.readUInt32LE(o - 4); };
  const u64 = () => { o += 8; return Number(buf.readBigUInt64LE(o - 8)); };
  const str = () => { const n = u64(); o += n; return buf.toString('utf8', o - n, o); };
  const scalar = { 0: [1, 'readUInt8'], 1: [1, 'readInt8'], 2: [2, 'readUInt16LE'], 3: [2, 'readInt16LE'], 4: [4, 'readUInt32LE'],
    5: [4, 'readInt32LE'], 6: [4, 'readFloatLE'], 7: [1, 'readUInt8'], 10: [8, 'readBigUInt64LE'], 11: [8, 'readBigInt64LE'], 12: [8, 'readDoubleLE'] };
  const value = (t) => {
    if (t === 8) return str();
    if (t === 9) {
      const et = u32(), n = u64(), out = [];
      for (let i = 0; i < n; i++) out.push(value(et));
      return n > 256 ? n : out;
    }
    const [size, fn] = scalar[t];
    o += size;
    const v = buf[fn](o - size);
    return typeof v === 'bigint' ? Number(v) : v;
  };
  if (buf.toString('latin1', 0, 4) !== 'GGUF') throw new Error(`${path} isn't a GGUF file.`);
  o = 8;
  u64(); // tensor count
  const n = u64(), meta = {};
  for (let i = 0; i < n; i++) { const k = str(); meta[k] = value(u32()); }
  return meta;
}

// ---------- downloads ----------
export const downloads = new Map(); // id -> { id, repo, file, bytes, done, status, error }

/** What to fetch for a pick: [{ repo, sha, file, bytes }], plus what model.json will say about it. */
async function ggufPlan(repo, file) {
  const { sha, sizes } = await repoInfo(repo);
  if (!(file in sizes)) throw new Error(`${file} isn't in ${repo}.`);
  const c = entryFor({ repo });
  const part = (f) => ({ repo, sha, file: f, bytes: sizes[f] });
  const parts = shards(file).map(part);
  // A DSpark drafter shipped in the repo (Inkling 2) speeds decoding up when the whole model fits on the GPU
  let draft = Object.keys(sizes).find((f) => /^dspark.*\.gguf$/i.test(f.split('/').pop())) ?? null;
  let spec = draft && 'draft-dspark';
  if (draft) parts.push(part(draft));
  else if (c?.draft) { // some makers keep the drafter in a repo of its own
    const d = await repoInfo(c.draft.repo);
    ({ file: draft, spec } = c.draft);
    parts.push({ repo: c.draft.repo, sha: d.sha, file: draft, bytes: d.sizes[draft] });
  }
  // The vision projector lets the model read images (screenshots, image files the agent opens). F16 runs on any GPU.
  const projectors = Object.keys(sizes).filter((f) => /^mmproj.*\.gguf$/i.test(f)); // top level only; subfolders hold old builds
  const mmproj = projectors.find((f) => /\bb?f16\b/i.test(f)) ?? projectors[0] ?? null;
  if (mmproj) parts.push(part(mmproj));
  const pick = c?.files?.find((f) => f.file === file);
  return { id: modelId(file), parts, describe: (dir) => {
    const meta = ggufMeta(join(dir, file));
    const arch = meta['general.architecture'];
    const template = typeof meta['tokenizer.chat_template'] === 'string' ? meta['tokenizer.chat_template'] : '';
    return { engine: 'llama', file, sha, quant: quantOf(file), bytes: shards(file).reduce((n, p) => n + sizes[p], 0), draft, mmproj,
      spec: spec || (meta[`${arch}.nextn_predict_layers`] ? 'draft-mtp' : null), context: pick?.context,
      context_max: meta[`${arch}.context_length`] ?? 32768, tools: template.includes('tools') };
  } };
}

async function trtPlan(c, g) {
  const { sha, sizes } = await repoInfo(c.repo);
  const parts = Object.keys(sizes).filter((f) => /^[^/.][^/]*\.(safetensors|json|jinja|txt|model)$/.test(f)) // never *.py: no remote code
    .map((f) => ({ repo: c.repo, sha, file: f, bytes: sizes[f] }));
  const most = trtContext(c, g);
  return { id: modelId(c.repo), parts, describe: () => ({ engine: 'trt', file: null, sha, quant: c.quant, bytes: c.bytes, draft: null, mmproj: null, spec: null,
    context: Math.min(c.context, most), context_max: most, tools: true }) };
}

async function basaltPlan(c) { // one file with everything in it: weights, tokenizer, drafter and vision
  const { sha, sizes } = await repoInfo(c.repo);
  if (!(c.file in sizes)) throw new Error(`${c.file} isn't in ${c.repo}.`);
  return { id: modelId(c.repo), parts: [{ repo: c.repo, sha, file: c.file, bytes: sizes[c.file] }], describe: () => ({ engine: 'basalt', file: c.file, sha, quant: c.quant,
    bytes: sizes[c.file], draft: null, mmproj: c.file, spec: null, context: c.context, context_max: c.context_max, tools: true }) };
}

/** file: a GGUF in the repo. Without one, repo must be a TensorRT or Basalt pick from the catalog. */
export async function download(repo, file, onDone = () => {}, g = null) {
  const c = file ? null : CATALOG.find((x) => x.engine !== 'llama' && x.repo === repo);
  if (!file && !c) throw new Error('Pick a file to download.');
  const id = modelId(file ?? repo);
  if (downloads.get(id)?.status === 'downloading') return downloads.get(id);
  const job = { id, repo, file, bytes: 0, done: 0, status: 'downloading', error: null, abort: new AbortController() };
  downloads.set(id, job); // before the lookup: a second click must find it
  let plan;
  try { plan = file ? await ggufPlan(repo, file) : c.engine === 'trt' ? await trtPlan(c, g) : await basaltPlan(c); } catch (e) { downloads.delete(id); throw e; }
  const { parts, describe } = plan;
  job.bytes = parts.reduce((n, p) => n + p.bytes, 0);
  (async () => {
    const dir = join(MODELS, id);
    for (const p of parts) {
      if (existsSync(join(dir, p.file))) { job.done += p.bytes; continue; }
      await fetchTo(`${HF}/${p.repo}/resolve/${p.sha}/${p.file}`, join(dir, p.file), { bytes: p.bytes, onBytes: (n) => (job.done += n), signal: job.abort.signal });
    }
    writeFileSync(join(dir, 'model.json'), JSON.stringify({ id, repo, ...describe(dir), downloaded_at: Date.now() }, null, 1));
    job.status = 'done';
    onDone();
  })().catch((e) => Object.assign(job, { status: job.abort.signal.aborted ? 'cancelled' : 'error', error: e.message }));
  return job;
}

/** The catalog as this PC sees it: the right file for the card, whether it fits, whether it's already here. */
export function catalog(g) {
  const cc = g?.cc ?? 0;
  const have = new Set(library().map((m) => m.id));
  const vram = g && !g.shared ? Math.round(g.total_mib / 1024) : 0;
  return CATALOG.map(({ files, trt, basalt, tune, draft, ...c }) => {
    if (c.engine === 'llama') {
      const f = files.find((x) => x.vram <= vram) ?? files.at(-1);
      return { ...c, id: modelId(f.file), file: f.file, quant: quantOf(f.file), bytes: f.bytes, context: f.context, fit: fit(f.bytes, g), downloaded: have.has(modelId(f.file)) };
    }
    if (c.engine === 'basalt') return { ...c, id: modelId(c.repo), file: null, fit: lacks({ basalt }, g) ?? 'partial', downloaded: have.has(modelId(c.repo)) };
    const most = cc >= trt.cc ? trtContext({ ...c, trt }, g) : 0;
    return { ...c, id: modelId(c.repo), file: null, context: Math.min(c.context, most), fit: most ? 'gpu' : cc < trt.cc ? `needs an RTX ${trt.cc >= 12 ? '50' : '30'}-series card${trt.cc >= 12 ? '' : ' or newer'}` : 'too big', downloaded: have.has(modelId(c.repo)) };
  });
}

/** Stops a running download, which can resume later. On a stopped one: throws away what's on disk and forgets it. */
export function cancel(id) {
  const job = downloads.get(id);
  if (!job) return;
  if (job.status === 'downloading') return job.abort.abort();
  downloads.delete(id);
  const dir = join(MODELS, id); // id is a key of the map, so never a path from outside
  if (!existsSync(join(dir, 'model.json'))) rmSync(dir, { recursive: true, force: true });
}
