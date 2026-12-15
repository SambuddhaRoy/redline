// node service/connect.test.mjs: connecting harnesses, in a throwaway home folder with stand-ins for their programs
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

// Everything below this folder, set before any module works out its paths. A harness variable left over from the shell
// would point at real configs.
const home = mkdtempSync(join(tmpdir(), 'redline connect é-'));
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
program('claude', '@echo %REDLINE_MODEL% %*');
program('crush', '@echo crush version v1.0.0');
program('pi', '@node "%~dp0\\node_modules\\@earendil-works\\pi-coding-agent\\dist\\cli.js" %*');
program('goose', '@rem the database migration tool');

const c = await import('./connect.mjs');
const { saveModelSettings, links } = await import('./config.mjs');
const { edit, settle } = await import('./edit.mjs');
const state = async () => Object.fromEntries((await c.status()).harnesses.map((h) => [h.id, h]));
const later = () => { const now = Date.now; Date.now = () => now() + 120_000; return c.sync(); }; // detection is cached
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
await later();
assert.ok((await state()).vibe.installed && !existsSync(at(vibe)) && (await state()).copilot.connected);
c.change({ auto: true });
await c.sync();
assert.ok(existsSync(at(vibe)));

// Uninstalling takes everything out; a reinstall brings back what was connected, and only that
await c.disconnect('pi');
const had = Object.entries(await state()).filter(([, h]) => h.connected).map(([id]) => id);
await c.quit();
assert.ok(had.length > 2 && Object.values(await state()).every((h) => !h.connected));
await c.sync();
assert.deepEqual(Object.entries(await state()).filter(([, h]) => h.connected).map(([id]) => id), had);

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

// From here on, one case at a time: files as given, nothing remembered
async function fresh(seed, settings = {}) {
  for (const d of ['.config', '.pi', '.cline', '.copilot', 'redline/models']) rmSync(at(d), { recursive: true, force: true });
  for (const [f, text] of Object.entries(seed)) put(f, text);
  Object.assign(links, { auto: true, harnesses: {}, fresh: [], created: [], ...settings });
  model('a');
  await c.sync();
}
const ls = (p) => readdirSync(at(p)).sort();

// A default on one of our models survives a sync in every form OpenCode has, and goes with the provider
for (const def of ['peregrine/a', 'peregrine/a#high', { providerID: 'peregrine', model: 'a', variant: 'high' }]) {
  await fresh({ [OC]: JSON.stringify({ model: def, small_model: 'other/m' }) });
  assert.deepEqual(data(OC).model, def);
  await c.disconnect('opencode');
  assert.deepEqual(data(OC), { small_model: 'other/m' });
}
await fresh({ [OC]: '{ "model": "peregrine/gone#high" }' });
assert.ok(!data(OC).model);

// Guides of the user's own project aren't Redline's
await fresh({ [OC]: '{ "instructions": ["C:/work/service/guides/rest.md", "docs/service/guides/coding.md"] }' });
assert.ok(data(OC).instructions.length === 2 && !data(OC).skills && !(await state()).opencode.guides);

// {} comes back as {}; a config someone put in place of Redline's gets its backup, and stays on disconnect
await fresh({ [OC]: '{}' });
await c.disconnect('opencode');
assert.ok(get(OC) === '{}' && ls('.config/opencode').length === 1);
await fresh({});
assert.equal(ls('.config/opencode').length, 1);
const own = put(OC, '{"$schema":"https://opencode.ai/config.json"}');
await c.sync();
assert.equal(get(OC + '.bak-redline'), own);
await c.disconnect('opencode');
assert.equal(get(OC), own);

// Crush: the lines around the block stay apart, and a lost closing line costs none of theirs
await fresh({ [CRUSH]: 'provider add other' });
put(CRUSH, get(CRUSH) + 'model add other/x\n');
await c.disconnect('crush');
assert.equal(get(CRUSH), 'provider add other\nmodel add other/x\n');
await fresh({ [CRUSH]: 'provider add other\n' });
put(CRUSH, get(CRUSH).replace('# <<< redline <<<\n', '') + 'provider add third\n');
await c.sync();
saveModelSettings('a', { context: 32768 });
await c.sync();
assert.ok(get(CRUSH).match(/>>> redline >>>/g).length === 1 && /32768/.test(get(CRUSH)));
await c.disconnect('crush');
assert.equal(get(CRUSH), 'provider add other\nprovider add third\n');
const handmade = 'provider add redline --base-url "http://x/v1"\n';
await fresh({ [CRUSH]: handmade });
assert.ok(get(CRUSH) === handmade && /already adds/.test((await state()).crush.error));

// What was set by hand under our id stays
await fresh({ [PI]: JSON.stringify({ providers: { redline: { name: 'Mine', headers: { x: '1' }, models: [{ id: 'a', name: 'mine', samplingParams: { temperature: 0.2 } }] } } }),
  [COPILOT]: JSON.stringify({ providers: [{ name: 'redline', headers: { x: '1' } }], models: [{ id: 'a', provider: 'redline', name: 'mine' }] }) });
