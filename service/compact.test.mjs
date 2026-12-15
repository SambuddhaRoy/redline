// node service/compact.test.mjs: compaction against a fake llama-server (1 token per 4 characters, canned summary)
import assert from 'node:assert';
import { compact } from './compact.mjs';
let calls = [];
const post = async (path, body) => {
  calls.push(path);
  if (path === '/apply-template') return { status: 200, json: { prompt: JSON.stringify(body.messages) } };
  if (path === '/tokenize') return { status: 200, json: { tokens: new Array(Math.ceil(body.content.length / 4)) } };
  assert.equal(body.messages.at(-1).role, 'user'); assert.ok(body.messages.at(-1).content.includes('compacted'));
  return { status: 200, json: { choices: [{ message: { content: 'SUMMARY: user wants X; secret is 42. ' + 'Details. '.repeat(30) } }], usage: { completion_tokens: 12 } } };
};
const big = 'x'.repeat(4000); // ~1000 tokens
const convo = [{ role: 'system', content: 'sys' }, { role: 'user', content: 'Do the task. The secret is 42.' }];
for (let i = 0; i < 16; i++) convo.push({ role: 'assistant', content: '', reasoning_content: 'think', tool_calls: [{ id: 'c' + i, type: 'function', function: { name: 'read', arguments: '{}' } }] }, { role: 'tool', tool_call_id: 'c' + i, content: big });
const ctx = 16384;

let b = { model: 'm', messages: structuredClone(convo) };
assert.equal(await compact({ model: 'm', messages: convo.slice(0, 10) }, ctx, post), null, 'small stays as is');
calls = [];
const note = await compact(b, ctx, post);
console.log(note);
assert.ok(note.startsWith('compacted'));
assert.equal(b.messages[0].role, 'system');
assert.ok(b.messages[1].content.includes('SUMMARY') && b.messages[1].content.includes('The request being worked on, verbatim:\nDo the task'));
assert.equal(b.messages[2].role, 'assistant', 'tail starts at a tool call, not a tool result');
for (let i = 2; i < b.messages.length; i++) if (b.messages[i].role === 'tool') assert.ok(b.messages.slice(2, i).some((m) => m.tool_calls?.some((c) => c.id === b.messages[i].tool_call_id)), 'every tool result keeps its call');
console.log('kept', b.messages.length - 2, 'of', convo.length - 1, 'messages');

// Next turn: the client resends everything (reasoning trimmed) plus new messages; the summary is reused, no model call.
const next = structuredClone(convo).map((m) => { delete m.reasoning_content; return m; });
next.push({ role: 'assistant', content: 'done' }, { role: 'user', content: 'thanks' });
calls = []; b = { model: 'm', messages: next };
assert.equal(await compact(b, ctx, post), null);
assert.ok(!calls.includes('/v1/chat/completions'));
assert.ok(b.messages[1].content.includes('SUMMARY') && b.messages.at(-1).content === 'thanks');
console.log('reused summary; request is', b.messages.length, 'messages instead of', next.length);

// Keeps growing: a second compaction folds the first summary in and is keyed on the client's messages.
const later = structuredClone(next);
for (let i = 16; i < 40; i++) later.push({ role: 'assistant', content: '', tool_calls: [{ id: 'c' + i, type: 'function', function: { name: 'read', arguments: '{}' } }] }, { role: 'tool', tool_call_id: 'c' + i, content: big });
b = { model: 'm', messages: later }; calls = [];
console.log(await compact(b, ctx, post));
b = { model: 'm', messages: [...structuredClone(later), { role: 'user', content: 'more' }] }; calls = [];
assert.equal(await compact(b, ctx, post), null); assert.ok(!calls.includes('/v1/chat/completions'));
console.log('second summary reused; all checks pass');
