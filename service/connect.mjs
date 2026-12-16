// Connects the coding harnesses on this PC to Redline by itself, keeps them current, and takes it all out again.
// What each harness needs is in harnesses.mjs; this decides when, and remembers what the user said no to.
import { links, modelSettings, saveLinks } from './config.mjs';
import { look } from './detect.mjs';
import { BASE_URL, harnesses } from './harnesses.mjs';
import { library } from './hub.mjs';

const installed = new Map(), errors = new Map(); // by harness id
let looked = 0, looking = null, queue = Promise.resolve(), waiting = null;

/** Which harnesses are here. Remembered for a minute, so the connect screen can ask as often as it likes. */
const detect = (maxAge = 60_000) => {
  if (Date.now() - looked < maxAge) return looking;
  looked = Date.now();
  return (looking = look().then(() => Promise.all(harnesses.map(async (h) => {
    let here = false;
    try { here = !!(await h.detect()); } catch { /* not found */ }
    installed.set(h.id, here);
  }))));
};
const connected = (h) => { try { return !!h.connected(); } catch { return false; } };
const locked = (job) => (queue = queue.catch(() => {}).then(job)); // one change to anyone's config at a time
const find = (id) => harnesses.find((h) => h.id === id) ?? (() => { throw new Error(`Redline doesn't know '${id}'.`); })();
const remember = (id, state) => saveLinks({ harnesses: { ...links.harnesses, [id]: state }, fresh: links.fresh.filter((x) => x !== id) });

const everyModel = () => library().map((m) => {
  const { context } = modelSettings(m.id);
  return { id: m.id, name: `${m.repo.split('/').pop().replace(/-GGUF$/i, '')} ${m.quant}`.replace(/[^\w .+-]/g, ''), context,
    // 16K cut long high-effort answers short (13K seen); a quarter of the window keeps room for the conversation,
    // since harnesses compact at context minus output
    output: Math.min(32768, Math.floor(context / 4)), vision: !!m.mmproj, tools: m.tools !== false };
}).sort((a, b) => b.tools - a.tools); // the first is what commands and Hermes start with, and agents need tool calls
const usable = (h, all) => all.filter((m) => m.context >= (h.min ?? 0));
const nothing = (h, all) => new Error(all.length ? `${h.name} needs a model with ${Math.round(h.min / 1000)}K of context or more. Raise it in settings.` : 'Download a model first.');

async function attempt(h, job) { // a harness that fails keeps its reason to itself
  try { await job(); errors.delete(h.id); } catch (e) { errors.set(h.id, e.message.split('\n')[0]); }
}

const join = async (h, list) => { remember(h.id, 'joining'); await h.connect(list); remember(h.id, true); };
const leave = async (h) => { remember(h.id, 'leaving'); await h.disconnect(); remember(h.id, false); };

/** Connects what's new and brings what's connected in step with the library and its settings. */
export const sync = () => (waiting ??= locked(async () => {
  waiting = null;
  await detect(30_000);
  const all = everyModel();
  for (const h of harnesses) {
    await attempt(h, async () => {
      const on = connected(h), said = links.harnesses[h.id];
      if (said === false) return;
      if (said === 'leaving') return leave(h);
      if (!on && !(installed.get(h.id) && (links.auto || said === 'joining'))) return; // without auto, an entry deleted by hand stays deleted
      const list = usable(h, all);
      if (!list.length) { // the last model is gone: so is the entry, until there's a model again
        if (on) { await h.disconnect(true); remember(h.id, 'joining'); }
        if (all.length) throw nothing(h, all);
        return;
      }
      if (!on && !list.some((m) => m.tools)) return;
      await h.connect(list);
      if (said !== true) saveLinks({ harnesses: { ...links.harnesses, [h.id]: true }, fresh: said || on || h.quiet ? links.fresh : [...links.fresh, h.id] });
    });
  }
}));

/** For callers that don't wait: after a download, a deletion or a settings change. */
export const resync = () => { sync().catch((e) => console.log(`  connect: ${e.message}`)); };
/** After installing an agent: look again now. */
export const rescan = () => { looked = 0; resync(); };

export async function status() {
  await detect();
  const all = everyModel();
  return { url: BASE_URL, auto: links.auto, fresh: links.fresh, harnesses: harnesses.map((h) => {
    const list = usable(h, all);
    return { id: h.id, name: h.name, what: h.what, installed: installed.get(h.id), connected: connected(h), off: [false, 'leaving'].includes(links.harnesses[h.id]),
      error: errors.get(h.id) ?? null, ...(h.command && list.length && { command: h.command(list) }), ...(h.guides && { guides: h.guides() }) };
  }) };
}

export const connect = (id) => locked(async () => {
  const h = find(id), all = everyModel(), list = usable(h, all);
  await detect();
  if (!installed.get(id) && !connected(h)) throw new Error(`${h.name} isn't installed on this PC.`);
  if (!list.length) throw nothing(h, all);
  await attempt(h, () => join(h, list));
  if (errors.has(id)) throw new Error(errors.get(id));
});

const disconnectOne = (h) => attempt(h, () => leave(h));
export const disconnect = (id) => locked(async () => {
  await disconnectOne(find(id));
  if (errors.has(id)) throw new Error(errors.get(id));
});

/** Takes Redline out of everything, installed or not, and leaves it out. */
export const disconnectAll = () => locked(async () => {
  for (const h of harnesses) await disconnectOne(h);
  const left = harnesses.filter((h) => errors.has(h.id));
  if (left.length) throw new Error(left.map((h) => `${h.name}: ${errors.get(h.id)}`).join('\n'));
});

/** For the uninstaller: out of everything, but what the user turned on and off stays remembered for a reinstall. */
export const quit = async () => {
  const before = Object.fromEntries(Object.entries(links.harnesses).map(([id, v]) => [id, v === true ? 'joining' : v]));
  try { await disconnectAll(); } finally { saveLinks({ harnesses: before }); }
};

/** auto: connect by itself or not; seen: the user has read which ones it connected. */
export function change({ auto, seen }) {
  saveLinks({ ...(typeof auto === 'boolean' && { auto }), ...(seen && { fresh: [] }) });
  if (auto) resync();
}

export const guides = (on) => locked(() => {
  const h = find('opencode');
  if (typeof on !== 'boolean') throw new Error('guides must be true or false.');
  if (on && !connected(h)) throw new Error('Connect OpenCode first.');
  h.setGuides(on);
});

/** Now, and every few minutes: a harness installed later gets picked up. */
export function start() {
  resync();
  setInterval(resync, 5 * 60_000);
}
