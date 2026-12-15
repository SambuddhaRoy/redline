// node service/connect.test.mjs: connecting harnesses, in a throwaway home folder with stand-ins for their programs
import assert from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

// Everything below this folder, set before any module works out its paths. A harness variable left over from the shell
// would point at real configs.
const home = mkdtempSync(join(tmpdir(), 'redline-connect-'));
for (const k of Object.keys(process.env)) if (/^(OPENCODE|CLINE|HERMES|PI_|GOOSE|COPILOT|CRUSH|VIBE|CODEX|CLAUDE|XDG)/i.test(k)) delete process.env[k];
const bin = join(home, 'bin');
Object.assign(process.env, { USERPROFILE: home, HOME: home, APPDATA: join(home, 'Roaming'), LOCALAPPDATA: join(home, 'Local'), ProgramData: join(home, 'ProgramData'),
  REDLINE_HOME: join(home, 'redline'), REDLINE_PORT: '47840', PATH: `${bin};${process.env.SystemRoot}\\System32` });
process.on('exit', () => rmSync(home, { recursive: true, force: true }));

const at = (p) => join(home, p);
const put = (p, text) => { mkdirSync(dirname(at(p)), { recursive: true }); writeFileSync(at(p), text); return text; };
const get = (p) => readFileSync(at(p), 'utf8');
const data = (p) => JSON.parse(get(p));
const model = (id, extra) => put(`redline/models/${id}/model.json`, JSON.stringify({ id, repo: `someone/${id}-GGUF`, quant: 'Q4_K_M', bytes: 1, mmproj: null, context_max: 262144, tools: true, ...extra }));
const program = (name, body = `@rem ${name}`) => put(`bin/${name}.cmd`, body);

const OC = '.config/opencode/opencode.json', PI = '.pi/agent/models.json', CRUSH = '.config/crush/crushrc', COPILOT = '.copilot/providers.json';
const CM = '.cline/data/settings/models.json', CP = '.cline/data/settings/providers.json', SETTINGS = 'redline/settings.json';
const theirs = {
  [OC]: put(OC, '{\r\n    "model": "other/m",\r\n    "instructions": ["mine.md"],\r\n    "provider": { "other": { "models": { "m": {} } } }\r\n}'),
  [PI]: put(PI, '{ "providers": { "other": { "baseUrl": "http://x/v1", "apiKey": "k", "models": [] } } }'),
  [CP]: put(CP, '{"version":1,"lastUsedProvider":"openrouter","providers":{"openrouter":{"settings":{"provider":"openrouter","apiKey":"k"},"updatedAt":"2026-12-01T10:00:00.000Z"}}}'),
  [CRUSH]: put(CRUSH, '# mine\nprovider add other --name "Other"'),
  [COPILOT]: put(COPILOT, '{ "providers": [{ "name": "other" }] }\n'),
};
for (const n of ['opencode', 'cline', 'copilot', 'codex', 'claude']) program(n);
program('crush', '@echo crush version v1.0.0');
program('pi', '@node "%~dp0\\node_modules\\@earendil-works\\pi-coding-agent\\dist\\cli.js" %*');
program('goose', '@rem the database migration tool');

const c = await import('./connect.mjs');
const { saveModelSettings, links } = await import('./config.mjs');
const { edit } = await import('./edit.mjs');
const state = async () => Object.fromEntries((await c.status()).harnesses.map((h) => [h.id, h]));
const mine = (p) => get(p) !== theirs[p];

// Nothing to offer yet
await c.sync();
assert.ok(!mine(OC) && !existsSync(at(CM)), 'no model, no changes');

// First automatic connection
model('small', { context_max: 8192 }); model('big', { mmproj: 'mmproj-F16.gguf' });
await c.sync();
let s = await state();
for (const id of ['opencode', 'cline', 'pi', 'copilot', 'crush', 'codex', 'claude']) assert.ok(s[id].connected && !s[id].error, `${id}: ${s[id].error}`);
assert.equal(s.goose.installed, false, 'another program called goose');
assert.equal(s.opencode.guides, false, 'guides are opt-in');
for (const p in theirs) assert.equal(get(p + '.bak-redline'), theirs[p], `${p}: backup is the original`);
assert.equal(data(OC).model, 'other/m');
assert.deepEqual(data(OC).instructions, ['mine.md']);
assert.ok(get(OC).includes('\r\n    "model"'), 'their indent and line endings');
assert.deepEqual(data(OC).provider.peregrine.models.big.limit, { context: 65536, output: 16384 });
assert.equal(data(CP).lastUsedProvider, 'openrouter');
assert.equal(data(CM).providers.redline.models.small.contextWindow, 8192);
assert.deepEqual((await c.status()).fresh, ['opencode', 'cline', 'pi', 'copilot', 'crush', 'codex'], 'the launcher is no news');
assert.ok(!existsSync(at('.claude')) && !existsSync(at('.codex/config.toml')));

// Connecting twice writes nothing
const files = () => [OC, PI, CM, CP, CRUSH, COPILOT, '.codex/redline.config.toml', 'redline/bin/redline-claude.cmd'].map((p) => statSync(at(p)).mtimeMs);
const before = files();
await c.sync(); await c.connect('cline');
assert.deepEqual(files(), before);

// A changed setting and what the user tuned by hand both survive a sync
const tuned = data(OC); tuned.provider.peregrine.models.big.options = { temperature: 0.3 }; put(OC, JSON.stringify(tuned));
saveModelSettings('big', { context: 131072 });
await c.sync();
assert.equal(data(OC).provider.peregrine.models.big.limit.context, 131072);
assert.equal(data(OC).provider.peregrine.models.big.options.temperature, 0.3);
assert.match(get(CRUSH), /big .*--context-window 131072/);
assert.equal(get(CRUSH).match(/>>> redline >>>/g).length, 1);

