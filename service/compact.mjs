// Autocompact, as Claude Code does it: when a conversation nears the context window, the model summarizes the older
// part and Redline sends the summary plus the recent messages instead. Clients keep sending the full history, so each
// summary is remembered by a hash of the messages it replaced and swapped in again on every later request.
import { createHash } from 'node:crypto';

const LIMIT = 0.85; // compact once the prompt passes this share of the window; the rest is room for the answer
const KEEP = 0.25; // recent messages kept as they are, as a share of the window
const PROMPT = `Your context window is almost full, so this conversation is being compacted. Write a summary that lets you carry on the work without the messages above. Include:
1. Every request the user made, with their exact wording where it matters.
2. Decisions, constraints and preferences the user stated.
3. Files read or changed, with paths, and the code details still needed.
4. Errors hit and how they were fixed.
5. What is done, what is in progress, and the next step.
Reply with the summary only, in plain text. Don't call any tools.`;

// ponytail: in memory, so a service restart summarizes again once; persist to disk if that gets slow
const memory = new Map(); // model id -> [{ n, key, summary }], newest last

// Reasoning is left out of the key: the proxy trims it from older turns, so the same message arrives both ways.
const keyOf = (msgs) => createHash('sha1').update(JSON.stringify(msgs, (k, v) => (k === 'reasoning_content' || k === 'reasoning' ? undefined : v))).digest('hex');
// A picture is a megabyte of base64 and a few hundred tokens (100 for a video frame, 1,300 for a big one on Qwen),
// so for counting it stands in as 1,600 characters, or 400 tokens where the engine counted the words.
// ponytail: a long recording counts as one picture too; count its seconds if people send hours of sound
const bare = (v) => JSON.stringify(v, (k, x) => ((k === 'url' || k === 'data') && typeof x === 'string' && x.length > 1600 ? 'x'.repeat(1600) : x));
const pictures = (msgs) => msgs.flatMap((m) => (Array.isArray(m?.content) ? m.content : [])).filter((p) => /image|video|audio/.test(p?.type)).length;
const systems = (msgs) => { let i = 0; while (msgs[i]?.role === 'system' || msgs[i]?.role === 'developer') i++; return i; };
const text = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => p.text ?? `[${p.type}]`).join('\n') : '');

/** Swaps in the longest remembered summary whose messages this request starts with. */
function applyMemory(id, msgs) {
  const best = (memory.get(id) ?? []).filter((c) => c.n < msgs.length).sort((a, b) => b.n - a.n)
    .find((c) => keyOf(msgs.slice(0, c.n)) === c.key);
  if (!best) return { msgs, from: 0 };
  const s = systems(msgs);
  return { msgs: [...msgs.slice(0, s), best.summary, ...msgs.slice(best.n)], from: best.n };
}

/** Where the kept tail starts: about KEEP of the window back, moved forward to a user or assistant message,
 *  so tool results stay with the call that asked for them. */
export function cutPoint(msgs, tokensPerChar, budget) {
  const s = systems(msgs);
  let i = msgs.length, kept = 0;
  while (i > s + 1 && kept < budget) kept += bare(msgs[--i]).length * tokensPerChar;
  while (i < msgs.length - 1 && !['user', 'assistant'].includes(msgs[i].role)) i++;
  return i > s ? i : -1;
}

/** Shortens long tool output and drops images, for when the part to summarize doesn't fit the window either. */
const shrink = (msgs) => msgs.map((m) => {
  const t = text(m.content);
  if (typeof m.content === 'string' && t.length <= 6000) return m;
  return { ...m, content: t.length > 6000 ? `${t.slice(0, 3000)}\n[... ${t.length - 6000} characters cut ...]\n${t.slice(-3000)}` : t };
});

/**
 * Compacts b.messages in place when they near the window. `post(path, body)` calls llama-server and returns
 * { status, json }. Returns a line for the log when it compacted, else null.
 */
export async function compact(b, ctx, post) {
  if (!Array.isArray(b.messages) || !ctx) return null;
  const sent = b.messages;
  const { msgs, from } = applyMemory(b.model, sent);
  b.messages = msgs;
  const prompt = (await post('/apply-template', { messages: msgs, tools: b.tools })).json?.prompt;
  // TensorRT-LLM can't count for us. Code and JSON run 3 to 4 characters a token; 3 compacts a little early, never late.
  const tokens = prompt !== undefined ? ((await post('/tokenize', { content: prompt })).json?.tokens?.length ?? 0) + 400 * pictures(msgs)
    : Buffer.byteLength(bare({ messages: msgs, tools: b.tools })) / 3; // bytes: a Chinese character is 3 and about half a token
  if (tokens < ctx * LIMIT) return null;

  const s = systems(msgs);
  const cut = cutPoint(msgs, tokens / bare(msgs).length, ctx * KEEP);
  if (cut < 0) return null; // ponytail: one huge recent message can't be split; llama-server refuses it as before
  const head = msgs.slice(s, cut), tail = msgs.slice(cut);
  // Same system prompt, tools and messages as the request, so llama-server reuses its cache and only reads the
  // instruction. If that doesn't fit, try again with long tool output shortened.
  const ask = (h) => post('/v1/chat/completions', { ...b, stream: false, max_tokens: 8192, response_format: undefined, tool_choice: 'none',
    messages: [...msgs.slice(0, s), ...h, { role: 'user', content: PROMPT }] });
  // Mid-task the model sometimes keeps going and writes a tool call as text (Qwen4: 1 run in 4), so check and retry.
  let r, summary;
  for (const h of [head, head, shrink(head)]) {
    r = await ask(h);
    summary = r.json?.choices?.[0]?.message?.content?.trim();
    if (r.status === 200 && summary?.length > 200 && !/<tool_call>|<function[=>]/.test(summary)) break;
    summary = null;
  }
  if (!summary) return `compaction failed (${r.status}): ${JSON.stringify(r.json?.error ?? r.json?.choices?.[0]?.message ?? r.json).slice(0, 200)}`;

  const lastUser = msgs.findLastIndex((m) => m.role === 'user');
  const message = { role: 'user', content: 'Earlier in this conversation, summarized because it outgrew the context window:\n\n'
    + summary + (lastUser >= s && lastUser < cut ? `\n\nThe request being worked on, verbatim:\n${text(msgs[lastUser].content)}` : '') };
  b.messages = [...msgs.slice(0, s), message, ...tail];
  const n = from ? from + cut - s - 1 : cut; // the same cut, counted in the messages the client sent
  memory.set(b.model, [...(memory.get(b.model) ?? []).slice(-9), { n, key: keyOf(sent.slice(0, n)), summary: message }]);
  return `compacted ${Math.round(tokens)} tokens: ${head.length} messages became a ${r.json.usage?.completion_tokens ?? '?'}-token summary`;
}

