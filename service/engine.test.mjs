// node service/engine.test.mjs: where a model's weights go on different PCs
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.REDLINE_HOME = mkdtempSync(join(tmpdir(), 'redline-'));
const { placement } = await import('./engine.mjs');
const { CATALOG } = await import('./catalog.mjs');

const run = (name, vram, ram, { context = 65536, extra = '', cc = 12, shared = false } = {}) => {
  const c = CATALOG.find((c) => c.name.startsWith(name) && c.engine === 'llama');
  const a = placement(c.files[0], c.tune, { context, extra }, { free_mib: vram * 1024, cc, shared }, ram * 1024);
  const get = (f) => (a.includes(f) ? a[a.indexOf(f) + 1] : null);
  return { n: +get('--n-cpu-moe'), cache: +get('--moe-cache-mib'), load: get('--load-mode'), keep: +get('--cache-ram') };
};
const { layers, base, per_64k } = CATALOG.find((c) => c.tune.moe).tune.moe;
for (const [vram, ram, context] of [[12.5, 17, 65536], [14.5, 20, 65536], [12.5, 24, 131072], [10.5, 24, 65536], [14.5, 24, 262144]]) {
  const p = run('Qwen4', vram, ram, { context });
  const sum = (a) => a.reduce((n, x) => n + x, 0), waiting = sum(layers.slice(0, p.n));
  assert.ok(p.n > 0 && p.cache >= waiting / 5, `${vram} GB, ${ram} GB, ${context}: ${JSON.stringify(p)}`);
  assert.ok(sum(layers.slice(p.n)) + p.cache + base + per_64k * context / 65536 <= vram * 1024 - 1536, 'leaves the desktop 1.5 GB of the card');
  assert.ok(waiting <= ram * 1024 - 7168, 'leaves system memory free');
  console.log(`${vram} GB card free, ${ram} GB memory free, ${context / 1024}K:`, p);
}
for (const [why, p] of Object.entries({ 'little memory': run('Qwen4', 12.5, 9), 'small card': run('Qwen4', 7, 24), 'big card': run('Qwen4', 30, 24),
  'AMD': run('Qwen4', 14, 24, { cc: 0 }), 'own layout': run('Qwen4', 12.5, 24, { extra: '--n-cpu-moe 20' }), 'another model': run('Inkling', 12.5, 24) }))
  assert.ok(!p.n && p.keep >= 1024, `${why}: ${JSON.stringify(p)}`);
assert.equal(run('Inkling', 12.5, 15.6).load, 'none');
assert.equal(run('Inkling', 12.5, 8).load, null); // would push the PC into paging
assert.equal(run('Inkling', 12.5, 15.6, { shared: true }).load, null); // a built-in card's memory is the PC's
assert.equal(run('LFM3', 14, 24).keep, 8192);
