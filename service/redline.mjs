// Redline service: `node service/redline.mjs`. No dependencies beyond Node 22.
//   http://127.0.0.1:47800/v1    OpenAI-compatible API for coding agents and anything else; loads models on demand
//   http://127.0.0.1:47800/api   management for the desktop app: models, downloads, settings, connections
//   0.0.0.0:47820 (+ UDP)        phone bridge, guarded by a pairing code
import { createServer, request as httpRequest } from 'node:http';
import { execFile } from 'node:child_process';
import { appendFileSync, statfsSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import { ENGINE_PORT, HOME, LOGS, PORT, gpu, modelSettings, saveModelSettings } from './config.mjs';
import * as basalt from './basalt.mjs';
import * as connect from './connect.mjs';
import { entryFor } from './catalog.mjs';
import { compact } from './compact.mjs';
import { engine, ensure, inflight, installLlama, knows, llama, load, prepare, record, shutdown, speeds, unload } from './engine.mjs';
import { cancel, catalog, download, downloads, fit, hears, library, quants, remove, search, trending } from './hub.mjs';
import { phoneInfo, startPhone } from './phone.mjs';
import * as trt from './trt.mjs';

const VERSION = '1.3.0';
let active = 0, used = 0; // /v1 requests in flight, and when the last one ended
// The desktop app's webview, and Vite while working on its UI. Other web pages get no access: a page in your
// browser could otherwise delete models or rewrite your OpenCode config.
const ORIGINS = new Set(['http://tauri.localhost', 'tauri://localhost', 'http://localhost:1420']);

// OpenCode, for people who have no coding agent yet. winget ships with Windows 11 and puts it on PATH.
const opencode = { installing: false, error: null };
function installOpencode() {
  if (opencode.installing) return;
  Object.assign(opencode, { installing: true, error: null });
  execFile('winget', ['install', '--id', 'Anomaly.OpenCode', '-e', '--silent', '--accept-source-agreements', '--accept-package-agreements', '--disable-interactivity'],
    { windowsHide: true }, (e, out) => {
      Object.assign(opencode, { installing: false, error: !e ? null : e.code === 'ENOENT' ? "This PC doesn't have winget. Get OpenCode from opencode.ai."
        : out.trim().split(/\r?\n/).filter((l) => /[a-z]{3}/i.test(l)).at(-1) ?? e.message });
      connect.rescan();
    });
}

const status = () => {
  const g = gpu(), disk = statfsSync(HOME);
  return { version: VERSION, pc: { ram: totalmem(), disk_free: disk.bavail * disk.bsize, cpu: cpus()[0].model.trim() }, gpu: g, engine, llama, trt: trt.trt, basalt: basalt.basalt, opencode, downloads: [...downloads.values()].map(({ abort, ...d }) => d) };
};

const send = (res, code, body) => {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};
const body = (req) => new Promise((ok, fail) => {
  let s = '';
  req.setEncoding('utf8'); // a character can arrive in two chunks
  req.on('data', (c) => (s += c));
  req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch { fail(new Error('Request body must be JSON.')); } });
});
const oaiError = (res, code, message) => send(res, code, { error: { message, type: code < 500 ? 'invalid_request_error' : 'server_error', code } });

// Effort words a client may send, low to high. Templates accept different subsets (Qwen4: low, high, xhigh), and
// llama-server refuses the rest, which failed OpenCode's "max" runs. The proxy learns each model's set from that refusal.
const EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const effortLevels = new Map(); // model id -> levels its template accepts
function nearestEffort(want, levels) {
  const w = EFFORTS.indexOf(want);
  const known = levels.filter((l) => EFFORTS.includes(l));
  if (w < 0 || !known.length || levels.includes(want)) return want;
  return known.reduce((best, l) => { // closest; on a tie, the higher one
    const d = Math.abs(EFFORTS.indexOf(l) - w), bd = Math.abs(EFFORTS.indexOf(best) - w);
    return d < bd || (d === bd && EFFORTS.indexOf(l) > EFFORTS.indexOf(best)) ? l : best;
  });
}

