// TensorRT-LLM: NVIDIA's own engine, for the few models in catalog.mjs that fit on the card whole. It has no Windows
// build (0.17 was the last), so it runs in a WSL distro of its own, "Redline", that uninstall() deletes again.
import { createHash } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statfsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { ENGINE_PORT, GiB, HOME, fetchTo } from './config.mjs';

const DISTRO = 'Redline';
const DIR = join(HOME, 'trt');
const IMAGE = { url: 'https://releases.ubuntu.com/24.04.5/ubuntu-24.04.5-wsl-amd64.wsl', bytes: 388975696,
  sha256: 'bb415d824822c4b878125729af451a5d18fb13d1cf5cbed9a7393ad64ac6039e' };
const NEEDS = 30 * GiB; // Ubuntu, CUDA parts, PyTorch and the engine, with room for pip to unpack
const DONE = join(DIR, 'installed.json');

export const trt = { installed: existsSync(DONE), installing: false, step: null, progress: 0, error: null };

const env = { ...process.env, WSL_UTF8: '1' }; // otherwise wsl.exe prints UTF-16
const run = promisify(execFile);
const wsl = (args, opts) => run('wsl.exe', args, { env, windowsHide: true, encoding: 'utf8', ...opts });
/** C:\x\y -> /mnt/c/x/y */
export const toWsl = (p) => p.replace(/^([A-Za-z]):/, (_, d) => `/mnt/${d.toLowerCase()}`).replaceAll('\\', '/');

/** null when this PC can run it, else one sentence saying what's missing. */
export async function blocker() {
  let driver, cc;
  try {
    [driver, cc] = (await run('nvidia-smi', ['--query-gpu=driver_version,compute_cap', '--format=csv,noheader'], { windowsHide: true, timeout: 5000 })).stdout.split('\n')[0].split(',').map((s) => s.trim());
  } catch { return 'It needs an NVIDIA graphics card.'; }
  if (+cc < 8.6) return 'It needs an RTX 30-series card or newer.';
  if (parseInt(driver) < 615) return `It needs NVIDIA driver 615 or newer. This PC has ${driver}.`;
  try { await wsl(['--version'], { timeout: 15_000 }); } catch {
    return 'It needs WSL. Run "wsl --install --no-distribution" in a terminal as administrator, then restart Windows.';
  }
  if (!trt.installed && statfsSync(HOME).bavail * statfsSync(HOME).bsize < NEEDS) return `It needs ${NEEDS / GiB} GB free on the drive that holds ${HOME}.`;
  return null;
}
/** 12.0 for RTX 50, 8.9 for RTX 40, 8.6 for RTX 30. */
export async function computeCap() {
  try { return +(await run('nvidia-smi', ['--query-gpu=compute_cap', '--format=csv,noheader'], { windowsHide: true, timeout: 5000 })).stdout.split('\n')[0]; } catch { return 0; }
}

const distros = async () => (await wsl(['-l', '-q']).catch(() => ({ stdout: '' }))).stdout.split(/\r?\n/).map((s) => s.trim());

export async function install() {
  if (trt.installing) return;
  Object.assign(trt, { installing: true, step: 'checking this PC', progress: 0, error: null });
  try {
    const why = await blocker();
    if (why) throw new Error(why);
    if (!(await distros()).includes(DISTRO)) {
      trt.step = 'downloading Ubuntu';
      mkdirSync(DIR, { recursive: true });
      const img = join(DIR, 'ubuntu.wsl');
      let got = 0;
      if (!existsSync(img)) await fetchTo(IMAGE.url, img, { onBytes: (n) => (trt.progress = (got += n) / IMAGE.bytes) });
      const h = createHash('sha256');
      await pipeline(createReadStream(img), h);
      if (h.digest('hex') !== IMAGE.sha256) { rmSync(img); throw new Error("The Ubuntu download doesn't match its checksum. Try again."); }
      trt.step = 'creating the Linux environment';
      await wsl(['--install', '--from-file', img, '--name', DISTRO, '--location', join(DIR, 'distro'), '--no-launch']);
      rmSync(img);
    }
    // progress here is which step it's on: apt and pip don't report bytes in a form worth parsing
    const steps = { packages: 'installing Linux packages', cuda: 'installing CUDA tools', pytorch: 'installing PyTorch', tensorrt: 'installing TensorRT-LLM', check: 'checking the GPU' };
    const names = Object.keys(steps);
    let failed = null, buf = '';
    const script = toWsl(join(dirname(fileURLToPath(import.meta.url)), 'trt', 'setup.sh'));
    const p = spawn('wsl.exe', ['-d', DISTRO, '-u', 'root', '--cd', '/', '--exec', 'bash', script], { env, windowsHide: true });
    p.stdout.on('data', (c) => {
      buf += c;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const l of lines) try {
        const j = JSON.parse(l);
        if (j.error) failed = `Setup stopped while ${steps[j.error] ?? j.error}. ${j.log}`;
        else if (steps[j.step]) Object.assign(trt, { step: steps[j.step], progress: names.indexOf(j.step) / names.length });
      } catch { /* not ours */ }
    });
    const code = await new Promise((ok, no) => { p.once('error', no); p.once('exit', ok); });
    if (code !== 0 || failed) throw new Error(failed ?? `Setup stopped (${code}). Try again: it picks up where it left off.`);
    writeFileSync(DONE, JSON.stringify({ at: Date.now() }));
    trt.installed = true;
  } catch (e) {
    trt.error = e.stderr?.trim() || e.message;
  } finally {
    Object.assign(trt, { installing: false, step: null, progress: 0 });
  }
}

