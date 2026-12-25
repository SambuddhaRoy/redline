// The chat: conversations, kept in this window's own database on this PC, and the answer being written.
import { app, BASE } from './app.svelte.js';
import { events, wire } from './wire.js';

const blank = (model = null) => ({ id: crypto.randomUUID(), title: '', model, at: Date.now(), messages: [] });
export const chat = $state({
  list: [], // { id, title, model, at }, newest first
  open: blank(),
  busy: null, // { id, open, stop }: the conversation being answered. It goes on while you look at another screen or chat
  think: true,
  draft: { text: '', files: [], reading: 0 },
  error: '',
});

// Pictures make conversations big, so the list keeps only their titles and the messages have a store of their own
const db = new Promise((ok, fail) => {
  const r = indexedDB.open('chats', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('list', { keyPath: 'id' }); r.result.createObjectStore('messages'); };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => fail(r.error);
});
const store = async (mode, fn) => {
  const t = (await db).transaction(['list', 'messages'], mode), r = fn(t.objectStore('list'), t.objectStore('messages'));
  return new Promise((ok, fail) => { t.oncomplete = () => ok(r?.result); t.onabort = () => fail(t.error); });
};
const newest = (l) => l.sort((a, b) => b.at - a.at);
store('readonly', (l) => l.getAll()).then((l) => { chat.list = newest(l); }).catch(() => { chat.error = "Your earlier chats can't be opened."; });

async function save(c) {
  const { messages, ...head } = $state.snapshot(c);
  chat.list = newest([head, ...chat.list.filter((x) => x.id !== c.id)]);
  await store('readwrite', (l, m) => { l.put(head); return m.put(messages, c.id); })
    .catch((e) => { chat.error = `This chat isn't saved. ${e?.name === 'QuotaExceededError' ? 'The disk is full.' : e?.message ?? ''}`; });
}

export function start() { chat.open = blank(); }
export async function show(id) {
  if (chat.busy?.id === id) chat.open = chat.busy.open;
  else if (chat.open.id !== id) chat.open = { ...$state.snapshot(chat.list.find((c) => c.id === id)), messages: await store('readonly', (l, m) => m.get(id)) ?? [] };
}
export async function remove(id) {
  if (chat.busy?.id === id) await stop();
  await store('readwrite', (l, m) => { l.delete(id); m.delete(id); });
  chat.list = chat.list.filter((c) => c.id !== id);
  if (chat.open.id === id) start();
}
export async function stop() { chat.busy?.stop.abort(); await chat.busy?.over; }

/** Asks the open conversation's last question of model `m`, a library entry. */
export function answer(m, text, files) {
  if (chat.busy) return;
  const c = chat.open;
  if (text !== undefined) c.messages.push({ role: 'user', text, files });
  else while (c.messages.at(-1)?.role === 'assistant') c.messages.pop(); // once more
  c.title ||= (text || files?.[0]?.name || '').trim().split('\n')[0].slice(0, 80);
  Object.assign(c, { model: m.id, at: Date.now() });
  const body = { model: m.id, stream: true, messages: wire(c.messages, { sees: !!m.mmproj, hears: m.hears }), ...(!chat.think && { reasoning_effort: 'none' }) };
  c.messages.push({ role: 'assistant', text: '', think: '', model: m.id });
  const stop = new AbortController();
  chat.busy = { id: c.id, open: c, stop, over: run(c, c.messages.at(-1), body, stop.signal) };
}

async function run(c, a, body, signal) {
  let text = '', think = '', drawn = 0;
  const draw = () => { drawn = performance.now(); Object.assign(a, { text, think }); };
  try {
    await save(c); // the question stays, whatever happens next
    const r = await fetch(BASE + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
    if (!r.ok) throw new Error((await r.json().catch(() => null))?.error?.message ?? `The service answered ${r.status}.`);
    for await (const e of events(r.body)) {
      if (e.error) throw new Error(e.error.message ?? String(e.error));
      const d = e.choices?.[0];
      think += d?.delta?.reasoning_content ?? d?.delta?.reasoning ?? '';
      text += d?.delta?.content ?? '';
      if (d?.finish_reason === 'length') a.error = 'It ran out of room: the conversation fills the context window. A bigger one is under settings on the models screen.';
      if (performance.now() - drawn > 60) draw(); // fast models write 200 tokens a second
    }
    if (!text && !a.error) a.error = "It stopped without an answer.";
  } catch (e) {
    if (signal.aborted) a.stopped = true;
    else a.error = e instanceof TypeError ? (app.offline ? "The Redline service isn't answering." : 'The answer was cut off.') : e.message;
  } finally {
    draw();
    chat.busy = null;
    await save(c);
  }
}
