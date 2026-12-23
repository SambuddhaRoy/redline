// Basalt (github.com/jesdga95/basalt, MIT): an engine for RTX 50 cards that runs its own .basalt files natively on Windows.
// Everything it needs sits in ~/.redline/basalt, with a Python of its own, except cuBLAS: that comes from llama.cpp's folder.
import { execFile, execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { freemem, totalmem } from 'node:os';
import { delimiter, join } from 'node:path';
import { rm } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { ENGINE_PORT, GiB, MiB, HOME, LLAMA, fetchTo, gpu } from './config.mjs';

const VERSION = '0.11.0';
const DIR = join(HOME, 'basalt'), DONE = join(DIR, 'installed.json'), app = (v) => join(DIR, `basalt-v${v}-windows-x64`);
const ZIPS = [
  { name: 'basalt.zip', bytes: 106434979, sha256: '9858b53058cb57808cb44b49049cc90360767dee3efe430eceeefa06fdb1db65',
    url: `https://github.com/jesdga95/basalt/releases/download/v${VERSION}/basalt-v${VERSION}-windows-x64.zip` },
  { name: 'uv.zip', bytes: 16144625, sha256: '36f0b1614657755db8782842a627bc56f293a6275cfc5d14fa2d62b215646a55', // sets up the Python part
    url: 'https://github.com/astral-sh/uv/releases/download/0.13.17/uv-x86_64-pc-windows-msvc.zip' },
];
const version = existsSync(DONE) ? JSON.parse(readFileSync(DONE, 'utf8')).version : null;
/** version: the one that's installed. outdated: this Redline comes with a newer one, and some models need it. */
export const basalt = { installed: !!version, version, outdated: !!version && version !== VERSION, installing: false, step: null, progress: 0, error: null };
const run = promisify(execFile);

/** The folder with CUDA 13's cuBLAS, from the llama.cpp build Redline installed. Its name changes with every update. */
const cublas = () => readdirSync(LLAMA).map((d) => join(LLAMA, d)).find((d) => existsSync(join(d, 'cublas64_13.dll')));
const env = () => ({ ...process.env, PATH: cublas() + delimiter + process.env.PATH });

/** null when the card and the memory are up to file `f` of a pick (or to the engine itself, without one), else what's missing. */
export function lacks(f, g = gpu(), ram = totalmem()) {
  if (g?.cc !== 12) return 'needs an RTX 50-series card'; // 12.1 is the Arm laptops' chip, which has another build
  if (f && g.total_mib < (f.vram - 0.5) * 1024) return `needs a card with ${f.vram} GB`;
  if (f && ram < (f.ram - 2) * GiB) return `needs ${f.ram} GB of system memory`; // Windows reports a little less
  return null;
}
export function blocker() {
  const g = gpu(), why = lacks(null, g);
  if (why) return `It ${why}.`;
  if (parseInt(g.driver) < 580) return `It needs NVIDIA driver 580 or newer. This PC has ${g.driver}.`;
  if (!cublas()) return 'It uses files that come with llama.cpp, which is still installing.';
  return null;
}

/** Also the update: the old version keeps working until the new one has started once. */
export async function install() {
  if (basalt.installing) return;
  const APP = app(VERSION);
  Object.assign(basalt, { installing: true, step: 'downloading Basalt', progress: 0, error: null });
  try {
    const why = blocker();
    if (why) throw new Error(why);
    if (!basalt.outdated) await uninstall();
    mkdirSync(DIR, { recursive: true });
    const total = ZIPS.reduce((n, z) => n + z.bytes, 0);
    let got = 0;
    for (const z of ZIPS) {
      const zip = join(DIR, z.name), h = createHash('sha256');
      await fetchTo(z.url, zip, { bytes: z.bytes, onBytes: (n) => (basalt.progress = (got += n) / total * 0.8) });
      await pipeline(createReadStream(zip), h);
      if (h.digest('hex') !== z.sha256) throw new Error(`The download of ${z.name} doesn't match its checksum. Try again.`);
      execFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', DIR], { windowsHide: true });
      rmSync(zip);
    }
    Object.assign(basalt, { step: 'setting up Python', progress: 0.85 });
    // UV_*: nothing outside this folder, whatever the user has set for a uv of their own
    const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(UV_|PYTHON|VIRTUAL_ENV)/i.test(k)));
    await run(join(DIR, 'uv.exe'), ['sync', '--frozen', '--no-config', '--managed-python', '--python', '3.12', '--project', APP],
      { windowsHide: true, timeout: 15 * 60_000, env: { ...own, UV_CACHE_DIR: join(DIR, 'cache'), UV_PYTHON_INSTALL_DIR: join(DIR, 'python'), UV_PYTHON_INSTALL_REGISTRY: '0', UV_PYTHON_INSTALL_BIN: '0' } });
    for (const d of ['cache', 'uv.exe', 'uvx.exe', 'uvw.exe']) rmSync(join(DIR, d), { recursive: true, force: true });
    Object.assign(basalt, { step: 'checking that it starts', progress: 0.95 });
    await run(join(APP, 'bin', 'basalt.exe'), ['--version'], { windowsHide: true, timeout: 60_000, env: env() })
      .catch((e) => { throw new Error(`Windows didn't let Basalt start. Smart App Control blocks programs without a paid certificate, and Basalt is one. (${e.message.split('\n')[0]})`); });
    writeFileSync(DONE, JSON.stringify({ version: VERSION, at: Date.now() }));
    const old = basalt.outdated && app(basalt.version);
    Object.assign(basalt, { installed: true, version: VERSION, outdated: false });
    if (old) await rm(old, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 });
  } catch (e) {
    basalt.error = e.stderr?.trim().split('\n').at(-1) || e.message;
  } finally {
    Object.assign(basalt, { installing: false, step: null, progress: 0 });
  }
}