const byHand = data(PI).providers.redline;
assert.ok(byHand.name === 'Mine' && byHand.headers.x === '1' && byHand.models[0].name === 'mine' && byHand.models[0].samplingParams.temperature === 0.2 && byHand.models[0].contextWindow === 32768);
assert.ok(data(COPILOT).providers[0].headers.x === '1' && data(COPILOT).models[0].name === 'mine' && data(COPILOT).models[0].maxContextWindowTokens === 32768);

// A disconnect that can't be done yet keeps its reason, and is done as soon as it can
await fresh({ [OC]: '{}' });
const noted = get(OC);
put(OC, '// my note\n' + noted);
await assert.rejects(c.disconnect('opencode'), /comments/);
await c.sync();
s = (await state()).opencode;
assert.ok(s.connected && s.off && /comments/.test(s.error));
put(OC, noted);
await c.sync();
s = (await state()).opencode;
assert.ok(!s.connected && s.off && !s.error);
put(OC, noted); // an entry the user adds by hand afterwards is theirs
await c.sync();
assert.equal(get(OC), noted);

// Cline: what makes it see an empty file is never "connected"
const entry = (settings, at = '2026-12-01T10:00:00.000Z') => JSON.stringify({ version: 1, providers: { x: { settings: { provider: 'x', ...settings }, updatedAt: at } } });
for (const text of ['\uFEFF' + entry({}), entry({ apiKey: 5 }), entry({ reasoning: { effort: 'extreme' } }), entry({}, '2026-02-30T10:00:00Z'), entry({ auth: { expiresAt: 0 } })]) {
  await fresh({ [CP]: text });
  s = (await state()).cline;
  assert.ok(!s.connected && /Cline can't read/.test(s.error) && get(CP) === text && !existsSync(at(CM)), text);
}
await fresh({ [CP]: entry({ baseUrl: 'http://x/v1', unknown: 5 }) });
assert.ok((await state()).cline.connected);
put(CP, '\uFEFF' + get(CP));
assert.equal((await state()).cline.connected, false);

// A read-only file: no half-done edit, no stray copy, a readable reason
put(CP, entry({})); chmodSync(at(CP), 0o444); rmSync(at(CM)); rmSync(at(CP + '.bak-redline'));
await c.sync();
s = (await state()).cline;
assert.ok(!s.connected && /read-only/.test(s.error) && ls('.cline/data/settings').join() === 'providers.json', s.error);
chmodSync(at(CP), 0o666);

// With the switch off, an entry deleted by hand stays deleted; one waiting for a model still comes back
await fresh({});
links.auto = false;
put(OC, '{"model":"other/m"}');
rmSync(at('redline/models/a'), { recursive: true });
rmSync(at('.cline'), { recursive: true });
await c.sync();
model('a');
await c.sync();
s = await state();
assert.ok(!s.opencode.connected && !existsSync(at('.cline')) && s.pi.connected);

// Requests that make no sense
await assert.rejects(c.guides(true), /Connect OpenCode first/);
await assert.rejects(c.guides(undefined), /true or false/);
await assert.rejects(c.connect('goose'), /isn't installed/);
assert.throws(() => saveModelSettings('a', { context: 'abc' }), /whole number/);
put('bin/hermes.exe', ''); mkdirSync(at('Local/hermes'), { recursive: true });
links.auto = true;
await later();
assert.match((await state()).hermes.error, /64K of context/);

// Line endings someone else's program changed, and a symlinked config (Windows may not allow one)
const lf = put('h.yaml.bak-redline', 'a: 1\nb: 2\n');
put('h.yaml', 'a: 1\r\nb: 2\r\n');
settle(at('h.yaml'));
assert.ok(get('h.yaml') === lf && !existsSync(at('h.yaml.bak-redline')));
await fresh({ 'dot/pi.json': theirs[PI] });
await c.disconnect('pi');
try { symlinkSync(at('dot/pi.json'), at(PI)); } catch (e) { assert.equal(e.code, 'EPERM'); }
if (existsSync(at(PI))) {
  await c.connect('pi');
  assert.ok(get('dot/pi.json') !== theirs[PI]);
  await c.disconnect('pi');
  assert.ok(get('dot/pi.json') === theirs[PI] && ls('dot').length === 1);
}

// The Claude Code command works as copied in cmd and in PowerShell, from a home folder with a space in it
const { command } = (await state()).claude;
for (const [shell, args] of [[process.env.ComSpec, ['/d', '/s', '/c', `"${command} -p "hi there""`]],
  [`${process.env.SystemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`, ['-NoProfile', '-Command', `${command} -p 'hi there'`]]]) {
  const r = spawnSync(shell, args, { encoding: 'utf8', windowsVerbatimArguments: shell === process.env.ComSpec });
  assert.match(r.stdout, /^a --model "a" -p "hi there"/, shell + r.stderr);
}
console.log('all checks pass');
