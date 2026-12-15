// Careful edits to other programs' config files. They belong to the user and a running agent may rewrite them at any
// moment, so: read, change, check nobody wrote in between, then swap the new file in whole.
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { links, saveLinks } from './config.mjs';

const BAK = '.bak-redline';
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
export const read = (path) => {
  if (!existsSync(path)) return null;
  try { return utf8.decode(readFileSync(path)); } catch (e) { throw e.code === 'ERR_ENCODING_INVALID_ENCODED_DATA' ? new Error(`${path} isn't UTF-8 text, so Redline left it alone.`) : e; }
};

/** Rewrites a file with change(text); null stands for "no file", both ways. Nothing is written when nothing changes.
 *  A file that was there before Redline keeps one copy of itself, from before the first edit. */
export function edit(path, change) {
  if (existsSync(path)) path = realpathSync(path); // a symlinked dotfile stays a symlink
  const tmp = `${path}.${process.pid}.redline-tmp`;
  for (let i = 0; i < 5; i++) {
    const old = read(path);
    const next = change(old);
    if (next === old) return;
    try {
      if (next !== null) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(tmp, next); }
      if (read(path) !== old) continue; // someone else saved meanwhile: start again from their version
      if (old !== null && !links.created.includes(path) && !existsSync(path + BAK)) copyFileSync(path, path + BAK);
      if (next === null) rmSync(path); else renameSync(tmp, path);
    } finally { rmSync(tmp, { force: true }); }
    const others = links.created.filter((p) => p !== path);
    if (old === null) saveLinks({ created: [...others, realpathSync(path)] });
    if (next === null) saveLinks({ created: others });
    if (next !== null && next === read(path + BAK)) rmSync(path + BAK); // back to the original: the copy has no use left
    return;
  }
  throw new Error(`${path} keeps changing. Close the app that uses it and try again.`);
}

// Comments and trailing commas, which JSON.parse refuses and a rewrite would lose
const relaxed = (text) => JSON.parse(text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '$1').replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, '$1'));
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
function parse(path, text) {
  const body = text?.replace(/^\uFEFF/, '') ?? '';
  if (!body.trim()) return {};
  let data;
  try { data = JSON.parse(body); } catch {
    let commented = true;
    try { relaxed(body); } catch { commented = false; }
    throw new Error(commented ? `${path} has comments or trailing commas that Redline would lose, so it changed nothing. Remove them, then connect again.`
      : `${path} isn't valid JSON, so Redline changed nothing. Fix the file, then connect again.`);
  }
  if (!isObject(data)) throw new Error(`${path} isn't a JSON object, so Redline changed nothing.`);
  return data;
}

/** What a JSON config says, comments or not; {} when it's missing or broken. For looking only. */
export function peek(path) {
  try { const d = relaxed(read(path).replace(/^\uFEFF/, '')); return isObject(d) ? d : {}; } catch { return {}; }
}

/** The strict reading edits work from: throws the reason a file can't be edited. */
export const load = (path) => parse(path, read(path));

const layout = (text, data) => { // the file's own indent, line endings, BOM and last newline
  if (!text?.trim()) return JSON.stringify(data, null, 2) + '\n';
  const body = JSON.stringify(data, null, text.match(/^[ \t]+(?=["{[])/m)?.[0] ?? 2) + (/\n$/.test(text) ? '\n' : '');
  return (text.startsWith('\uFEFF') ? '\uFEFF' : '') + (text.includes('\r\n') ? body.replaceAll('\n', '\r\n') : body);
};

/** Changes a JSON file through change(data). */
export function editJson(path, change) {
  edit(path, (text) => {
    const data = parse(path, text), before = structuredClone(data);
    change(data);
    return isDeepStrictEqual(data, before) ? text : layout(text, data);
  });
}

/** Takes Redline's part out of a JSON file. A file Redline made goes away once only its frame is left, and one that
 *  says the same as before Redline gets its original bytes back. */
export function dropJson(path, change) {
  const seen = peek(path), without = structuredClone(seen);
  change(without);
  if (isDeepStrictEqual(seen, without)) return; // nothing of ours in it, so it may have comments or be broken
  edit(path, (text) => {
    const data = parse(path, text), before = structuredClone(data);
    change(data);
    if (isDeepStrictEqual(data, before)) return text;
    const frame = Object.entries(data).every(([k, v]) => k === '$schema' || k === 'version' || (v && typeof v === 'object' && !Object.keys(v).length));
    if (frame && links.created.includes(realpathSync(path))) return null;
    const bak = read(path + BAK);
    try { if (bak !== null && isDeepStrictEqual(parse(path, bak), data)) return bak; } catch { /* an old copy that doesn't parse */ }
    return layout(text, data);
  });
}

/** Removes a file only Redline writes, putting back what was there before it, if anything. One by that name that Redline
 *  never wrote stays. */
export function dropFile(path) {
  if (existsSync(path) && (links.created.includes(realpathSync(path)) || existsSync(path + BAK))) edit(path, () => read(path + BAK));
}