/** Deletes the distro and everything in it. Downloaded models live outside it and stay. */
export async function uninstall() {
  if ((await distros()).includes(DISTRO)) await wsl(['--unregister', DISTRO]);
  rmSync(DIR, { recursive: true, force: true });
  trt.installed = false;
}

/** The process that serves model `m` (a library entry) on ENGINE_PORT. t: its `trt` block from the catalog. */
export function serve(m, t, context) {
  const kv = { max_tokens: context, free_gpu_memory_fraction: 0.9, enable_block_reuse: true, ...(t.kv_dtype && { dtype: t.kv_dtype }) };
  // Models with recurrent layers can only resume a prompt where a snapshot of that state was kept; without one every
  // agent turn reads the whole conversation again. Snapshots at the end of each prompt are the ones the next turn needs.
  if (t.recurrent) Object.assign(kv, { avg_seq_len: Math.min(32768, context), mamba_state_config: { additional_snapshot_offsets_from_end: [0, 32] } });
  const cfg = join(DIR, 'serve.yaml'); // JSON is YAML
  writeFileSync(cfg, JSON.stringify({
    max_batch_size: 4, // an agent plus a few parallel sub-tasks
    max_num_tokens: 4096, enable_chunked_prefill: true, // without chunking, longer prompts are refused; 8192 runs Ornith 9B out of memory on 16 GB
    cuda_graph_config: { batch_sizes: [1, 2, 4], enable_padding: true }, // the default captures 34 graphs
    guided_decoding_backend: 'xgrammar', // otherwise response_format is ignored without an error
    kv_cache_config: kv, ...t.config,
  }, null, 1));
  const p = spawn('wsl.exe', ['-d', DISTRO, '-u', 'root', '--cd', '/', '--exec', 'env',
    'CUDA_HOME=/usr/local/cuda', 'PATH=/usr/local/cuda/bin:/opt/redline/venv/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/usr/lib/wsl/lib',
    'TRTLLM_NO_USAGE_STATS=1', 'DO_NOT_TRACK=1', 'HF_HUB_OFFLINE=1', 'PYTORCH_ALLOC_CONF=expandable_segments:True', 'OMPI_ALLOW_RUN_AS_ROOT=1', 'OMPI_ALLOW_RUN_AS_ROOT_CONFIRM=1',
    'TORCHINDUCTOR_CACHE_DIR=/opt/redline/cache',
    'sh', '-ec', UNPACK, 'sh', `${m.id} ${m.sha}`,
    'trtllm-serve', MODEL, '--host', '127.0.0.1', '--port', String(ENGINE_PORT), '--served_model_name', m.id,
    '--max_seq_len', String(context), '--config', toWsl(cfg), '--generation-config', 'auto', '--no-telemetry', ...t.args], { env, windowsHide: true });
  const tar = spawn(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-cf', '-', '-C', m.dir, '.'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  pipeline(tar.stdout, p.stdin).catch(() => tar.kill()); // Linux closes its end right away when it has the model already
  return p;
}
// WSL reads Windows files at 130 MB/s, and 520 MB/s through a pipe. So the model comes in as a tar stream and the last
// one stays on the Linux disk: one model's worth of space, and the next start skips the copy.
const MODEL = '/opt/redline/model';
const UNPACK = `if [ "$(cat ${MODEL}.id 2>/dev/null)" != "$1" ]; then rm -rf ${MODEL} ${MODEL}.id; mkdir ${MODEL}; tar -xf - -C ${MODEL}; echo "$1" > ${MODEL}.id; fi; shift; exec "$@" </dev/null`;
/** Stopping the distro ends the engine and its MPI workers and gives the GPU and the RAM back in one go. */
export const stop = () => wsl(['--terminate', DISTRO]).catch(() => {});
export const FATAL = 'Error in event loop'; // its executor thread died; /health still answers, but every request hangs

// trtllm-serve refuses a request that has any field it doesn't know, and agents send plenty.
const FIELDS = new Set(['model', 'messages', 'prompt', 'tools', 'tool_choice', 'parallel_tool_calls', 'stream', 'stream_options', 'max_tokens',
  'max_completion_tokens', 'temperature', 'top_p', 'top_k', 'min_p', 'stop', 'seed', 'n', 'presence_penalty', 'frequency_penalty',
  'repetition_penalty', 'logit_bias', 'logprobs', 'top_logprobs', 'echo', 'suffix', 'best_of', 'response_format', 'user', 'reasoning_effort', 'chat_template_kwargs']);
const EFFORT = { minimal: 'low', xhigh: 'high' }; // it takes none, low, medium, high, max

/** Rewrites a chat request, in place, into one trtllm-serve accepts. */
export function adapt(b, t) {
  for (const k of Object.keys(b)) if (!FIELDS.has(k)) delete b[k];
  if (EFFORT[b.reasoning_effort]) b.reasoning_effort = EFFORT[b.reasoning_effort];
  // its reasoning parser assumes the model is thinking; if the template doesn't start that, the whole answer is taken for a thought
  if (t.think) b.chat_template_kwargs = { ...b.chat_template_kwargs, enable_thinking: true };
  // it answers a call to a tool without parameters with empty arguments, then refuses to read them back (#20503)
  for (const m of b.messages ?? []) for (const c of m.tool_calls ?? []) if (c.function?.arguments === '') c.function.arguments = '{}';
}