/** Claude's rule for thinking: keep it for the tool calls of the current request, drop it once the user speaks again.
 *  Clients that send reasoning back (OpenCode with `interleaved`) would otherwise fill the window with old thoughts. */
function trimReasoning(messages) {
  if (!Array.isArray(messages)) return;
  const lastUser = messages.findLastIndex((m) => m?.role === 'user');
  for (const m of messages.slice(0, lastUser)) if (m?.role === 'assistant') { delete m.reasoning_content; delete m.reasoning; }
}

/** Codex speaks the Responses API, and llama-server answers 400 to every item type it doesn't know. Tools announced
 *  mid-conversation join the others; the rest only means something to OpenAI's servers. */
function tidyResponses(b) {
  if (!Array.isArray(b.input)) return;
  const extra = b.input.flatMap((i) => (i?.type === 'additional_tools' ? i.tools ?? [] : [])).filter((t) => t?.type === 'function');
  if (extra.length) b.tools = [...(b.tools ?? []), ...extra];
  b.input = b.input.filter((i) => !i || ['message', 'function_call', 'function_call_output'].includes(i.type ?? 'message')
    || (i.type === 'reasoning' && Array.isArray(i.content)));
}

const enginePost = async (path, body) => {
  const r = await fetch(`http://127.0.0.1:${ENGINE_PORT}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
};

/** /v1: load the model the request names, then stream llama-server's answer back untouched. */
async function proxy(req, res, path, b) {
  const route = path.split('?')[0];
  if (b === undefined) try { b = req.method === 'POST' ? await body(req) : null; } catch (e) { return oaiError(res, 400, e.message); }
  try {
    const id = await ensure(b?.model ?? engine.model ?? library()[0]?.id);
    if (b) {
      b.model = id;
      trimReasoning(b.messages);
      if (route === '/v1/responses') tidyResponses(b);
      const c = entryFor(library().find((m) => m.id === id));
      if (b.reasoning_effort && effortLevels.has(id)) b.reasoning_effort = nearestEffort(b.reasoning_effort, effortLevels.get(id));
      // older llama-server builds leave reasoning_effort out of the chat template; templates that read it get it here
      if (b.reasoning_effort) b.chat_template_kwargs = { ...b.chat_template_kwargs, reasoning_effort: b.reasoning_effort };
      if (c?.trt) {
        for (const [k, v] of Object.entries(c.tune.sampling ?? {})) b[k] ??= v; // llama-server gets these as flags
        // its parser assumes the model is thinking; when the template doesn't start that, the whole answer counts as a thought
        if (c.trt.think && route === '/v1/messages') { if (b.thinking?.type !== 'enabled') b.thinking = { type: 'adaptive' }; }
        else if (c.trt.think) b.chat_template_kwargs = { ...b.chat_template_kwargs, enable_thinking: true };
      }
      if (c?.trt && route.endsWith('/completions')) trt.adapt(b); // its Responses and Messages routes take what Codex and Claude Code send
      if (route === '/v1/chat/completions') {
        const note = await compact(b, engine.context, enginePost).catch((e) => `compaction failed: ${e.message}`);
        if (note) appendFileSync(join(LOGS, 'engine.log'), `--- redline: ${note}\n`);
      }
    }
  } catch (e) {
    return oaiError(res, /No downloaded/.test(e.message) ? 404 : 503, e.message);
  }
  if (res.destroyed) return; // the client gave up while the model loaded
  const data = b && Buffer.from(JSON.stringify(b)), sent = Date.now();
  const up = httpRequest({ host: '127.0.0.1', port: ENGINE_PORT, path, method: req.method,
    headers: { 'Content-Type': 'application/json', ...(data && { 'Content-Length': data.length }) } }, async (r) => {
    // The engine's own cross-origin headers would replace ours (llama-server's is empty), and the app's chat would be refused
    for (const h of Object.keys(r.headers)) if (h.startsWith('access-control-')) delete r.headers[h];
    if (r.statusCode === 400 && b?.reasoning_effort && !effortLevels.has(b.model)) {
      let err = '';
      for await (const c of r) err += c;
      const m = err.match(/reasoning_effort \\?"[^"\\]+\\?" is not supported.*?supported levels: ([a-z, ]+)/);
      if (m) {
        effortLevels.set(b.model, m[1].split(/,\s*/).filter(Boolean));
        return proxy(req, res, path, b); // once: the levels are known now
      }
      res.writeHead(r.statusCode, r.headers);
      return res.end(err);
    }
    res.writeHead(r.statusCode, r.headers);
    let tail = '', first = 0;
    r.on('data', (c) => { first ||= Date.now(); tail = (tail + c).slice(-8192); });
    r.on('end', () => { // llama-server puts per-request timings in its last chunk
      const m = tail.match(/"timings":\s*(\{[^}]*\})/);
      if (m) try { return record(JSON.parse(m[1])); } catch { /* cut mid-object */ }
      // TensorRT-LLM only reports token counts, so the speeds come from the clock: first token, then the rest
      const n = (k) => +(tail.match(new RegExp(`"${k}":\\s*(\\d+)`))?.[1] ?? 0);
      const read = n('prompt_tokens') - n('cached_tokens'), wrote = n('completion_tokens');
      if (b?.stream && wrote > 1) record({ predicted_n: wrote, predicted_per_second: (wrote - 1) / ((Date.now() - first) / 1000 || 1),
        prompt_n: read, prompt_per_second: read / ((first - sent) / 1000 || 1) });
    });
    r.on('error', () => res.destroy()); // cut off mid-answer: the agent must see a broken stream, not a short answer
    r.pipe(res);
  });
  up.on('error', (e) => (res.headersSent ? res.destroy() : oaiError(res, 503, `The engine isn't answering: ${e.message}`)));
  inflight.add(up);
  res.on('close', () => { inflight.delete(up); if (!res.writableFinished) up.destroy(); }); // client hung up: stop generating
  up.end(data);
}

const busy = () => ['starting', 'ready'].includes(engine.state);
const routes = {
  'GET /api/status': () => status(),
  // The app installs updates only when nothing would be cut off: no answer streaming, no recent use, no download
  'GET /api/idle': () => ({ idle: active === 0 && Date.now() - used > 10 * 60_000
    && engine.state !== 'starting' && !llama.installing && !trt.trt.installing && !basalt.basalt.installing && ![...downloads.values()].some((d) => d.status === 'downloading') }),
  'GET /api/library': () => { const g = gpu(); return library().map((m) => ({ ...m, hears: hears(m), base: entryFor(m)?.base, settings: modelSettings(m.id), fit: fit(m.bytes, g), speeds: speeds[m.id] ?? {}, loaded: engine.model === m.id })); },
  'DELETE /api/library/:id': async ({ id }) => { if (engine.model === id) await unload(); remove(id); connect.resync(); },
  'POST /api/load': ({ b }) => { load(b.id).catch(() => {}); return engine; }, // progress shows in /api/status
  'POST /api/unload': () => unload(),
  'GET /api/search': ({ q }) => search(q.get('q') ?? '', q.get('for')),
  'GET /api/trending': () => trending(gpu(), knows, busy()),
  'GET /api/catalog': async () => ({ models: catalog(gpu(), busy()), trt: { ...trt.trt, blocker: trt.trt.installed ? null : await trt.blocker() },
    basalt: { ...basalt.basalt, blocker: basalt.basalt.installed ? null : basalt.blocker() } }),
  'POST /api/uninstall': async ({ b }) => { // see uninstall.mjs
    await unload();
    if (b?.all) for (const r of await Promise.allSettled([basalt.uninstall(), trt.uninstall()])) if (r.reason) console.log(r.reason.message);
    await connect.quit().catch((e) => console.log(e.message)); // last, so no sync connects them again
    setTimeout(() => process.exit(0), 300);
  },
  'POST /api/trt': () => { trt.install(); return trt.trt; },
  'DELETE /api/trt': async () => { if (library().find((m) => m.id === engine.model)?.engine === 'trt') await unload(); await trt.uninstall(); },
  'POST /api/basalt': async () => {
    if (basalt.basalt.outdated && library().find((m) => m.id === engine.model)?.engine === 'basalt') await unload(); // its files are about to go
    basalt.install();
    return basalt.basalt;
  },
  'DELETE /api/basalt': async () => { if (library().find((m) => m.id === engine.model)?.engine === 'basalt') await unload(); await basalt.uninstall(); },
  'GET /api/quants': ({ q }) => quants(q.get('repo'), gpu()),
  'POST /api/downloads': async ({ b }) => { const { abort, ...j } = await download(b.repo, b.file, connect.resync, gpu()); return j; },
  'DELETE /api/downloads/:id': ({ id }) => cancel(id),
  'PUT /api/settings/:id': ({ id, b }) => { const s = saveModelSettings(id, b); connect.resync(); return s; },
  'POST /api/llama': () => { installLlama(); return llama; },
  'POST /api/opencode': () => { installOpencode(); return opencode; },
  'GET /api/connect': () => connect.status(),
  'PUT /api/connect': ({ b }) => connect.change(b), // { auto } or { seen: true }
  'DELETE /api/connect': () => connect.disconnectAll(),
  'PUT /api/connect/opencode': ({ b }) => connect.guides(b.guides),
  'POST /api/connect/:id': ({ id }) => connect.connect(id),
  'DELETE /api/connect/:id': ({ id }) => connect.disconnect(id),
  'GET /api/phone': () => phoneInfo(),
};

const server = createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (origin && !ORIGINS.has(origin)) return send(res, 403, { error: 'Not from the Redline app.' });
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
  }
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/v1/models') {
    return send(res, 200, { object: 'list', data: library().map((m) => {
      const ctx = modelSettings(m.id).context; // Hermes reads the window from context_length
      return { id: m.id, object: 'model', owned_by: m.repo.split('/')[0], created: Math.floor(m.downloaded_at / 1000),
        context_length: ctx, max_model_len: ctx, loaded: engine.model === m.id };
    }) });
  }
  if (url.pathname.startsWith('/v1/')) {
    active++;
    res.on('close', () => { active--; used = Date.now(); });
    return proxy(req, res, url.pathname + url.search);
  }
  const parts = url.pathname.split('/');
  const key = Object.keys(routes).find((k) => {
    const [m, p] = k.split(' ');
    const ps = p.split('/');
    return m === req.method && ps.length === parts.length && ps.every((s, i) => s.startsWith(':') || s === parts[i]);
  });
  if (!key) return send(res, 404, { error: 'not found' });
  try {
    const b = ['POST', 'PUT'].includes(req.method) ? await body(req) : {};
    const id = decodeURIComponent(parts[3] ?? '');
    send(res, 200, (await routes[key]({ b, id, q: url.searchParams })) ?? { ok: true });
  } catch (e) {
    send(res, 400, { error: e.message });
  }
});

server.on('error', (e) => {
  console.log(e.code === 'EADDRINUSE' ? `Port ${PORT} is taken: Redline is probably running already.` : e.message);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n  redline ${VERSION}\n  api       http://127.0.0.1:${PORT}/v1`);
  startPhone(status);
  connect.start();
  prepare();
  // models downloaded before 1.0.1 lack the vision projector; fetching them again only downloads the missing files
  for (const m of library()) if (m.mmproj === undefined) download(m.repo, m.file, connect.resync).catch(() => {});
});
for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(sig, () => shutdown().finally(() => process.exit(0)));
