// Points OpenCode, Cline and Hermes Agent at Redline. Each gets one provider entry, `peregrine` (the name both configs
// already use), listing the downloaded models. OpenCode also gets Redline's guides: coding rules and a design skill.
// Nothing else in their configs is touched.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PORT, modelSettings } from './config.mjs';
import { library } from './hub.mjs';

const BASE_URL = `http://127.0.0.1:${PORT}/v1`;
const OPENCODE = join(homedir(), '.config', 'opencode', 'opencode.json');
const HERMES = join(process.env.LOCALAPPDATA ?? '', 'hermes', 'bin', 'hermes.exe');
// Open models default to template-looking UI and unchecked code; these steer them the way Claude Code's prompts do
const GUIDES = join(dirname(fileURLToPath(import.meta.url)), 'guides').replaceAll('\\', '/');
const CODING = `${GUIDES}/coding.md`;
const MARKER = 'Redline (managed)'; // our Hermes entry's name; disconnect only removes an entry carrying it

const run = (exe, args) => execFileSync(exe, args, { encoding: 'utf8', windowsHide: true, timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] });
const onPath = (cmd) => { try { run('where', [cmd]); return true; } catch { return false; } };

function readOpencode() {
  if (!existsSync(OPENCODE)) return {};
  try { return JSON.parse(readFileSync(OPENCODE, 'utf8')); } catch { throw new Error(`${OPENCODE} isn't plain JSON (comments?); add the provider by hand.`); }
}

const hermesConfig = () => run(HERMES, ['config', 'path']).trim().split(/\r?\n/).pop().trim();

export function status() {
  const oc = existsSync(OPENCODE) ? readOpencode().provider?.peregrine : null;
  let hermes = { installed: existsSync(HERMES), connected: false };
  if (hermes.installed) {
    try { hermes.connected = readFileSync(hermesConfig(), 'utf8').includes(MARKER); } catch { /* no config yet */ }
  }
  return {
    url: BASE_URL,
    opencode: { installed: onPath('opencode') || existsSync(OPENCODE), connected: oc?.options?.baseURL === BASE_URL, config: OPENCODE },
    cline: { installed: existsSync(join(homedir(), '.cline')), connected: clineConnected() },
    hermes: { ...hermes, use: 'hermes chat --provider peregrine' },
  };
}

export function connectOpencode() {
  const cfg = readOpencode();
  if (existsSync(OPENCODE) && !existsSync(OPENCODE + '.bak-redline')) copyFileSync(OPENCODE, OPENCODE + '.bak-redline');
  const old = cfg.provider?.peregrine?.models ?? {};
  const models = Object.fromEntries(library().map((m) => [m.id, {
    name: `${m.repo.split('/').pop().replace(/-GGUF$/i, '')} ${m.quant}`, tool_call: true, reasoning: true, temperature: true,
    ...old[m.id], // keep options set by hand, like temperature or reasoningEffort
    // 16K cut long high-effort answers short (13K seen); a quarter of the window keeps room for the conversation,
    // since OpenCode compacts at context minus output
    limit: { context: modelSettings(m.id).context, output: Math.min(32768, modelSettings(m.id).context / 4) },
    // send each answer's reasoning back, so the model keeps its plan across the tool calls of one request
    interleaved: { field: 'reasoning_content' },
    // without a vision projector llama-server rejects images, so OpenCode mustn't send any
    attachment: !!m.mmproj, modalities: { input: m.mmproj ? ['text', 'image'] : ['text'], output: ['text'] },
  }]));
  cfg.provider = { ...cfg.provider, peregrine: { name: 'Redline', npm: '@ai-sdk/openai-compatible',
    options: { baseURL: BASE_URL, timeout: 1_200_000 }, models } }; // a long agent turn on a big prompt takes minutes
  cfg.$schema ??= 'https://opencode.ai/config.json';
  // ponytail: assumes the list form of both keys, which is what OpenCode writes; a `skills: {paths}` object is left alone
  const withoutOld = (list) => (Array.isArray(list) ? list.filter((p) => !/\/service\/guides(\/|$)/.test(p)) : list); // an older install's path
  if (!cfg.skills || Array.isArray(cfg.skills)) cfg.skills = [...(withoutOld(cfg.skills) ?? []), GUIDES];
  cfg.instructions = [...(withoutOld(cfg.instructions) ?? []), CODING];
  // default to a Redline model only if there's no default, or it's a Redline model that was deleted
  const ids = Object.keys(models);
  if (ids[0] && (!cfg.model || (cfg.model.startsWith('peregrine/') && !models[cfg.model.slice(10)]))) cfg.model = `peregrine/${ids[0]}`;
  else if (!ids[0] && cfg.model?.startsWith('peregrine/')) delete cfg.model;
  mkdirSync(dirname(OPENCODE), { recursive: true });
  writeFileSync(OPENCODE, JSON.stringify(cfg, null, 2));
}

/** Keeps connected harnesses in step with the library and settings: context sizes, deleted models, image support. */
export function resync() {
  // ponytail: Hermes's CLI runs synchronously and stalls the service a few seconds; make run() async if that bites
  const s = status();
  try { if (s.opencode.connected) connectOpencode(); } catch { /* config unreadable: the connect screen shows why */ }
  try { if (s.cline.connected) connectCline(); } catch { /* same */ }
  try { if (s.hermes.connected) connectHermes(); } catch { /* same */ }
}

