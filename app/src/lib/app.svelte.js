// App state and the client for the Redline service (service/redline.mjs on 127.0.0.1:47800).
export const BASE = import.meta.env.VITE_API ?? 'http://127.0.0.1:47800'; // VITE_API: a test service
export const inApp = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
const stored = (k, otherwise) => { try { return localStorage.getItem(k) ?? otherwise; } catch { return otherwise; } };
const store = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

export const app = $state({
  screen: 'models', // models | chat | agents | phone | settings
  welcome: stored('welcome', 'new'), // the introduction: 'new' before the first start, '0' to '5' the step it's on, 'done'
  theme: stored('theme', 'system'),
  status: null, // GET /api/status, every 1.5 s
  offline: false,
  library: null, // GET /api/library
  picks: null, // GET /api/catalog
  trending: null, // GET /api/trending, when the list is opened
  error: '', // why the last click did nothing
});

export async function api(path, method = 'GET', body) {
  const r = await fetch(BASE + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) })
    .catch(() => { throw new Error("The Redline service isn't answering."); });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error ?? `The service answered ${r.status}.`);
  return j;
}

/** Runs what a click asked for; what goes wrong shows above the status strip. */
export async function act(fn) {
  app.error = '';
  try { await fn(); } catch (e) { app.error = e.message ?? String(e); } // Tauri commands throw strings
  await tick();
}
export const refresh = () => Promise.all([
  api('/api/library').then((l) => { app.library = l; }),
  api('/api/catalog').then((c) => { app.picks = c; }), // on its own: asking WSL for its version can take seconds
]).catch(() => {}); // offline, which tick() notices
export const download = (m) => act(() => api('/api/downloads', 'POST', { repo: m.repo, file: m.file }));
export const load = (id) => act(() => api('/api/load', 'POST', { id }));
export const unload = () => act(() => api('/api/unload', 'POST'));

/** Tauri command, or null in a plain browser (UI work on `npm run dev`). */
export async function shell(cmd, args) {
  if (!inApp) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke(cmd, args);
}
/** For <a onclick>: the webview ignores links to new windows, so the shell opens them in the browser. */
export function open(e) {
  e.preventDefault();
  visit(e.currentTarget.href);
}
export function visit(url) {
  if (inApp) act(() => shell('open_url', { url })); else window.open(url);
}

export function setTheme(t) {
  app.theme = t;
  document.documentElement.dataset.theme = t;
  store('theme', t);
}
export function setWelcome(step) {
  app.welcome = String(step);
  store('welcome', app.welcome);
}

async function tick() {
  try {
    app.status = await api('/api/status');
    app.offline = false;
  } catch {
    app.offline = true;
  }
}
export async function poll() {
  for (;;) {
    if (!document.hidden) await tick(); // each one starts nvidia-smi
    await new Promise((r) => setTimeout(r, 1500));
  }
}

export const gb = (b) => (b < 2 ** 30 ? `${Math.round(b / 2 ** 20)} MB` : `${(b / 2 ** 30).toFixed(1)} GB`);
export const nameOf = (m) => m.repo.split('/').pop().replace(/-GGUF$/i, '');
export const fitText = { gpu: 'fits on the card', partial: 'partly in system memory', ram: 'runs from system memory, slow', 'too big': 'too big for this PC' };
