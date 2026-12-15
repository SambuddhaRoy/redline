// One adapter per coding harness: { id, name, what, detect(), connected(), connect(models), disconnect() }, plus
// `command` when starting it on Redline takes one, and `min`, the smallest context it accepts.
// Each adds one provider entry and nothing else: never a default model, never a key, never an environment variable.
// A model here is { id, name, context, output, vision }. Ids are [a-z0-9-] and names plain, so they go unescaped into
// TOML, batch and shell files.
import { exec, execFile } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, promisify } from 'node:util';
import { HOME, PORT } from './config.mjs';
import { app, extension, genuine, program } from './detect.mjs';
import { dropFile, dropJson, edit, editJson, isObject, load, peek, read, settle } from './edit.mjs';

const HOST = `http://127.0.0.1:${PORT}`;
export const BASE_URL = `${HOST}/v1`;
const env = process.env, home = homedir();
const XDG = env.XDG_CONFIG_HOME || join(home, '.config');
const APPDATA = env.APPDATA ?? join(home, 'AppData', 'Roaming'), LOCAL = env.LOCALAPPDATA ?? join(home, 'AppData', 'Local');
const run = promisify(execFile);
const json = (v) => JSON.stringify(v, null, 2) + '\n';
const object = (o, k, path) => { // a section of someone's config, made when it's missing
  o[k] ??= {};
  if (typeof o[k] !== 'object' || Array.isArray(o[k])) throw new Error(`"${k}" in ${path} isn't an object, so Redline changed nothing.`);
  return o[k];
};
const dropEntry = (cfg, section, id) => {
  if (!cfg[section]?.[id]) return;
  delete cfg[section][id];
  if (!Object.keys(cfg[section]).length) delete cfg[section];
};
const byId = (list, id) => (Array.isArray(list) ? list.find((x) => x?.id === id) : undefined);
/** A harness that reads a whole file of ours. */
const ownFile = (path, text) => ({
  connected: () => { try { return !!read(path)?.includes(HOST); } catch { return false; } },
  connect: (models) => edit(path, () => text(models)),
  disconnect: () => dropFile(path),
});

// ---------- OpenCode ----------
// opencode.jsonc may sit beside this file; OpenCode merges the two, so ours stays plain JSON and theirs keeps its comments.
const OPENCODE = join(env.OPENCODE_CONFIG_DIR || join(XDG, 'opencode'), 'opencode.json');
const aiSdk = (old, models) => ({ ...old, name: 'Redline', npm: '@ai-sdk/openai-compatible',
  // loading a model and reading a big prompt takes minutes before the first byte
  options: { timeout: 1_200_000, headerTimeout: 1_200_000, ...old?.options, baseURL: BASE_URL },
  models: Object.fromEntries(models.map((m) => [m.id, {
    name: m.name, tool_call: true, reasoning: true, temperature: true,
    ...old?.models?.[m.id], // keep options set by hand, like temperature or reasoningEffort
    limit: { context: m.context, output: m.output },
    // send each answer's reasoning back, so the model keeps its plan across the tool calls of one request
    interleaved: { field: 'reasoning_content' },
    // without a vision projector llama-server rejects images, so the harness mustn't send any
    attachment: m.vision, modalities: { input: m.vision ? ['text', 'image'] : ['text'], output: ['text'] },
  }])) });