export function disconnectOpencode() {
  const cfg = readOpencode();
  if (!cfg.provider?.peregrine) return;
  delete cfg.provider.peregrine;
  if (cfg.model?.startsWith('peregrine/')) delete cfg.model;
  for (const k of ['skills', 'instructions']) if (Array.isArray(cfg[k])) {
    cfg[k] = cfg[k].filter((p) => p !== GUIDES && p !== CODING);
    if (!cfg[k].length) delete cfg[k];
  }
  writeFileSync(OPENCODE, JSON.stringify(cfg, null, 2));
}

// Cline (desktop app and CLI) keeps custom providers in two files. Its own "add provider" form saves model ids only, so
// it never learns the context size: no context meter, and its auto-compaction can't tell when to run.
const CLINE = join(homedir(), '.cline', 'data', 'settings');
const CLINE_MODELS = join(CLINE, 'models.json');
const CLINE_PROVIDERS = join(CLINE, 'providers.json');
const readJson = (path, empty) => {
  if (!existsSync(path)) return empty;
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { throw new Error(`${path} isn't valid JSON; fix it in Cline first.`); }
};
const clineConnected = () => { // a provider added in Cline's own form has no context sizes, so it doesn't count
  try {
    const r = readJson(CLINE_MODELS, {}).providers?.redline;
    return r?.provider?.baseUrl === BASE_URL && Object.values(r.models ?? {}).every((m) => m.contextWindow);
  } catch { return false; } // unreadable: connecting shows why
};

export function connectCline() {
  const file = readJson(CLINE_MODELS, { version: 1, providers: {} });
  if (existsSync(CLINE_MODELS) && !existsSync(CLINE_MODELS + '.bak-redline')) copyFileSync(CLINE_MODELS, CLINE_MODELS + '.bak-redline');
  const old = file.providers.redline ?? {};
  const lib = library();
  const models = Object.fromEntries(lib.map((m) => {
    const ctx = modelSettings(m.id).context;
    return [m.id, { id: m.id, name: m.id, ...old.models?.[m.id], // keep a name or temperature set by hand
      contextWindow: ctx, maxTokens: Math.min(32768, ctx / 4), supportsVision: !!m.mmproj, supportsReasoning: true }];
  }));
  const ids = Object.keys(models);
  const def = models[old.provider?.defaultModelId] ? old.provider.defaultModelId : ids[0];
  file.providers.redline = { ...old, provider: { ...old.provider, name: 'Redline', baseUrl: BASE_URL, defaultModelId: def,
    capabilities: ['streaming', 'tools', 'reasoning', ...(lib.some((m) => m.mmproj) ? ['vision'] : [])] },
  models, discoveredModelIds: [] };
  mkdirSync(CLINE, { recursive: true });
  writeFileSync(CLINE_MODELS, JSON.stringify(file, null, 2));
  // the provider also needs a settings entry to be selectable; one made by hand is left alone
  const p = readJson(CLINE_PROVIDERS, { version: 1, providers: {} });
  const cur = p.providers.redline?.settings;
  if (cur?.baseUrl === BASE_URL && models[cur.model]) return;
  p.providers.redline = { ...p.providers.redline, settings: { ...cur, provider: 'redline', model: def, baseUrl: BASE_URL },
    updatedAt: new Date().toISOString(), tokenSource: p.providers.redline?.tokenSource ?? 'manual' };
  writeFileSync(CLINE_PROVIDERS, JSON.stringify(p, null, 2));
}

export function disconnectCline() {
  const file = readJson(CLINE_MODELS, null);
  if (file?.providers?.redline) { delete file.providers.redline; writeFileSync(CLINE_MODELS, JSON.stringify(file, null, 2)); }
  const p = readJson(CLINE_PROVIDERS, null);
  if (p?.providers?.redline) {
    delete p.providers.redline;
    if (p.lastUsedProvider === 'redline') delete p.lastUsedProvider;
    writeFileSync(CLINE_PROVIDERS, JSON.stringify(p, null, 2));
  }
}

export function connectHermes() {
  if (!existsSync(HERMES)) throw new Error('Hermes Agent for Windows isn\'t installed.');
  const models = library().filter((m) => modelSettings(m.id).context >= 64000); // Hermes refuses smaller windows
  if (!models.length) throw new Error('Hermes needs a model with 64K of context or more.');
  const path = hermesConfig();
  if (existsSync(path) && !existsSync(path + '.bak-redline')) copyFileSync(path, path + '.bak-redline');
  try { run(HERMES, ['config', 'unset', 'providers.peregrine']); } catch { /* wasn't there */ } // drops deleted models
  const keys = [['name', MARKER], ['base_url', BASE_URL], ['default_model', models[0].id],
    ...models.map((m) => [`models.${m.id}.context_length`, String(modelSettings(m.id).context)])];
  for (const [k, v] of keys) run(HERMES, ['config', 'set', `providers.peregrine.${k}`, v]);
}

export function disconnectHermes() {
  if (existsSync(HERMES) && status().hermes.connected) run(HERMES, ['config', 'unset', 'providers.peregrine']);
}