/** Downloaded models live outside this folder and stay. */
export async function uninstall() {
  rmSync(DONE, { force: true }); // first, so a half-removed copy never counts as installed
  Object.assign(basalt, { installed: false, version: null, outdated: false });
  await rm(DIR, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 }); // Windows holds a stopped engine's files for a moment
}

/**
 * How a model fits right now: the settings to use, or { short, of }: the GB to free first, of the 'card' or of 'memory'.
 * `f` is its entry in the catalog. Without one, or without numbers in it, Basalt decides and says what's missing.
 */
export function memoryPlan(f, context, g = gpu(), free = freemem()) {
  const vram = g.free_mib / 1024;
  if (f?.locked) {
    // What the card can't hold is locked in system memory, whatever ram-reserve-mib says, and below that reserve Basalt
    // stops every answer. So this predicts the memory left after loading, from 12 measured loads of Inkling (12 and 15 GB
    // of the card free, 16K to 128K). 17: its weights. 20 KB of cache a token.
    const onCard = Math.max(0, Math.min(17, vram - 4.85 - context * 20 / MiB));
    const left = free / GiB - (17 - onCard) - 2.1; // its own buffers: 1.4 when loaded, 0.7 more in a long conversation
    if (left >= 3.2) return { 'ram-reserve-mib': 3072 }; // finished every test with the desktop open
    if (left >= 2) return { 'ram-reserve-mib': 2048, 'vram-reserve-mib': 512 }; // moves another 0.4 GB to the card
    return { short: 2 - left, of: 'memory' };
  }
  const need = (way) => way.card + way.per_64k * context / 65536, way = f?.ways?.find((w) => need(w) <= vram);
  if (f?.ways && !way) return { short: need(f.ways.at(-1)) - vram, of: 'card' };
  if (free < 5 * GiB) return { short: 5 - free / GiB, of: 'memory' };
  return { 'ram-reserve-mib': 3072, ...way?.args };
}

/** Which cache format a family takes. Others run with the engine's own default. */
const cache = (file) => (/inkling|qwen|muse/i.test(file) ? 'int8' : /gemma|deepseek|ernie|hy4/i.test(file) ? 'fp8' : undefined);
export const sees = (file) => !/gemma-4-12b|ernie|glm/i.test(file); // these read text only

/** The process that serves model `m` (a library entry, `f` its file in the catalog if it has one) on ENGINE_PORT. */
export function serve(m, f, context) {
  if (basalt.outdated && !/inkling/i.test(m.file)) throw new Error('This model needs the newer Basalt. Update it on the models screen, under Basalt.');
  const { short, of, ...memory } = memoryPlan(f, context);
  if (short) throw new Error(`${m.id} needs ${(Math.ceil(short * 10) / 10).toFixed(1)} GB more free ${of === 'card' ? 'memory on the graphics card' : 'system memory'} at ${context / 1024}K context. Close some apps, browsers first, or lower its context in settings.`);
  const APP = app(basalt.version), cfg = join(DIR, 'serve.json');
  writeFileSync(cfg, JSON.stringify({ version: 2,
    // fit-max-tokens: an answer allowance past the end of the window is shortened, as llama.cpp does, not refused
    models: [{ model: join(m.dir, m.file), alias: m.id, gpu: 0, kv: cache(m.file), 'max-context': context, 'fit-max-tokens': true, ...memory, ...(m.mmproj && { vision: 'dynamic' }) }],
    server: { host: '127.0.0.1', port: ENGINE_PORT, 'health-loading': 503 } }, null, 1));
  return spawn(join(APP, '.venv', 'Scripts', 'python.exe'), ['-u', '-m', 'serve.server', '--engine-bin', join(APP, 'bin', 'basalt.exe'), '--config', cfg],
    { cwd: APP, env: env(), windowsHide: true });
}
