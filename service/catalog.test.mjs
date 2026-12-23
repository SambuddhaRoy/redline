// node service/catalog.test.mjs  (needs the network): every pick still exists with the size we list, and fits the cards we say it does
import assert from 'node:assert/strict';
import { CATALOG, entryFor, trtContext } from './catalog.mjs';
import { lacks, memoryPlan } from './basalt.mjs';
import { bestQuant, modelId } from './hub.mjs';
import { GiB } from './config.mjs';

const card = (gb) => ({ total_mib: gb * 1024 - 80 }); // drivers report a little under the round number
await Promise.all(CATALOG.map(async (c) => {
  const info = async (repo) => {
    const r = await fetch(`https://huggingface.co/api/models/${repo}?blobs=true`);
    assert.ok(r.ok, `${repo}: ${r.status}`);
    const j = await r.json();
    assert.ok(!j.gated, `${repo} wants a login`);
    return { sizes: Object.fromEntries(j.siblings.map((s) => [s.rfilename, s.size])), license: j.cardData?.license_name ?? j.cardData?.license };
  };
  if (c.engine === 'basalt') {
    for (const f of c.files) {
      const { sizes, license } = await info(f.repo);
      assert.equal(sizes[f.file], f.bytes, f.file);
      assert.equal(entryFor(f), c, f.file); // Gemma's three share a repo
      console.log(c.engine, c.size.padEnd(4), f.file, '|', license, '|', c.license);
    }
    return;
  }
  const { sizes, license } = await info(c.repo);
  if (c.engine === 'trt') {
    const weights = Object.entries(sizes).filter(([f]) => /^[^/]*\.safetensors$/.test(f)).reduce((n, [, s]) => n + s, 0);
    assert.equal(weights, c.bytes, c.repo);
    assert.ok(trtContext(c, card(16)) >= c.context, `${c.repo} doesn't fit 16 GB at its default context`);
  } else {
    for (const f of c.files) {
      const all = f.file.includes('-00001-of-') ? Object.keys(sizes).filter((s) => s.startsWith(f.file.split('-00001-of-')[0])) : [f.file];
      assert.equal(all.reduce((n, s) => n + sizes[s], 0), f.bytes, `${c.repo} ${f.file}`);
    }
    if (c.draft) assert.ok((await info(c.draft.repo)).sizes[c.draft.file], `${c.draft.repo} ${c.draft.file}`);
  }
  console.log(c.engine.padEnd(5), c.size.padEnd(4), c.repo, '|', license, '|', c.license);
}));
assert.equal(trtContext(CATALOG.find((c) => c.repo.includes('9B-NVFP4')), card(8)), 0);
const b = CATALOG.find((c) => c.engine === 'basalt' && c.name.startsWith('Inkling')).files[0], rtx50 = (gb) => ({ ...card(gb), cc: 12 });
assert.equal(lacks(b, rtx50(16), 31.1 * GiB), null);
assert.match(lacks(b, rtx50(12), 64 * GiB), /16 GB/);
assert.match(lacks(b, rtx50(16), 16 * GiB), /system memory/);
assert.match(lacks(b, { ...card(24), cc: 8.9 }, 64 * GiB), /RTX 50/);
assert.match(lacks(b, null, 64 * GiB), /RTX 50/);
// measured: with 12.3 GB of the card and 14.1 GB of memory free, 64K ends in stopped answers; 14.8 and 15.6 is comfortable
const left = (card, ram, k) => memoryPlan(b, k * 1024, { free_mib: card * 1024 }, ram * GiB);
assert.equal(left(14.8, 15.6, 64)['ram-reserve-mib'], 3072);
assert.equal(left(12.3, 14.1, 16)['ram-reserve-mib'], 2048);
assert(left(12.3, 14.1, 64).short > 0 && left(12.3, 14.1, 64).short < 1.5);
assert(left(12.3, 14.1, 128).short > 0 && left(12.3, 10, 64).short > 3);
// a model that must fit the card, one Basalt sizes itself, and one from the search without an entry
const now = (f, card, ram) => memoryPlan(f, 65536, { free_mib: card * 1024 }, ram * GiB);
const muse = CATALOG.find((c) => c.name.startsWith('Muse')).files[1]; // measured: 12.3 free is too little with its drafter
assert.deepEqual([now(muse, 14, 20).spec, now(muse, 12.3, 20).spec, now(muse, 10, 20).of], [16, 0, 'card']);
assert.equal(now(undefined, 12, 20).short, undefined);
assert.equal(now({}, 12, 3).of, 'memory');
assert.equal(modelId(b.file, entryFor(b)), 'inkling-2-mini-basalt'); // 1.1 saved it under this name

// trending: which file to take
const q = (quant, gb, fit) => ({ quant, bytes: gb * GiB, fit });
const best = (name, params, list, own) => bestQuant(list, params * 1e9, { name, own })?.quant;
assert.equal(best('X-9B', 9, [q('Q4_K_M', 5, 'gpu'), q('Q8_0', 9, 'gpu'), q('BF16', 17, 'partial')]), 'Q8_0');
assert.equal(best('X-30B-A3B', 30, [q('IQ2_XXS', 9, 'gpu'), q('Q4_0', 17, 'partial'), q('Q6_K', 24, 'partial')]), 'Q4_0'); // sparse: good and partly in memory
assert.equal(best('X-27B', 27, [q('IQ3_XXS', 11, 'gpu'), q('Q4_K_M', 16, 'partial')]), 'IQ3_XXS'); // dense: on the card
assert.equal(best('X-27B', 27, [q('PTQ1_S', 5, 'gpu')]), undefined);
assert.equal(best('X-27B', 27, [q('PTQ1_S', 5, 'gpu')], true), 'PTQ1_S'); // its maker built it that small
assert.equal(best('X-700B-A20B', 700, [q('Q2_K', 219, 'too big')]), undefined);
console.log('ok');
