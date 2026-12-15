// Paths, ports and per-model settings, shared by the service's modules.
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync, createWriteStream } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const HOME = process.env.REDLINE_HOME ?? join(homedir(), '.redline');
export const MODELS = join(HOME, 'models');
export const LLAMA = join(HOME, 'llama');
export const LOGS = join(HOME, 'logs');
export const PORT = Number(process.env.REDLINE_PORT ?? 47800); // OpenCode and Hermes point at http://127.0.0.1:47800/v1
export const ENGINE_PORT = PORT + 1; // llama-server, never exposed
export const MiB = 2 ** 20, GiB = 2 ** 30;
export const DEFAULT_CONTEXT = 65536; // Hermes refuses less than 64K
for (const d of [MODELS, LLAMA, LOGS]) mkdirSync(d, { recursive: true });

const SETTINGS = join(HOME, 'settings.json');
const settings = { models: {}, ...(existsSync(SETTINGS) ? JSON.parse(readFileSync(SETTINGS, 'utf8')) : {}) };
const save = () => { // the only writer of settings.json
  writeFileSync(SETTINGS + '.tmp', JSON.stringify(settings, null, 2));
  renameSync(SETTINGS + '.tmp', SETTINGS);
};

/** context: tokens; spec: speculative decoding when the model has a way to (MTP head or a drafter); extra: raw llama-server flags. */
export function modelSettings(id) {
  const manifest = join(MODELS, id, 'model.json');
  const m = existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')) : {};
  const s = { context: m.context ?? DEFAULT_CONTEXT, spec: true, extra: '', ...settings.models[id] }; // catalog models bring their own default
  s.context = Math.min(s.context, m.context_max ?? Infinity); // a model trained for 8K can't use 64K
  return s;
}
export function saveModelSettings(id, patch) {
  if (patch.context !== undefined && !(Number.isInteger(patch.context) && patch.context > 0)) throw new Error('context must be a whole number of tokens.');
  settings.models[id] = { ...settings.models[id], ...patch };
  save();
  return modelSettings(id);
}

/** auto: connect agents by themselves; harnesses: id -> true (connected) or false (the user disconnected it), or 'joining'
 *  and 'leaving' while that's still to be done, because there's no model or the file can't be changed right now;
 *  fresh: connected automatically and not seen yet; created: config files that didn't exist before Redline wrote them. */
export const links = { auto: true, harnesses: {}, fresh: [], created: [], ...settings.connect };
export function saveLinks(patch) {
  settings.connect = Object.assign(links, patch);
  save();
}

/** Streams a URL to a file. Resumes from `<dest>.part` after an interruption; onBytes gets each chunk's size. */
export async function fetchTo(url, dest, { onBytes = () => {}, signal } = {}) {
  mkdirSync(dirname(dest), { recursive: true });
  const part = dest + '.part';
  const have = existsSync(part) ? statSync(part).size : 0;
  const res = await fetch(url, { headers: { 'User-Agent': 'redline', ...(have && { Range: `bytes=${have}-` }) }, signal });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  const resumed = res.status === 206;
  if (resumed) onBytes(have);
  const body = Readable.fromWeb(res.body);
  body.on('data', (c) => onBytes(c.length));
  await pipeline(body, createWriteStream(part, { flags: resumed ? 'a' : 'w' }));
  renameSync(part, dest);
}