// Disconnecting gives the file back byte for byte, and stays that way
await c.disconnect('pi'); await c.disconnect('crush'); await c.disconnect('cline');
await c.sync();
s = await state();
assert.ok(s.pi.off && !s.pi.connected && !mine(PI) && !mine(CRUSH) && !mine(CP));
assert.ok(!existsSync(at(CM)) && !existsSync(at(PI + '.bak-redline')), 'nothing of ours left');
assert.equal(data(SETTINGS).connect.harnesses.pi, false, 'remembered on disk');
assert.equal(data(SETTINGS).models.big.context, 131072, 'next to the model settings');
await c.connect('pi');
assert.ok((await state()).pi.connected && links.harnesses.pi);

// What the user changed in between stays when Redline goes
const p = data(PI); p.providers.third = { baseUrl: 'http://y/v1' }; put(PI, JSON.stringify(p, null, 2));
await c.disconnect('pi');
assert.deepEqual(Object.keys(data(PI).providers), ['other', 'third']);

// Guides: opt-in, kept current, kept while there's no model, gone on disconnect
await c.guides(true);
const moved = data(OC); moved.instructions = ['mine.md', 'C:/old/service/guides/coding.md']; put(OC, JSON.stringify(moved));
await c.sync();
assert.equal(data(OC).instructions.length, 2);
assert.ok(existsSync(data(OC).instructions[1]), 'an older install\'s path is replaced');

// The last model goes, and one comes back
for (const id of ['small', 'big']) rmSync(at(`redline/models/${id}`), { recursive: true });
const stale = data(OC); stale.small_model = 'peregrine/big'; put(OC, JSON.stringify(stale));
await c.sync();
assert.ok(!data(OC).provider.peregrine && !data(OC).small_model && data(OC).model === 'other/m' && (await state()).opencode.guides);
assert.ok(!existsSync(at('.codex/redline.config.toml')));
model('new');
await c.sync();
assert.ok(data(OC).provider.peregrine.models.new && existsSync(at('.codex/redline.config.toml')) && !(await state()).pi.connected);
await c.disconnect('opencode');
assert.deepEqual(data(OC), JSON.parse(theirs[OC]));

// Files Redline mustn't rewrite: each says why, and the rest carry on
const bad = { [OC]: '{\n  // mine\n  "model": "other/m"\n}', [PI]: '{ "providers": ', [CP]: '{"version":1,"providers":{"x":{"settings":{"provider":"x"},"updatedAt":"yesterday"}}}' };
for (const [f, text] of Object.entries(bad)) put(f, text);
for (const id of ['opencode', 'pi', 'cline']) await assert.rejects(c.connect(id), /changed nothing/);
saveModelSettings('new', { context: 32768 });
await c.sync();
s = await state();
for (const [f, text] of Object.entries(bad)) assert.equal(get(f), text, `${f} untouched`);
assert.ok(!existsSync(at(CM)), 'neither Cline file when one is bad');
assert.match(s.opencode.error, /comments/); assert.match(s.pi.error, /isn't valid JSON/); assert.match(s.cline.error, /"x"/);
assert.ok(s.copilot.connected && !s.copilot.error);
assert.equal(data(COPILOT).models.find((m) => m.id === 'new').maxContextWindowTokens, 32768);
put(OC, '{ "model": "other/m" }');
await c.sync();
assert.ok((await state()).opencode.connected, 'picked up again once the file is fixed');

// Someone else saves while Redline edits: their version is the one that gets changed
put('race.txt', 'a');
let n = 0;
edit(at('race.txt'), (t) => { if (n++ === 0) put('race.txt', 'b'); return t + '!'; });
assert.equal(get('race.txt'), 'b!');
assert.throws(() => edit(at('race.txt'), (t) => { put('race.txt', String(n++)); return t + '!'; }), /keeps changing/);
assert.ok(!readdirSync(home).some((f) => f.endsWith('-tmp')));

// The switch: off means new harnesses stay alone, what's connected stays current
c.change({ auto: false });
const vibe = '.vibe/config.d/redline.toml';
program('vibe', '@rem mistral-vibe');
links.harnesses.copilot = undefined; links.harnesses.vibe = undefined;
await new Promise((ok) => { const now = Date.now; Date.now = () => now() + 120_000; c.sync().then(() => { Date.now = now; ok(); }); }); // detection is cached
assert.ok((await state()).vibe.installed && !existsSync(at(vibe)) && (await state()).copilot.connected);
c.change({ auto: true });
await c.sync();
assert.ok(existsSync(at(vibe)));

// Everything out, and it stays out. A file by our name that Redline never wrote isn't ours to delete
put('Roaming/Block/goose/config/custom_providers/custom_redline.json', '{}');
put(CP, theirs[CP]);
const commented = put(PI, '{ "providers": {}, // mine\n}');
await c.disconnectAll(); // no complaint about a file it can't edit when there's nothing to take out
assert.equal(get(PI), commented);
await c.sync();
assert.ok(Object.values(await state()).every((h) => !h.connected && h.off));
for (const f of [CP, CRUSH, COPILOT]) assert.ok(!mine(f), f);
assert.ok(!existsSync(at(vibe)) && !existsSync(at('redline/bin/redline-claude.cmd')) && existsSync(at('Roaming/Block/goose/config/custom_providers/custom_redline.json')));
console.log('all checks pass');
