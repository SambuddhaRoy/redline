// node src/lib/chat.test.mjs: what the engine gets, and how answers turn into HTML (the cleanup itself needs a browser)
import assert from 'node:assert';
import { html, lex } from './markdown.js';
import { events, wav, weight, wire } from './wire.js';

const show = (s) => lex(s).map((t) => html(t, (x) => x)).join('');
const tex = (s) => [...show(s).matchAll(/<annotation encoding="application\/x-tex">([^]*?)<\/annotation>/g)].map((m) => m[1]);
for (const [src, want] of [
  ['Mass is $E=mc^2$ here', ['E=mc^2']], ['\\(a_1\\) and \\[b^2\\]', ['a_1', 'b^2']], ['$$\n\\int_0^1 x\\,dx\n$$', ['\\int_0^1 x\\,dx']],
  ['text\n\\[\nx\n\\]\nmore', ['x']], ['- item $$y$$ in a list', ['y']], ['| a |\n|---|\n| $z_1$ |', ['z_1']], ['$x$, $y$', ['x', 'y']],
  ['\\begin{align}a&=b\\end{align}', ['\\begin{align}a&amp;=b\\end{align}']], ['$a_1 * b * c_2$', ['a_1 * b * c_2']], ['cost is $\\$5$', ['\\$5']],
  ['It costs $5 to $10, or $3-$4.', []], ['`$x$` and\n```\n$$y$$\n```', []], ['US$ and A$', []], ['$', []], ['$$ open', []],
]) assert.deepEqual(tex(src), want, src);
assert.ok(show('$\\frac{1$').includes('katex-error'), 'broken LaTeX shows as text');
assert.ok(show('```js\nconst a = "<b>";\n```').includes('hljs-keyword'));
assert.ok(!show('```x\n<img src=x>\n```').includes('<img'));
assert.ok(!show('![a](https://evil.example/?q=secret)').includes('<img'));
assert.ok(show('- [x] done').includes('☑'));

const all = { sees: true, hears: true }, none = { sees: false, hears: false };
const user = (text, ...files) => ({ role: 'user', text, files });
const doc = { name: 'a.txt', kind: 'text', text: 'hello' }, pic = { name: 'p.png', kind: 'image', images: [{ url: 'data:image/png;base64,AA' }] };
const clip = { name: 'v.mp4', kind: 'video', seconds: 65, images: [{ url: 'data:1', label: '0:01' }, { url: 'data:2', label: '0:30' }], audio: 'data:audio/wav;base64,BB' };
assert.deepEqual(wire([user('hi')], all), [{ role: 'user', content: 'hi' }]);
assert.equal(wire([user('sum up', doc)], none)[0].content, '<document name="a.txt">\nhello\n</document>\n\nsum up');
assert.deepEqual(wire([user('see', pic)], all)[0].content.map((p) => p.type), ['image_url', 'text']);
assert.ok(wire([user('see', pic)], none)[0].content.includes("can't see"));
assert.deepEqual(wire([user('', clip)], all)[0].content.map((p) => p.type), ['text', 'input_audio', 'text', 'text', 'image_url', 'text', 'image_url']);
assert.ok(!JSON.stringify(wire([user('', clip)], { sees: true, hears: false })).includes('audio'));
const failed = wire([user('one'), { role: 'assistant', text: '', error: 'x' }, user('two', pic), { role: 'assistant', text: 'ok' }], all);
assert.deepEqual(failed.map((m) => m.role), ['user', 'assistant']);

const enc = new TextEncoder().encode('data: {"a":"é"}\n\ndata: {"a":2}\n\ndata: [DONE]\n\n'), got = [];
for await (const e of events(new ReadableStream({ start(c) { for (const b of enc) c.enqueue(new Uint8Array([b])); c.close(); } }))) got.push(e.a);
assert.deepEqual(got, ['é', 2], 'characters cut between chunks');
assert.ok(Math.abs(weight({ text: Array.from({ length: 40000 }, (_, i) => 'line ' + i).join('\n') }) / 309143 - 1) < 0.25, 'numbers, as Gemma counts them');
const w = new DataView(wav([0, 1, -2], 16000));
assert.equal(w.byteLength, 50); assert.equal(w.getUint32(24, true), 16000); assert.equal(w.getInt16(46, true), 32767); assert.equal(w.getInt16(48, true), -32767);
console.log('all checks pass');