const dropDefaults = (cfg, keep = []) => { // a default can't point at a model that's gone
  for (const k of ['model', 'small_model']) { // "peregrine/<id>", "peregrine/<id>#<effort>" or { providerID, model, variant }
    const id = typeof cfg[k] === 'string' ? cfg[k].match(/^peregrine\/([^#]*)/)?.[1] : cfg[k]?.providerID === 'peregrine' ? cfg[k].model : undefined;
    if (id !== undefined && !keep.includes(id)) delete cfg[k];
  }
};

// Open models default to template-looking UI and unchecked code; these steer them the way Claude Code's prompts do.
// They apply to every model in OpenCode, so the user turns them on.
const GUIDES = join(dirname(fileURLToPath(import.meta.url)), 'guides').replaceAll('\\', '/');
// This install's path or an older one's. A project can have a service/guides of its own, but not with our skill in it.
const ours = (p) => {
  const dir = typeof p === 'string' && p.match(/^([a-z]:.*\/service\/guides)(\/coding\.md)?$/i)?.[1];
  return !!dir && (!existsSync(dir) || existsSync(`${dir}/frontend-design/SKILL.md`));
};
const skillList = (cfg) => (Array.isArray(cfg.skills) ? cfg.skills : cfg.skills?.paths);
const hasGuides = (cfg) => [skillList(cfg), cfg.instructions].some((l) => Array.isArray(l) && l.some(ours));
function setGuides(cfg, on) {
  const put = (list, p) => [...(Array.isArray(list) ? list : []).filter((x) => !ours(x)), ...(on ? [p] : [])];
  cfg.instructions = put(cfg.instructions, `${GUIDES}/coding.md`);
  // OpenCode 1 only takes { paths }, 2 takes that or a list
  if (Array.isArray(cfg.skills)) cfg.skills = put(cfg.skills, GUIDES);
  else cfg.skills = { ...cfg.skills, paths: put(cfg.skills?.paths, GUIDES) };
  if (!cfg.instructions.length) delete cfg.instructions;
  if (cfg.skills.paths && !cfg.skills.paths.length) delete cfg.skills.paths;
  if (!Object.keys(cfg.skills).length) delete cfg.skills;
}

const opencode = {
  id: 'opencode', name: 'OpenCode', what: 'Adds Redline\'s models to the list in /models.',
  detect: () => !!program('opencode') || app('opencode'),
  connected: () => peek(OPENCODE).provider?.peregrine?.options?.baseURL === BASE_URL,
  connect: (models) => editJson(OPENCODE, (cfg) => {
    if (!existsSync(OPENCODE)) cfg.$schema = 'https://opencode.ai/config.json';
    const p = object(cfg, 'provider', OPENCODE);
    p.peregrine = aiSdk(p.peregrine, models);
    dropDefaults(cfg, models.map((m) => m.id));
    if (hasGuides(cfg)) setGuides(cfg, true); // an update moves the app's folder
  }),
  disconnect: (pausing) => dropJson(OPENCODE, (cfg) => {
    dropEntry(cfg, 'provider', 'peregrine');
    dropDefaults(cfg);
    if (!pausing && hasGuides(cfg)) setGuides(cfg, false);
  }),
  guides: () => hasGuides(peek(OPENCODE)),
  setGuides: (on) => editJson(OPENCODE, (cfg) => { if (on || hasGuides(cfg)) setGuides(cfg, on); }),
};

// ---------- Kilo Code ----------
// Kilo merges these and saves its own changes to the first that exists, so that's the one to edit.
const KILO = ['kilo.jsonc', 'kilo.json', 'opencode.jsonc', 'opencode.json', 'config.json'].map((f) => join(XDG, 'kilo', f));
const inKilo = (f) => peek(f).provider?.redline?.options?.baseURL === BASE_URL;
const kilo = {
  id: 'kilo', name: 'Kilo Code', what: 'Adds a Redline provider for the CLI and the editor extension. Restart Kilo to see it.',
  detect: () => extension('kilocode.kilo-code') || genuine('kilo', /kilocode/i, join(XDG, 'kilo')),
  connected: () => KILO.some(inKilo),
  connect(models) {
    const path = KILO.find(inKilo) ?? KILO.find((f) => existsSync(f)) ?? KILO[0];
    editJson(path, (cfg) => {
      if (!existsSync(path)) cfg.$schema = 'https://app.kilo.ai/config.json';
      const p = object(cfg, 'provider', path);
      p.redline = aiSdk(p.redline, models);
    });
  },
  disconnect: () => KILO.filter(inKilo).forEach((f) => dropJson(f, (cfg) => dropEntry(cfg, 'provider', 'redline'))),
};

// ---------- Cline ----------
// The desktop app, the CLI and the VS Code extension keep custom providers in two files. Cline's own "add provider" form
// saves model ids only, so it never learns the context size: no context meter, and no automatic compaction.
const CLINE = join(env.CLINE_DATA_DIR || join(env.CLINE_DIR || join(home, '.cline'), 'data'), 'settings');
const CLINE_MODELS = join(CLINE, 'models.json'), CLINE_PROVIDERS = join(CLINE, 'providers.json');
// Cline reads a file that fails its checks as an empty one, then saves that over it: every other provider and its key
// would be gone. So a file it can't read stays as it is.
// These are the checks of Cline 3.0.76 (@cline/core, StoredProviderSettingsSchema); it ignores keys it doesn't know.
const str = (v) => typeof v === 'string', filled = (v) => str(v) && v !== '', bool = (v) => typeof v === 'boolean';
const count = (v) => Number.isSafeInteger(v) && v > 0, address = (v) => str(v) && URL.canParse(v), slug = (v) => str(v) && /^[a-z0-9][a-z0-9-]*$/i.test(v);
const when = (v) => str(v) && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(v) && new Date(Date.parse(v) || 0).toISOString().slice(0, 19) === v.slice(0, 19); // no February 30
const oneOf = (words) => (v) => words.split(' ').includes(v);
const each = (ok) => (v) => isObject(v) && Object.values(v).every(ok);
const all = (keys, ok) => Object.fromEntries(keys.split(' ').map((k) => [k, ok]));
const shape = (keys, ...needed) => (v) => isObject(v) && needed.every((k) => v[k] !== undefined) && Object.entries(keys).every(([k, ok]) => v[k] === undefined || ok(v[k]));
const clineEntry = shape({ updatedAt: when, tokenSource: oneOf('manual oauth migration'), settings: shape({
  provider: slug, routingProviderId: slug, baseUrl: address, headers: each(str), ...all('apiKey model region', str), ...all('maxTokens contextWindow timeout', count),
  protocol: oneOf('anthropic gemini openai-chat openai-responses openai-r1 ai-sdk'), apiLine: oneOf('china international'),
  client: oneOf('anthropic ai-sdk ai-sdk-community openai openai-compatible openai-r1 gemini bedrock custom fetch vertex'),
  capabilities: (v) => Array.isArray(v) && v.every(oneOf('reasoning prompt-cache streaming tools vision computer-use oauth popular')),
  auth: shape({ ...all('apiKey accessToken refreshToken accountId organizationId organizationName memberId', str), expiresAt: count, metadata: isObject }),
  reasoning: shape({ enabled: bool, effort: oneOf('none minimal low medium high xhigh max'), budgetTokens: count }),
  aws: shape({ ...all('accessKey secretKey sessionToken region profile customModelBaseId', str), ...all('usePromptCache useCrossRegionInference useGlobalInference', bool),
    authentication: oneOf('iam api-key apikey profile'), endpoint: address }),
  gcp: shape(all('projectId region', str)), azure: shape({ apiVersion: str, useIdentity: bool }),
  sap: shape({ ...all('clientId clientSecret resourceGroup deploymentId', str), tokenUrl: address, useOrchestrationMode: bool, api: oneOf('orchestration foundation-models'), defaultSettings: isObject }),
  oca: shape({ mode: oneOf('internal external'), usePromptCache: bool }),
  modelCatalog: shape({ ...all('loadLatestOnInit includeClineCloudModels loadPrivateOnAuth failOnError', bool), url: address, cacheTtlMs: count }),
}, 'provider') }, 'settings', 'updatedAt');
const clineFrame = { lastUsedProvider: filled, modes: shape({ voiceInput: shape({ providerId: filled, modelId: filled }, 'providerId', 'modelId') }), repairs: shape({ bedrockProfile: bool }) };
function checkCline(path, frame = {}, entry = () => true) { // models.json drops a bad entry alone, so only its frame counts
  const f = load(path);
  if (!Object.keys(f).length) return;
  if (read(path).startsWith('\uFEFF')) throw new Error(`Cline can't read ${path}: it starts with a byte order mark. Redline changed nothing. Save it as UTF-8 without BOM so Redline can try again.`);
  const bad = f.version !== 1 ? 'version' : !isObject(f.providers) ? 'providers' : Object.keys(frame).find((k) => f[k] !== undefined && !frame[k](f[k]))
    ?? Object.keys(f.providers).find((id) => id !== 'redline' && !entry(f.providers[id]));
  if (bad) throw new Error(`Cline can't read ${path}: "${bad}" isn't what it expects. Redline changed nothing. Fix or remove that part so Redline can try again.`);
}
const checkClineFiles = () => { checkCline(CLINE_MODELS); checkCline(CLINE_PROVIDERS, clineFrame, clineEntry); };
const cline = {
  id: 'cline', name: 'Cline', what: 'Adds a Redline provider with each model\'s context size, so Cline compacts on time. Restart Cline to see it.',
  detect: () => !!program('cline') || app('cline') || extension('saoudrizwan.claude-dev'),
  connected() { // a provider added in Cline's own form has no context sizes, so it doesn't count
    const r = peek(CLINE_MODELS).providers?.redline, p = peek(CLINE_PROVIDERS).providers?.redline;
    if (r?.provider?.baseUrl !== BASE_URL || !Object.values(r.models ?? {}).every((m) => m.contextWindow) || !clineEntry(p) || (p.settings.baseUrl ?? BASE_URL) !== BASE_URL) return false;
    checkClineFiles(); // throws when Cline sees nothing in them
    return true;
  },
  connect(models) {
    checkClineFiles(); // both, before changing either
    const ids = models.map((m) => m.id), was = load(CLINE_MODELS).providers?.redline?.provider?.defaultModelId, def = ids.includes(was) ? was : ids[0];
    // the settings entry makes the provider selectable; a working one made by hand is left alone
    editJson(CLINE_PROVIDERS, (file) => {
      const old = file.providers?.redline;
      if (clineEntry(old) && old.settings.baseUrl === BASE_URL && ids.includes(old.settings.model)) return;
      file.version = 1;
      (file.providers ??= {}).redline = { settings: { ...(clineEntry(old) && old.settings), provider: 'redline', model: def, baseUrl: BASE_URL },
        updatedAt: new Date().toISOString(), tokenSource: 'manual' };
    });
    editJson(CLINE_MODELS, (file) => {
      file.version = 1;
      file.providers ??= {};
      const old = file.providers.redline ?? {};
      file.providers.redline = { ...old,
        provider: { ...old.provider, name: 'Redline', baseUrl: BASE_URL, defaultModelId: def,
          capabilities: ['streaming', 'tools', 'reasoning', ...(models.some((m) => m.vision) ? ['vision'] : [])] },
        models: Object.fromEntries(models.map((m) => [m.id, { id: m.id, name: m.id, ...old.models?.[m.id], // keep a name or temperature set by hand
          contextWindow: m.context, maxTokens: m.output, supportsVision: m.vision, supportsReasoning: true }])),
        discoveredModelIds: [] };
    });
  },
  disconnect() {
    dropJson(CLINE_PROVIDERS, (file) => {
      if (!file.providers?.redline) return;
      delete file.providers.redline;
      if (file.lastUsedProvider === 'redline') delete file.lastUsedProvider;
    });
    dropJson(CLINE_MODELS, (file) => { if (file.providers) delete file.providers.redline; });
  },
};

// ---------- Hermes Agent ----------
const HERMES = env.HERMES_HOME || join(LOCAL, 'hermes');
const MARKER = 'Redline (managed)'; // our entry's name
const hermesCli = async (...args) => {
  if (!program('hermes')) throw new Error('Hermes Agent for Windows isn\'t installed.');
  return (await run(program('hermes'), args, { windowsHide: true, timeout: 60_000 })).stdout;
};
let hermesConfig = join(HERMES, 'config.yaml'); // until Hermes names another, for a profile
let hermesSet = ''; // what the last `config set` stored
const hermesText = () => { try { return (read(hermesConfig) ?? '').replaceAll('\r', ''); } catch { return ''; } };
const hermes = {
  id: 'hermes', name: 'Hermes Agent', what: 'Adds a provider named peregrine. Hermes needs models with 64K of context or more.',
  command: () => 'hermes chat --provider peregrine', min: 64000,
  detect: () => /\.exe$/i.test(program('hermes') ?? '') && existsSync(HERMES),
  connected: () => hermesText().includes(`name: ${MARKER}`),
  // Hermes writes its own YAML, which keeps comments and takes its file lock. Its CLI needs seconds to start, so it only
  // runs when the entry isn't already what we'd write.
  async connect(models) {
    const want = `  peregrine:\n    name: ${MARKER}\n    base_url: ${BASE_URL}\n    default_model: ${models[0].id}\n    models:\n${
      models.map((m) => `      ${m.id}:\n        context_length: ${m.context}\n`).join('')}`;
    const has = () => { const t = hermesText() + '\n'; const i = t.indexOf(want); return i >= 0 && !/^ {6}/.test(t.slice(i + want.length)); }; // no model after ours
    if (has() || (hermesSet === want && hermes.connected())) return;
    hermesConfig = (await hermesCli('config', 'path')).trim().split(/\r?\n/).pop().trim();
    if (has()) return;
    if (existsSync(hermesConfig) && !existsSync(hermesConfig + '.bak-redline')) copyFileSync(hermesConfig, hermesConfig + '.bak-redline');
    const fields = { name: MARKER, base_url: BASE_URL, default_model: models[0].id };
    const set = (key, value) => hermesCli('config', 'set', `providers.peregrine${key}`, String(value));
    await set('', JSON.stringify({ ...fields, models: Object.fromEntries(models.map((m) => [m.id, { context_length: m.context }])) }));
    if (!hermes.connected()) { // an older Hermes stored that as text and needs it field by field
      await hermesCli('config', 'unset', 'providers.peregrine');
      for (const [k, v] of Object.entries(fields)) await set(`.${k}`, v);
      for (const m of models) await set(`.models.${m.id}.context_length`, m.context);
    }
    if (!hermes.connected()) throw new Error('Hermes didn\'t keep the provider. Run: hermes config check');
    hermesSet = want;
  },
  async disconnect() {
    if (hermes.connected()) await hermesCli('config', 'unset', 'providers.peregrine');
    settle(hermesConfig); // Hermes saves with CRLF line endings
  },
};

// ---------- Pi ----------
const PI = join(env.PI_CODING_AGENT_DIR || join(home, '.pi', 'agent'), 'models.json');
const pi = {
  id: 'pi', name: 'Pi', what: 'Adds Redline\'s models to the list in /model.',
  detect: () => genuine('pi', /pi-coding-agent/, join(home, '.pi', 'agent'), dirname(PI)),
  connected: () => peek(PI).providers?.redline?.baseUrl === BASE_URL,
  connect: (models) => editJson(PI, (cfg) => {
    const p = object(cfg, 'providers', PI), old = p.redline; // what was set by hand stays, as everywhere
    p.redline = { name: 'Redline', apiKey: 'redline', // never checked, but Pi hides models without one
      ...old, baseUrl: BASE_URL, api: 'openai-completions',
      compat: { supportsDeveloperRole: false, supportsReasoningEffort: true, maxTokensField: 'max_tokens', ...old?.compat },
      models: models.map((m) => ({ id: m.id, name: m.name, reasoning: true, ...byId(old?.models, m.id),
        input: m.vision ? ['text', 'image'] : ['text'], contextWindow: m.context, maxTokens: m.output })) };
  }),
  disconnect: () => dropJson(PI, (cfg) => dropEntry(cfg, 'providers', 'redline')),
};

// ---------- Goose ----------
const GOOSE = env.GOOSE_PATH_ROOT ? join(env.GOOSE_PATH_ROOT, 'config') : join(APPDATA, 'Block', 'goose', 'config');
const goose = {
  id: 'goose', name: 'Goose', what: 'Adds a Redline provider to the desktop app and the CLI.',
  command: ([m]) => `goose session --provider custom_redline --model ${m.id}`,
  // the desktop app comes as a zip, so its own config is the only trace; pressly/goose, a database tool, shares the name
  detect: () => existsSync(join(GOOSE, 'config.yaml')) || genuine('goose', /block[.-]goose|aaif/i, GOOSE),
  ...ownFile(join(GOOSE, 'custom_providers', 'custom_redline.json'), (models) => json({
    name: 'custom_redline', engine: 'openai', display_name: 'Redline', description: 'Models running on this PC', api_key_env: '',
    base_url: `${BASE_URL}/chat/completions`, dynamic_models: false, supports_streaming: true, requires_auth: false,
    timeout_seconds: 1200, preserves_thinking: true,
    models: models.map((m) => ({ name: m.id, context_limit: m.context, reasoning: true, supports_vision: m.vision, request_params: { max_tokens: m.output } })) })),
};

// ---------- GitHub Copilot CLI ----------
const COPILOT_HOME = env.COPILOT_HOME || join(home, '.copilot');
const COPILOT = env.COPILOT_PROVIDERS_CONFIG || join(COPILOT_HOME, 'providers.json');
const list = (cfg, k) => { // both keys hold arrays
  cfg[k] ??= [];
  if (!Array.isArray(cfg[k])) throw new Error(`"${k}" in ${COPILOT} isn't a list, so Redline changed nothing.`);
  return cfg[k];
};
const dropCopilot = (cfg) => {
  for (const [k, field] of [['providers', 'name'], ['models', 'provider']]) {
    if (!Array.isArray(cfg[k]) || !cfg[k].some((x) => x?.[field] === 'redline')) continue;
    cfg[k] = cfg[k].filter((x) => x?.[field] !== 'redline');
    if (!cfg[k].length) delete cfg[k];
  }
};
const copilot = {
  id: 'copilot', name: 'GitHub Copilot CLI', what: 'Adds Redline\'s models to /model, next to the ones from GitHub.',
  command: ([m]) => `copilot --model redline/${m.id}`,
  detect: () => genuine('copilot', /@github|github\.copilot/i, COPILOT_HOME), // AWS has a copilot too
  connected: () => [peek(COPILOT).providers].flat().some((p) => p?.name === 'redline' && p.baseUrl === BASE_URL),
  connect(models) {
    if (env.COPILOT_PROVIDER_BASE_URL) throw new Error('COPILOT_PROVIDER_BASE_URL is set, and Copilot then ignores every other provider. Remove that variable to use Redline.');
    editJson(COPILOT, (cfg) => {
      const old = list(cfg, 'providers').find((p) => p?.name === 'redline'), olds = list(cfg, 'models').filter((m) => m?.provider === 'redline');
      dropCopilot(cfg);
      list(cfg, 'providers').push({ ...old, name: 'redline', type: 'openai', baseUrl: BASE_URL, wireApi: 'completions' });
      list(cfg, 'models').push(...models.map((m) => {
        const was = byId(olds, m.id), can = was?.capabilities;
        return { name: `${m.name} (Redline)`, ...was, id: m.id, provider: 'redline',
          maxPromptTokens: m.context - m.output, maxContextWindowTokens: m.context, maxOutputTokens: m.output,
          ...((m.vision || can) && { capabilities: { ...can, supports: { ...can?.supports, vision: m.vision } } }) };
      }));
    });
  },
  disconnect: () => dropJson(COPILOT, dropCopilot),
};

// ---------- Crush ----------
// crushrc is a shell script, so ours is a marked block in it. Someone still on the older crush.json gets an entry there:
// with both files Crush warns at every start.
const CRUSH = env.CRUSH_GLOBAL_CONFIG || join(XDG, 'crush');
const CRUSHRC = join(CRUSH, 'crushrc'), CRUSH_JSON = join(CRUSH, 'crush.json');
// up to its closing line; when that's gone, only the lines that are ours
const BLOCK = /(\r?\n)?# >>> redline >>>(?:(?:(?!# >>> redline >>>)[\s\S])*?# <<< redline <<<|.*(?:\r?\n(?:provider add redline |model add redline\/).*)*)\r?\n?/;
const crushBlock = (models) => [`# >>> redline >>> (Redline keeps this block current; edits inside it are lost)`,
  `provider add redline --name "Redline" --type completions --base-url "${BASE_URL}" --api-key "redline"`,
  ...models.map((m) => `model add redline/${m.id} --name "${m.name}" --context-window ${m.context} --default-max-tokens ${m.output} --supports-images ${m.vision}`),
  '# <<< redline <<<', ''].join('\n');
const crush = {
  id: 'crush', name: 'Crush', what: 'Adds Redline\'s models to the model switcher.',
  detect: () => genuine('crush', /charm/i, CRUSH, join(LOCAL, 'crush')),
  connected() {
    try { if (read(CRUSHRC)?.match(BLOCK)?.[0].includes(BASE_URL)) return true; } catch { /* connecting says why */ }
    return peek(CRUSH_JSON).providers?.redline?.base_url === BASE_URL;
  },
  async connect(models) {
    const block = crushBlock(models), old = peek(CRUSH_JSON).providers?.redline;
    const entry = { name: 'Redline', api_key: 'redline', ...old, type: 'completions', base_url: BASE_URL, models: models.map((m) => {
      const was = byId(old?.models, m.id);
      return { name: m.name, ...was, id: m.id, context_window: m.context, default_max_tokens: m.output, capabilities: { ...was?.capabilities, vision: m.vision } };
    }) };
    if (read(CRUSHRC)?.includes(block) || isDeepStrictEqual(old, entry)) return;
    if (/^\s*provider\s+add\s+redline(\s|$)/m.test(read(CRUSHRC)?.replace(BLOCK, '\n') ?? '')) throw new Error(`${CRUSHRC} already adds a provider named redline, so Redline changed nothing. Remove it to let Redline keep one current.`);
    // one flag an older Crush doesn't know stops its whole config from loading
    const version = program('crush') && (await promisify(exec)(`"${program('crush')}" --version`, { windowsHide: true, timeout: 20_000 })).stdout.match(/(\d+)\.\d+\.\d+/);
    if (!(version?.[1] >= 1)) throw new Error(`Redline needs Crush 1.0 or later${version ? `; this is ${version[0]}` : ''}.`);
    if (existsSync(CRUSH_JSON) && !existsSync(CRUSHRC)) editJson(CRUSH_JSON, (cfg) => { object(cfg, 'providers', CRUSH_JSON).redline = entry; });
    else edit(CRUSHRC, (text) => (!text ? block : BLOCK.test(text) ? text.replace(BLOCK, (_, nl = '') => nl + block) : text + '\n' + block));
  },
  disconnect() {
    if (existsSync(CRUSHRC)) edit(CRUSHRC, (text) => // a newline stays between their lines around the block
      text.replace(BLOCK, (m, nl, i) => (nl && text[i - 1] !== '\n' && text.length > i + m.length ? nl : '')) || null);
    dropJson(CRUSH_JSON, (cfg) => dropEntry(cfg, 'providers', 'redline'));
  },
};

// ---------- Mistral Vibe ----------
const VIBE = env.VIBE_HOME || join(home, '.vibe');
const vibe = {
  id: 'vibe', name: 'Mistral Vibe', what: 'Adds Redline\'s models to the list in /model. Vibe still asks for a Mistral key while its default model is one of Mistral\'s.',
  detect: () => genuine('vibe', /mistral/i, VIBE, join(APPDATA, 'uv', 'tools', 'mistral-vibe')),
  ...ownFile(join(VIBE, 'config.d', 'redline.toml'), (models) => ['# Redline writes this file and keeps it current.',
    '[[providers]]', 'name = "redline"', `api_base = "${BASE_URL}"`,
    ...models.flatMap((m) => ['', '[[models]]', `name = "${m.id}"`, 'provider = "redline"', `alias = "redline-${m.id}"`, `display_name = "${m.name} (Redline)"`,
      `max_context_length = ${m.context}`, `max_output_tokens = ${m.output}`, `supports_images = ${m.vision}`]), ''].join('\n')),
};

// ---------- Codex CLI ----------
// A profile file and a model list of our own; config.toml stays as it is, and so does plain `codex`.
const CODEX = env.CODEX_HOME || join(home, '.codex');
const CODEX_MODELS = join(CODEX, 'redline-models.json');
const codexProfile = ownFile(join(CODEX, 'redline.config.toml'), ([m]) => ['# Redline writes this file and keeps it current.',
  `model = "${m.id}"`, 'model_provider = "redline"', `model_catalog_json = ${JSON.stringify(CODEX_MODELS)}`, 'web_search = "disabled"', '',
  '[model_providers.redline]', 'name = "Redline"', `base_url = "${BASE_URL}"`, 'wire_api = "responses"', ''].join('\n'));
const codexModels = ownFile(CODEX_MODELS, (models) => json({ models: models.map((m, i) => ({
  slug: m.id, display_name: m.name, context_window: m.context, shell_type: 'default', visibility: 'list', supported_in_api: true, priority: i,
  truncation_policy: { mode: 'bytes', limit: 10000 }, input_modalities: m.vision ? ['text', 'image'] : ['text'], base_instructions: '',
  support_verbosity: false, default_verbosity: null, supports_parallel_tool_calls: false, supported_reasoning_levels: [], default_reasoning_level: null,
  experimental_supported_tools: [] })) }));
const codex = {
  id: 'codex', name: 'Codex CLI', what: 'Adds a profile named redline. Plain codex stays as it is.',
  command: () => 'codex --profile redline',
  detect: () => !!program('codex'),
  connected: codexProfile.connected,
  connect(models) {
    if (/^\s*(profile\s*=\s*["']redline["']|\[profiles\.["']?redline["']?[.\]])/m.test(read(join(CODEX, 'config.toml')) ?? '')) {
      throw new Error(`${join(CODEX, 'config.toml')} already has a profile named redline in the old form, and Codex refuses both. Remove it so Redline can try again.`);
    }
    codexModels.connect(models);
    codexProfile.connect(models);
  },
  disconnect() { codexProfile.disconnect(); codexModels.disconnect(); },
};

// ---------- Claude Code ----------
// It has no slot for a second provider, and its settings also steer the user's paid sessions. So: a command of our own
// that sets everything for the one process it starts.
const CLAUDE = join(HOME, 'bin', 'redline-claude.cmd');
const claude = {
  id: 'claude', name: 'Claude Code', quiet: true, // nothing of Claude Code's changes, so connecting it is no news
  what: 'Makes a command that starts Claude Code on a Redline model. Your own claude command, settings and account stay as they are. In /model press s, not Enter: Enter saves the local model as your default.',
  // quoted in a way both cmd and PowerShell run; without "call", cmd takes the wrong quotes off
  command: () => (/[^\w:\\.-]/.test(CLAUDE) ? `cmd /c call "${CLAUDE}"` : CLAUDE),
  detect: () => !!program('claude'),
  ...ownFile(CLAUDE, (models) => ['@echo off', 'rem Redline writes this file. To start with another model: set REDLINE_MODEL=<model id>', 'setlocal',
    `if not defined REDLINE_MODEL set "REDLINE_MODEL=${models[0].id}"`,
    ...models.map((m) => `if /i "%REDLINE_MODEL%"=="${m.id}" (set "CLAUDE_CODE_MAX_CONTEXT_TOKENS=${m.context}" & set "CLAUDE_CODE_MAX_OUTPUT_TOKENS=${m.output}")`),
    ...Object.entries({ ANTHROPIC_BASE_URL: HOST, ANTHROPIC_API_KEY: '', ANTHROPIC_AUTH_TOKEN: 'redline', CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: '1',
      // Redline runs one model at a time, so every tier is that model
      ANTHROPIC_DEFAULT_OPUS_MODEL: '%REDLINE_MODEL%', ANTHROPIC_DEFAULT_SONNET_MODEL: '%REDLINE_MODEL%', ANTHROPIC_DEFAULT_HAIKU_MODEL: '%REDLINE_MODEL%',
      CLAUDE_CODE_SUBAGENT_MODEL: '%REDLINE_MODEL%', CLAUDE_CODE_USE_BEDROCK: '', CLAUDE_CODE_USE_VERTEX: '', CLAUDE_CODE_USE_FOUNDRY: '',
      CLAUDE_CODE_USE_ANTHROPIC_AWS: '', CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD: '', CLAUDE_CODE_USE_MANTLE: '', CLAUDE_CODE_USE_GATEWAY: '',
      ENABLE_CLAUDEAI_MCP_SERVERS: 'false', CLAUDE_CODE_AUTO_MODE_SERVER: '0',
      CLAUDE_CODE_DISABLE_1M_CONTEXT: '1', // without it, a custom opus model makes Claude Code rewrite "opus" in the user's settings to "opus[1m]"
      CLAUDE_CODE_ATTRIBUTION_HEADER: '0', CLAUDE_CODE_TOTAL_TOKENS_REMINDER: 'off', // both change the prompt every turn, which defeats the prompt cache
    }).map(([k, v]) => `set "${k}=${v}"`),
    'set "PATH=%PATH%;%USERPROFILE%\\.local\\bin;%USERPROFILE%\\.claude\\local"',
    'claude --model "%REDLINE_MODEL%" %*', ''].join('\r\n')),
};

export const harnesses = [opencode, cline, hermes, pi, goose, copilot, kilo, crush, vibe, codex, claude];
