// App state and the client for the Redline service (service/redline.mjs on 127.0.0.1:47800).
const BASE = import.meta.env.VITE_API ?? 'http://127.0.0.1:47800'; // VITE_API: a test service
export const inApp = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export const app = $state({
  screen: 'models', // models | settings | connect
  theme: (() => { try { return localStorage.getItem('theme') || 'system'; } catch { return 'system'; } })(),
  status: null, // GET /api/status, every 1.5 s
  offline: false,
  settingsFor: null, // model id the settings screen opens on
});

export async function api(path, method = 'GET', body) {
  const r = await fetch(BASE + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error ?? j.error?.message ?? `The service answered ${r.status}.`);
  return j;
}

/** Tauri command, or null in a plain browser (UI work on `npm run dev`). */
export async function shell(cmd, args) {
  if (!inApp) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke(cmd, args);
}

export function setTheme(t) {
  app.theme = t;
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('theme', t); } catch {}
}

export function poll() {
  const tick = async () => {
    try {
      app.status = await api('/api/status');
      app.offline = false;
    } catch {
      app.offline = true;
    }
  };
  tick();
  setInterval(tick, 1500);
}

export const gb = (b) => `${(b / 2 ** 30).toFixed(1)} GB`;
export const fitText = { gpu: 'fits on the GPU', partial: 'part in system RAM, slower', 'too big': 'too big for this card' };
export const nameOf = (m) => m.repo.split('/').pop().replace(/-GGUF$/i, '');
