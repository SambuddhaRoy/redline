// node app/src/lib/suggest.test.mjs
import assert from 'node:assert';
import { suggest } from './suggest.js';

const picks = (...fits) => ['2B', '4B', '9B', '15B', '25B', '35B'].map((size, i) => ({ size, engine: 'llama', bytes: [2, 4, 7, 9, 17, 27][i] * 2 ** 30, fit: fits[i] }));
const sizes = (p, free = 500) => suggest(p, free * 2 ** 30).map((x) => x.size).join(' ');
assert.equal(sizes(picks('gpu', 'gpu', 'gpu', 'gpu', 'partial', 'partial')), '9B 4B 35B'); // 16 GB card
assert.equal(sizes(picks('gpu', 'gpu', 'gpu', 'gpu', 'gpu', 'gpu')), '35B 25B 9B'); // 32 GB card
assert.equal(sizes(picks('ram', 'ram', 'ram', 'ram', 'too big', 'too big')), '2B 4B 9B'); // no card
assert.equal(sizes(picks('gpu', 'gpu', 'gpu', 'gpu', 'partial', 'partial'), 7), '4B 2B'); // little disk space
assert.equal(sizes(picks('gpu', 'gpu', 'gpu', 'gpu', 'partial', 'partial'), 1), '');
console.log('suggest: ok');
