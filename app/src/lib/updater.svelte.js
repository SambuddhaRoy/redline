// Updates come from GitHub Releases, signed with Redline's key. The app downloads them in the background and
// installs once Redline is idle with this window closed (src-tauri/src/lib.rs); the button in the top bar installs now.
import { inApp, shell } from './app.svelte.js';

export const update = $state({ version: null, installing: false, error: '' });

export async function watchUpdates() {
  if (!inApp) return;
  const { listen } = await import('@tauri-apps/api/event');
  listen('update-ready', (e) => (update.version = e.payload));
  update.version ??= await shell('update_version');
}

export async function installUpdate() {
  update.installing = true;
  update.error = '';
  try {
    await shell('install_update'); // Redline closes here and the installer starts it again
  } catch (e) {
    update.error = String(e);
    update.installing = false;
  }
}
