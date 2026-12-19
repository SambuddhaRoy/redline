// node service/catalog.test.mjs  (needs the network): every pick still exists with the size we list, and fits the cards we say it does
import assert from 'node:assert/strict';
import { CATALOG, trtContext } from './catalog.mjs';
import { lacks, memoryPlan } from './basalt.mjs';
import { GiB } from './config.mjs';

const card = (gb) => ({ total_mib: gb * 1024 - 80 }); // drivers report a little under the round number
for (const c of CATALOG) {
  const info = async (repo) => {
    const r = await fetch(`https://huggingface.co/api/models/${repo}?blobs=true`);
    assert.ok(r.ok, `${repo}: ${r.status}`);
    const j = await r.json();
    assert.ok(!j.gated, `${repo} wants a login`);
    return { sizes: Object.fromEntries(j.siblings.map((s) => [s.rfilename, s.size])), license: j.cardData?.license_name ?? j.cardData?.license };
  };
  const { sizes, license } = await info(c.repo);
  if (c.engine === 'trt') {
    const weights = Object.entries(sizes).filter(([f]) => /^[^/]*\.safetensors$/.test(f)).reduce((n, [, s]) => n + s, 0);
    assert.equal(weights, c.bytes, c.repo);
    assert.ok(trtContext(c, card(16)) >= c.context, `${c.repo} doesn't fit 16 GB at its default context`);
  } else if (c.engine === 'basalt') assert.equal(sizes[c.file], c.bytes, c.repo);
  else {
    for (const f of c.files) {
      const all = f.file.includes('-00001-of-') ? Object.keys(sizes).filter((s) => s.startsWith(f.file.split('-00001-of-')[0])) : [f.file];
      assert.equal(all.reduce((n, s) => n + sizes[s], 0), f.bytes, `${c.repo} ${f.file}`);
    }
    if (c.draft) assert.ok((await info(c.draft.repo)).sizes[c.draft.file], `${c.draft.repo} ${c.draft.file}`);
  }
  console.log(c.engine.padEnd(5), c.size.padEnd(4), c.repo, '|', license, '|', c.license);
}
assert.equal(trtContext(CATALOG.find((c) => c.repo.includes('9B-NVFP4')), card(8)), 0);
const b = CATALOG.find((c) => c.engine === 'basalt'), rtx50 = (gb) => ({ ...card(gb), cc: 12 });
assert.equal(lacks(b, rtx50(16), 31.1 * GiB), null);
assert.match(lacks(b, rtx50(12), 64 * GiB), /16 GB/);
assert.match(lacks(b, rtx50(16), 16 * GiB), /system memory/);
assert.match(lacks(b, { ...card(24), cc: 8.9 }, 64 * GiB), /RTX 50/);
assert.match(lacks(b, null, 64 * GiB), /RTX 50/);
// measured: with 12.3 GB of the card and 14.1 GB of memory free, 64K ends in stopped answers; 14.8 and 15.6 is comfortable
const left = (card, ram, k) => memoryPlan(k * 1024, { free_mib: card * 1024 }, ram * GiB);
assert.equal(left(14.8, 15.6, 64)['ram-reserve-mib'], 3072);
assert.equal(left(12.3, 14.1, 16)['ram-reserve-mib'], 2048);
assert(left(12.3, 14.1, 64).short > 0 && left(12.3, 14.1, 64).short < 1.5);
assert(left(12.3, 14.1, 128).short > 0 && left(12.3, 10, 64).short > 3);
