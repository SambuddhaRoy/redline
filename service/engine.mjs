// Runs one model at a time: llama-server with Redline's tuned flags (and installs its official Windows build: CUDA for
// NVIDIA, Vulkan for everything else, which also runs on the processor alone), or
// trtllm-serve in WSL (trt.mjs) or Basalt (basalt.mjs) for the models whose library entry says engine 'trt' or 'basalt'.
import { execFile, execFileSync, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { freemem } from 'node:os';
import { join } from 'node:path';
import * as basalt from './basalt.mjs';
import { entryFor, trtNeeds } from './catalog.mjs';
import { ENGINE_PORT, GiB, LLAMA, LOGS, MiB, fetchTo, gpu, modelSettings, other } from './config.mjs';
import { library } from './hub.mjs';
import * as trt from './trt.mjs';

export const engine = { state: 'stopped', model: null, context: null, error: null, since: Date.now(), last_request: null };
export const llama = { tag: null, kind: null, installing: false, progress: 0, error: null };
const log = []; // last lines of the engine's output, for errors
export const inflight = new Set(); // requests the engine is answering. WSL keeps their sockets open after the engine is gone
let proc = null, pending = null, turn = 0; // turn: goes up when the user unloads, which drops loads that haven't started
let queue = trt.trt.installed ? trt.stop() : Promise.resolve(); // an update or a crash leaves TensorRT running in Linux, on our port

const CURRENT = join(LLAMA, 'current.txt');
const VULKAN = '-vulkan'; // marks that build's folder
const use = (dir) => Object.assign(llama, { tag: dir, kind: dir.endsWith(VULKAN) ? 'vulkan' : 'cuda' });
if (existsSync(CURRENT)) use(readFileSync(CURRENT, 'utf8').trim());
const server = () => llama.tag && join(LLAMA, llama.tag, 'llama-server.exe');
/** CUDA 13 needs a GTX 16, an RTX or newer, and driver 580. Older NVIDIA cards run on Vulkan. */
const cuda = () => { const g = gpu(); return !!g && g.cc >= 7.5 && parseInt(g.driver) >= 580; };

/** Which card the Vulkan build would use, and whether its memory is really its own. */
async function findCard() {
  if (llama.kind !== 'vulkan') return;
  const run = (cmd, args) => new Promise((ok) => execFile(cmd, args, { windowsHide: true, timeout: 20_000 }, (e, out) => ok(out ?? '')));
  const cards = [...(await run(server(), ['--list-devices'])).matchAll(/^\s*Vulkan\d+: (.+) \((\d+) MiB, (\d+) MiB free\)/gm)]
    .map(([, name, total, free]) => ({ name, total_mib: +total, used_mib: null, free_mib: +free, cc: 0, driver: null, shared: false }));
  if (!cards.length) return (other.gpu = null);
  // Vulkan counts half the PC's memory as a built-in card's own. The driver's registry entry has the real amount.
  // One value at a time: reading the whole branch takes 25 s
  const read = async (value) => [...(await run('reg', ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}', '/s', '/v', value]))
    .matchAll(/^(HKEY\S.*?)\s*\r?\n\s+\S+\s+REG_\w+\s+(.+?)\s*$/gm)].map(([, key, v]) => [key, v]);
  const bytes = Object.fromEntries(await read('HardwareInformation.qwMemorySize'));
  const own = Object.fromEntries((await read('DriverDesc')).map(([key, name]) => [name, Number(bytes[key] ?? 0) / 2 ** 20]));
  for (const c of cards) c.shared = c.name in own && own[c.name] < c.total_mib / 2;
  other.gpu = cards.sort((a, b) => a.shared - b.shared || b.total_mib - a.total_mib)[0];
}

/** Whether this llama.cpp can run an architecture: the names it knows are strings in its library. */
const names = {};
export function knows(arch) {
  if (!llama.tag) return true; // the newest one is on its way
  try { names[llama.tag] ??= readFileSync(join(LLAMA, llama.tag, 'llama.dll')); } catch { return true; }
  return names[llama.tag].includes(`\0${arch}\0`);
}

const outdated = () => parseInt(llama.tag.slice(1)) < 13267; // the expert cache was measured on b13267
/** At start: the engine if it's missing, too old or the PC got an NVIDIA card since, and a look at the card. */
export const prepare = () => (!llama.tag || outdated() || (llama.kind === 'vulkan' && cuda()) ? installLlama() : findCard());

/** The newest ggml-org release that has the build this PC needs. CUDA comes with a second zip, its runtime DLLs. */
export async function installLlama() {
  if (llama.installing) return;
  Object.assign(llama, { installing: true, progress: 0, error: null });
  try {
    const rels = await (await fetch('https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=10', { headers: { 'User-Agent': 'redline' } })).json();
    if (!Array.isArray(rels)) throw new Error(`GitHub didn't list llama.cpp's releases: ${rels.message}`);
    const kind = cuda() ? 'cuda-13[\\d.]*' : 'vulkan';
    const rel = rels.find((r) => r.assets.some((a) => RegExp(`^llama-b\\d+-bin-win-${kind}-x64\\.zip$`).test(a.name)));
    if (!rel) throw new Error("llama.cpp's recent releases have no build for this PC.");
    const assets = rel.assets.filter((a) => RegExp(`^(llama-b\\d+|cudart-llama)-bin-win-${kind}-x64\\.zip$`).test(a.name));
    const name = rel.tag_name + (kind === 'vulkan' ? VULKAN : '');
    const total = assets.reduce((n, a) => n + a.size, 0);
    let got = 0;
    const dir = join(LLAMA, name);
    mkdirSync(dir, { recursive: true });
    for (const a of assets) {
      const zip = join(LLAMA, a.name);
      await fetchTo(a.browser_download_url, zip, { onBytes: (n) => (llama.progress = (got += n) / total) });
      // Windows' own bsdtar reads zip; a Git for Windows tar earlier on PATH would take C: for a remote host
      execFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', dir], { windowsHide: true });
      rmSync(zip);
    }
    if (!existsSync(join(dir, 'llama-server.exe'))) throw new Error(`llama-server.exe isn't in ${rel.tag_name}'s zip.`);
    writeFileSync(CURRENT, name);
    const old = llama.tag;
    use(name);
    if (old && old !== name && !proc) rmSync(join(LLAMA, old), { recursive: true, force: true });
    await findCard();
  } catch (e) {
    llama.error = e.message;
  } finally {
    llama.installing = false;
  }
}

/** Where the weights go, from what's free right now (MiB). Measured in docs/speed.md, "Models bigger than the card". */
export function placement(m, t, s, g, free = freemem() / MiB) {
  const vram = g && !g.shared ? g.free_mib : 0;
  // --cache-ram: earlier conversations are kept in system memory, 8 GB by default, which is too much next to a big model
  const keep = (used) => ['--cache-ram', String(Math.round(Math.min(8192, Math.max(1024, free - used - 5632))))];
  // Experts that don't fit wait in system memory, and the card keeps the busiest ones in a cache and does all the maths.
  // As few layers wait as leave a cache of 40% of them: 30-50% was fastest, 20% still beat --fit by half. 1.5 GiB of the
  // card stays free for the desktop. Beyond the layers, 4 GiB of system memory goes to buffers, earlier prompts and
  // snapshots to go back to (68 MiB each; llama.cpp keeps 32, which took 2.2 GiB), and 3 GiB stays free.
  // Batches of 2048 read prompts a third faster, but take 0.6 GB more of the card and weren't in the 144-task coding check.
  if (t.moe && g?.cc && !/(^|\s)(-ngl|-ot|-cmoe|-ncmoe|--fit|--(n-)?cpu-moe|--n-gpu-layers|--override-tensor)\b/.test(s.extra)) {
    const { layers, base, per_64k } = t.moe;
    let cache = vram - 1536 - base - per_64k * s.context / 65536 - layers.reduce((a, b) => a + b), waiting = 0, best = null;
    const fits = cache >= 0;
    for (const [i, mib] of layers.entries()) {
      waiting += mib;
      cache += mib;
      if (fits || waiting + 7168 > free) break;
      if (cache >= waiting * 0.2) best = ['-ub', '1024', '-b', '2048', '--fit', 'off', '-ngl', '99', '--n-cpu-moe', String(i + 1),
        '--moe-cache-mib', String(Math.floor(cache)), '--load-mode', 'none', '--ctx-checkpoints', '8', ...keep(waiting)];
      if (cache >= waiting * 0.4) break;
    }
    if (best) return best;
  }
  // No -ngl/-ot: --fit measures the real buffers and offloads from the back, which beat a static plan.
  // Without mmap, CPU-side weights are repacked for the CPU kernels: Inkling prefill 308 -> 2,163 tok/s. That part has to
  // stay in memory, and when RAM runs short it gets paged to disk (decode 45 -> 17 tok/s), while mmap'd weights are just
  // re-read (49 tok/s). So: no mmap only with room for what the card can't take.
  const waiting = Math.max(0, m.bytes / MiB - (t.on_disk ?? 0) - Math.max(0, vram - 3072));
  return ['-ub', String(t.ub ?? 1024), '-b', String(Math.max(2048, t.ub ?? 0)), ...(waiting + 4096 < free ? ['--load-mode', 'none'] : []), ...keep(waiting)];
}

function flags(m, s, g) {
  const t = entryFor(m)?.tune ?? {}; // what was measured for this model, where it differs from the general settings
  const [ctk, ctv] = t.kv ?? ['q8_0', 'q8_0'];
  const a = ['-m', join(m.dir, m.file), '--host', '127.0.0.1', '--port', String(ENGINE_PORT), '--alias', m.id,
    '-c', String(s.context), '-fa', 'auto', '--jinja', '--no-webui',
    // Measured natively against bare llama-server (docs/speed.md), one change at a time. q8 KV: Inkling 757 -> 945 prefill,
    // 43 -> 52 decode. ub 1024: +25-50% prefill; 2048 costs Inkling a fifth of its decode. Default fit target (1 GiB):
    // at 256 MiB the Windows driver spills VRAM into shared memory and Qwen4 falls to 135/24 tok/s.
    '-ctk', ctk, '-ctv', ctv, ...placement(m, outdated() ? { ...t, moe: null } : t, s, g),
    '-np', '1']; // one slot gets the whole window; OpenCode's parallel calls overflowed 4 slots sharing it
  // A model's own MTP head pays even with experts in RAM: Qwen4 decode 85 -> 92.5 tok/s at 2 drafts (3: 90), for a
  // quarter of its prefill, which agent turns mostly skip thanks to the prompt cache. A separate drafter only when the
  // whole model is on the GPU: with experts in RAM, verifying drafts drags more of them across (Inkling: 24 vs 31).
  const onGpu = g && !g.shared && m.bytes + 3 * GiB < g.free_mib * 2 ** 20;
  if (s.spec && (m.spec === 'draft-mtp' || (m.draft && onGpu))) {
    a.push('--spec-type', m.spec, '--spec-draft-n-max', String(t.draft_n ?? 2), '--spec-draft-sampling', 'probabilistic'); // agents sample at T > 0
    if (m.spec !== 'draft-mtp') a.push('-md', join(m.dir, m.draft), '-ngld', 'all', '-ctkd', 'q8_0', '-ctvd', 'q8_0');
  }
  // Vision projector on the GPU only when the whole model fits there; otherwise its VRAM pushes experts to RAM and slows
  // every token. Qwen4 at 128K: text 1,459/77 tok/s with it on the CPU vs 1,283/73 on the GPU; a screenshot took 15 s both ways.
  if (m.mmproj) a.push('--mmproj', join(m.dir, m.mmproj), ...(onGpu ? [] : ['--no-mmproj-offload']));
  // defaults for requests that don't set them; the user's own flags come later and win
  for (const [k, f] of [['temperature', '--temp'], ['top_p', '--top-p'], ['top_k', '--top-k'], ['min_p', '--min-p']]) if (t.sampling?.[k] !== undefined) a.push(f, String(t.sampling[k]));
  return [...a, ...(t.flags ?? []), ...s.extra.split(/\s+/).filter(Boolean)];
}

async function stop() {
  const p = proc;
  proc = null;
  if (p && p.exitCode === null) {
    const gone = new Promise((r) => p.once('exit', r));
    if (p.trt) await trt.stop();
    try { execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { /* already gone */ }
    await gone;
  }
  Object.assign(engine, { state: 'stopped', model: null, context: null, error: null, since: Date.now() });
}

async function start(id, mine) {
  if (mine !== turn) return;
  const m = library().find((x) => x.id === id);
  if (!m) throw new Error(`No downloaded model '${id}'.`);
  const isTrt = m.engine === 'trt', isBasalt = m.engine === 'basalt';
  if (isTrt && !trt.trt.installed) throw new Error("TensorRT isn't installed. Install it on the models screen.");
  if (isBasalt && !basalt.basalt.installed) throw new Error("Basalt isn't installed. Install it on the models screen.");
  if (isBasalt && basalt.blocker()) throw new Error(`Basalt can't run. ${basalt.blocker()}`);
  if (!isTrt && !isBasalt && !server()) throw new Error('llama.cpp is still installing.');
  const hadOne = !!proc;
  await stop();
  if (hadOne) await new Promise((r) => setTimeout(r, 1500)); // let the driver hand the old model's VRAM back
  const s = modelSettings(id), file = isBasalt && entryFor(m)?.files.find((f) => f.file === m.file);
  // Windows takes a few seconds to hand back the 10 GB a stopped model had locked, so don't call it short too early
  for (let i = 0; isBasalt && i < 16 && mine === turn && basalt.memoryPlan(file, s.context).short; i++) await new Promise((r) => setTimeout(r, 500));
  if (mine !== turn) return;
  const g = gpu();
  if (isTrt) { // it can't spill into system memory, and dies minutes into loading when short, so say it now
    const need = trtNeeds(entryFor(m), s.context) / 2 ** 20;
    if (g && need > g.free_mib) throw new Error(`${m.id} needs ${(need / 1024).toFixed(1)} GB of free GPU memory at ${s.context / 1024}K context, and ${(g.free_mib / 1024).toFixed(1)} GB is free. Close other apps that use the GPU, or lower its context in settings.`);
  }
  const p = isTrt ? trt.serve(m, entryFor(m).trt, s.context) : isBasalt ? basalt.serve(m, file, s.context) : spawn(server(), flags(m, s, g), { windowsHide: true });
  p.trt = isTrt;
  log.length = 0;
  appendFileSync(join(LOGS, 'engine.log'), `\n=== ${new Date().toISOString()} ${p.spawnargs.join(' ')}\n`);
  proc = p;
  Object.assign(engine, { state: 'starting', model: m.id, context: s.context, error: null, since: Date.now() });
  const keep = (chunk) => {
    const text = chunk.toString();
    appendFileSync(join(LOGS, 'engine.log'), text);
    log.push(...text.split(/\r?\n/).filter(Boolean));
    log.splice(0, log.length - 60);
    if (isTrt && text.includes(trt.FATAL) && proc === p) trt.stop(); // the exit handler below reports why
    // Basalt's server stays up without its model and refuses every request
    if (isBasalt && proc === p && (p.why ??= text.match(/did not load: (.+)/)?.[1])) try { execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { /* already gone */ }
  };
  p.stdout.on('data', keep);
  p.stderr.on('data', keep);
  const exited = new Promise((r) => p.once('exit', r));
  p.once('exit', (code) => {
    for (const up of inflight) up.destroy(new Error('it stopped'));
    if (proc !== p) return; // stopped on purpose
    proc = null;
    const why = log.filter((l) => /error|fail|out of memory/i.test(l)).slice(-6).join('\n') || log.slice(-6).join('\n');
    Object.assign(engine, { state: 'error', error: p.why ? `${m.id} didn't fit or didn't start. Close apps that use the graphics card, or lower its context in settings.\nBasalt says: ${p.why}` : `${isTrt ? 'TensorRT-LLM' : isBasalt ? 'Basalt' : 'llama-server'} exited (${code}).\n${why}`, since: Date.now() });
  });
  for (;;) { // ready when /health answers 200; loading a 28 GB model from disk takes a while
    const done = await Promise.race([exited.then(() => 'exit'), new Promise((r) => setTimeout(r, 1000))]);
    if (done === 'exit' || proc !== p) break;
    try {
      if ((await fetch(`http://127.0.0.1:${ENGINE_PORT}/health`)).ok) {
        Object.assign(engine, { state: 'ready', since: Date.now() });
        break;
      }
    } catch { /* not listening yet */ }
  }
}

/** Loads run one after another; a load asked for while the same model is loading waits for that one. */
export function load(id) {
  pending = id;
  const mine = turn;
  queue = queue.catch(() => {}).then(() => start(id, mine))
    .catch((e) => { if (!proc) Object.assign(engine, { state: 'error', model: id, context: null, error: e.message, since: Date.now() }); throw e; })
    .finally(() => { if (pending === id) pending = null; });
  return queue;
}
export function unload() {
  turn++;
  const now = proc && stop(); // a load in progress ends with its process
  queue = queue.catch(() => {}).then(() => now).then(stop);
  return queue;
}

/** Makes the requested model ready, loading it on demand (like LM Studio's JIT loading). */
export async function ensure(id) {
  // a crashed or refused load is tried again: the reason (VRAM in use, a driver hiccup) is often gone by the next request
  if (id && id !== pending && (id !== engine.model || engine.state === 'error')) await load(id);
  else await queue.catch(() => {});
  if (engine.state !== 'ready' || (id && engine.model !== id)) throw new Error(engine.error ?? (id ? `${id} isn't loaded.` : 'No model is loaded.'));
  return engine.model;
}

// Speed per model and context size, from real requests: the settings screen shows what a bigger window costs
// (Inkling: 50 tok/s at 64K, 20 at 256K, because the bigger KV cache pushes more of the model into system RAM).
const SPEEDS = join(LOGS, 'speeds.json');
export const speeds = existsSync(SPEEDS) ? JSON.parse(readFileSync(SPEEDS, 'utf8')) : {};

export function record(t) {
  engine.last_request = { at: Date.now(), tokens_per_s: t.predicted_per_second ? +t.predicted_per_second.toFixed(1) : null,
    prefill_per_s: t.prompt_per_second ? Math.round(t.prompt_per_second) : null, prompt_tokens: t.prompt_n, completion_tokens: t.predicted_n };
  if (!engine.model || !engine.context) return;
  const s = ((speeds[engine.model] ??= {})[engine.context] ??= {});
  if (t.predicted_n >= 200) s.generation = +t.predicted_per_second.toFixed(1); // short answers are mostly overhead
  if (t.prompt_n >= 2000) s.prefill = Math.round(t.prompt_per_second);
  writeFileSync(SPEEDS, JSON.stringify(speeds));
}

export const shutdown = () => stop();
