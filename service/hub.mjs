// Models: the local library, Hugging Face search, what's trending there, and downloads. Search finds GGUFs for llama.cpp
// and .basalt files; TensorRT's models come from the catalog.
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { totalmem } from 'node:os';
import { join } from 'node:path';
import { CATALOG, entryFor, trtContext } from './catalog.mjs';
import { lacks, memoryPlan, sees } from './basalt.mjs';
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
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
/** A Basalt pick goes by its short name, 'inkling-2-mini-basalt'. */
export const modelId = (file, c) => (c?.engine === 'basalt' ? slug(c.name) + '-basalt' : slug(stem(file)));
const quantOf = (file) => stem(file).match(/(?:UD-)?I?Q\d\w*|STQ-[\d.]+bpw|BF16|F16|(?:NVFP4|MXFP[48])(?:-\w+)?/i)?.[0] ?? stem(file).replace(/\.basalt$/, '');
const shards = (file, all = []) => {
  if (/-01\.basalt$/.test(file)) return all.filter((f) => f.replace(/-\d\d\.basalt$/, '-01.basalt') === file);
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

async function models(query) {
  const res = await fetch(`${HF}/api/models?${query}`, { headers: { 'User-Agent': 'redline' } });
  if (!res.ok) throw new Error(`Hugging Face search failed (${res.status}).`);
  return res.json();
}

/** kind: 'gguf', or 'basalt' for that engine's files. */
export async function search(q, kind) {
  return (await models(`search=${encodeURIComponent(q)}&filter=${kind === 'basalt' ? 'basalt' : 'gguf'}&sort=downloads&direction=-1&limit=30`)).map((m) => ({ repo: m.id, downloads: m.downloads, likes: m.likes, updated: m.lastModified }));
}

async function repoInfo(repo) {
  const res = await fetch(`${HF}/api/models/${repo}?blobs=true`, { headers: { 'User-Agent': 'redline' } });
  if (res.status === 401 || res.status === 404) throw new Error(`${repo} doesn't exist on Hugging Face, or is gated.`);
  if (!res.ok) throw new Error(`Hugging Face answered ${res.status} for ${repo}.`);
  const info = await res.json();
  return { sha: info.sha, sizes: Object.fromEntries(info.siblings.map((s) => [s.rfilename, s.size ?? 0])) };
}

/** The quants in a repo, smallest first. A split file is listed once, by its first part, with all parts' size. */
export async function quants(repo, g, sizes) {
  sizes ??= (await repoInfo(repo)).sizes;
  const have = library(), names = Object.keys(sizes);
  return names
    .filter((f) => (/\.basalt$/.test(f) && !/-(0[2-9]|[1-9]\d)\.basalt$/.test(f)) || f.endsWith('.gguf') && !/^(mmproj|dspark|dflash|mtp|imatrix)/i.test(f.split('/').pop()) && (!SHARD.test(f) || /-00001-of-/.test(f)))
    .map((f) => {
      const bytes = shards(f, names).reduce((n, p) => n + (sizes[p] ?? 0), 0), id = modelId(f, entryFor({ repo, file: f }));
      return { file: f, id, quant: quantOf(f), bytes, fit: (f.endsWith('.basalt') && lacks(null, g)) || fit(bytes, g), downloaded: have.some((m) => m.id === id) };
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

const ears = new Map(); // projector file -> whether it takes sound
/** Whether a downloaded model can listen. Its projector says so; Basalt and TensorRT don't take sound. */
export function hears(m) {
  if (!m.mmproj?.endsWith('.gguf')) return false;
  const f = join(m.dir, m.mmproj);
  if (!ears.has(f)) try { ears.set(f, !!ggufMeta(f)['clip.has_audio_encoder']); } catch { return false; } // still downloading
  return ears.get(f);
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

async function basaltPlan(repo, file, c) { // everything is in it: weights, tokenizer, drafter and vision
  const { sha, sizes } = await repoInfo(repo);
  if (!(file in sizes)) throw new Error(`${file} isn't in ${repo}.`);
  const parts = shards(file, Object.keys(sizes)).map((f) => ({ repo, sha, file: f, bytes: sizes[f] })), f = c?.files.find((x) => x.file === file);
  return { parts, describe: () => ({ engine: 'basalt', file, sha, quant: f?.quant ?? quantOf(file), bytes: parts.reduce((n, p) => n + p.bytes, 0),
    draft: null, mmproj: sees(file) ? file : null, spec: null, context: f?.context ?? 65536, context_max: c?.context_max ?? 262144, tools: true }) };
}

/** file: a GGUF or .basalt file in the repo. Without one, repo must be a TensorRT pick from the catalog. */
export async function download(repo, file, onDone = () => {}, g = null) {
  const c = file ? entryFor({ repo, file }) : CATALOG.find((x) => x.engine === 'trt' && x.repo === repo);
  if (!file && !c) throw new Error('Pick a file to download.');
  const id = modelId(file ?? repo, c);
  if (downloads.get(id)?.status === 'downloading') return downloads.get(id);
  const job = { id, repo, file, bytes: 0, done: 0, status: 'downloading', error: null, abort: new AbortController() };
  downloads.set(id, job); // before the lookup: a second click must find it
  let plan;
  try { plan = !file ? await trtPlan(c, g) : file.endsWith('.basalt') ? await basaltPlan(repo, file, c?.engine === 'basalt' ? c : null) : await ggufPlan(repo, file); } catch (e) { downloads.delete(id); throw e; }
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

/** The catalog as this PC sees it: the right file for the card, whether it fits, whether it's already here.
 *  busy: a model is loaded. Loading another frees its memory first, so what's free now says nothing. */
export function catalog(g, busy) {
  const cc = g?.cc ?? 0;
  const have = new Set(library().map((m) => m.id));
  const vram = g && !g.shared ? Math.round(g.total_mib / 1024) : 0;
  return CATALOG.map(({ files, trt, tune, draft, ...c }) => {
    if (c.engine === 'llama') {
      const f = files.find((x) => x.vram <= vram) ?? files.at(-1);
      return { ...c, id: modelId(f.file), file: f.file, quant: quantOf(f.file), bytes: f.bytes, context: f.context, fit: fit(f.bytes, g), downloaded: have.has(modelId(f.file)) };
    }
    if (c.engine === 'basalt') {
      const f = files.find((x) => !lacks(x, g)) ?? files.at(-1), id = modelId(f.file, c), no = lacks(f, g);
      const { short, of } = no || busy ? {} : memoryPlan(f, f.context, g); // right now, with the apps that are open
      return { ...c, id, repo: f.repo, file: f.file, quant: f.quant, bytes: f.bytes, context: f.context, tested: !!f.tested, short, of, fit: no ?? (f.whole ? 'gpu' : 'partial'), downloaded: have.has(id) };
    }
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

// ---------- trending ----------
// Copies of a model with its refusals trained out fill the charts next to the model itself
const VARIANT = /uncensor|ablit|heretic|oblit|unbound|unfilter|refusal|decensor/i;
const MAKERS = ['unsloth', 'ggml-org', 'lmstudio-community', 'bartowski']; // whose GGUFs to take first, after the model's own maker
const DAY = 24 * 3600_000;
let seen = { at: 0, list: null };

/** The new models people are looking at on Hugging Face, each with the files the engines here could run. */
async function charts() {
  if (seen.list && Date.now() - seen.at < DAY / 4) return seen.list;
  const want = '&expand[]=trendingScore&expand[]=tags&expand[]=createdAt&expand[]=gguf&expand[]=downloads';
  const lists = await Promise.all(['text-generation', 'image-text-to-text'].map((t) => models(`pipeline_tag=${t}&sort=trendingScore&direction=-1&limit=60${want}`)));
  const all = [...new Map(lists.flat().map((m) => [m.id, m])).values()].sort((a, b) => b.trendingScore - a.trendingScore);
  const top = all.filter((m) => {
    const of = m.tags.find((t) => t.startsWith('base_model:quantized:'))?.slice(21);
    // another build of a model that is on the list itself says nothing new. Neither does one only a data centre's tools can read
    return Date.now() - Date.parse(m.createdAt) < 90 * DAY && !VARIANT.test(m.id) && !(of && (!m.tags.includes('gguf') || all.some((x) => x.id === of)));
  }).slice(0, 15);
  const list = await Promise.all(top.map(async (m) => {
    const [maker, name] = m.id.split('/');
    const rank = (r) => { const i = [maker, ...MAKERS].indexOf(r.id.split('/')[0]); return i < 0 ? 9 : i; };
    const builds = m.tags.includes('gguf') ? [m]
      : (await models(`filter=base_model:quantized:${m.id},gguf&sort=downloads&direction=-1&limit=20&expand[]=gguf&expand[]=downloads`)).filter((r) => r.gguf && !VARIANT.test(r.id)).sort((a, b) => rank(a) - rank(b));
    return { base: m.id, name: name.replace(/-GGUF$/i, ''), maker, released: m.createdAt, own: builds[0] === m, ggufs: await Promise.all(builds.slice(0, 3)
      .map(async (b) => ({ repo: b.id, arch: b.gguf?.architecture, params: b.gguf?.total, sizes: (await repoInfo(b.id)).sizes }))) };
  }));
  seen = { at: Date.now(), list };
  return list;
}

/** The GGUF to take on this PC. 4 bits a weight and up is about as good as the original, 3 is worse, 2 a lot worse. A model that uses
 *  part of itself per token (sparse) is still fast with the rest in system memory, others are slow there. own: the maker built these. */
export function bestQuant(list, params, { name, own }) {
  const real = (q) => q.bytes * 8 / params || 4; // some repos don't say how many weights there are
  const files = list.map((q) => ({ ...q, bits: +(q.quant.match(/Q(\d)/i)?.[1] ?? real(q)) })).filter((q) => own || (real(q) > 1 && real(q) < 10));
  const on = (fit, least) => files.filter((q) => q.fit === fit && (own || q.bits >= least));
  const partial = () => on('partial', 4)[0] ?? on('partial', 3).at(-1); // the smallest good one: less of it waits
  return on('gpu', 4).at(-1) ?? (/\bA\d+(\.\d+)?B\b/i.test(name) ? partial() : null) ?? on('gpu', 3).at(-1) ?? partial()
    ?? on('gpu', 2).at(-1) ?? on('partial', 2).at(-1) ?? on('ram', 4)[0] ?? on('ram', 2).at(-1) ?? null;
}

/** Trending models, each with the best way to run it here: `way` is what the download button takes, or `why` there's none.
 *  knows(arch): whether the installed llama.cpp can run that architecture. busy: see catalog. */
export async function trending(g, knows, busy) {
  const picks = catalog(g, busy), can = (c) => ['gpu', 'partial', 'ram'].includes(c.fit);
  return Promise.all((await charts()).map(async (m) => {
    const row = { base: m.base, name: m.name, maker: m.maker, released: m.released };
    const ours = picks.filter((c) => c.base === m.base || (c.engine === 'llama' && c.repo === m.ggufs[0]?.repo));
    // Basalt was faster than llama.cpp with both models measured on the two, so it goes first, unless it has no room right now
    const pick = ours.filter(can).sort((a, b) => !!a.short - !!b.short || (b.engine === 'basalt') - (a.engine === 'basalt'))[0];
    if (pick) return { ...row, way: pick };
    if (!m.ggufs.length) return { ...row, why: ours[0] ? `Basalt can run it, but it ${ours[0].fit}.` : 'No version for a home PC yet.' };
    let least = Infinity;
    for (const { repo, arch, params, sizes } of m.ggufs) {
      const files = await quants(repo, g, sizes), q = bestQuant(files, params, m);
      if (q) return { ...row, way: { ...q, engine: 'llama', repo }, old: !knows(arch) }; // old: an update of llama.cpp may bring it
      least = Math.min(least, ...files.filter((f) => !(f.bytes * 8 / params < 1)).map((f) => f.bytes));
    }
    return { ...row, why: least < Infinity ? `Too big for this PC. The smallest version takes ${Math.round(least / GiB + 2.5)} GB of card and system memory together.` : 'No version for a home PC yet.' };
  }));
}
