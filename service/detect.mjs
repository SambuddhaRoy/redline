// Finds installed programs without running them: PATH, the folders installers use, Start menu and editor extensions.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, readdir, realpath } from 'node:fs/promises';
import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';

const env = process.env, home = homedir();
const APPDATA = env.APPDATA ?? join(home, 'AppData', 'Roaming'), LOCAL = env.LOCALAPPDATA ?? join(home, 'AppData', 'Local');
let programs = new Map(); // 'pi.cmd' -> full path, the first on PATH winning
let shortcuts = [], extensions = [];

// The service can run for weeks, so its own PATH misses what was installed since; the registry has today's.
// A redirected home (the tests) has nothing to do with this user's registry.
const registryPath = async (key) => (homedir() !== userInfo().homedir ? '' : new Promise((ok) => {
  execFile('reg', ['query', key, '/v', 'Path'], { windowsHide: true, timeout: 5000 }, (e, out) =>
    ok((out ?? '').match(/REG_(?:EXPAND_)?SZ\s+(.*)/)?.[1].replace(/%([^%]+)%/g, (m, v) => env[v] ?? m) ?? ''));
}));

/** Looks around again; everything below answers from what this found. */
export async function look() {
  const ls = (dir, opts) => readdir(dir, opts).catch(() => []);
  const paths = [env.PATH, await registryPath('HKCU\\Environment'), await registryPath('HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment')];
  const dirs = [...new Set([...paths.join(';').split(';').map((d) => d.trim().replace(/^"|"$/g, '')).filter(Boolean),
    join(APPDATA, 'npm'), join(home, '.local', 'bin'), join(home, '.opencode', 'bin'), join(home, '.claude', 'local'), join(home, '.bun', 'bin'),
    join(home, 'scoop', 'shims'), join(LOCAL, 'Microsoft', 'WinGet', 'Links'), join(LOCAL, 'pnpm'), join(LOCAL, 'hermes', 'bin')])];
  const found = new Map();
  for (const [i, files] of (await Promise.all(dirs.map((d) => ls(d)))).entries()) {
    for (const f of files) if (/\.(exe|cmd|bat)$/i.test(f) && !found.has(f.toLowerCase())) found.set(f.toLowerCase(), join(dirs[i], f));
  }
  programs = found;
  shortcuts = (await Promise.all([APPDATA, env.ProgramData].filter(Boolean)
    .map((d) => ls(join(d, 'Microsoft', 'Windows', 'Start Menu', 'Programs'), { recursive: true })))).flat().map((f) => f.split(/[\\/]/).pop());
  extensions = (await Promise.all(['.vscode', '.vscode-insiders', '.cursor', '.windsurf'].map((d) => ls(join(home, d, 'extensions'))))).flat();
}

export const program = (name) => ['exe', 'cmd', 'bat'].map((x) => programs.get(`${name}.${x}`)).find(Boolean) ?? null;
/** A desktop app's Start menu entry. */
export const app = (name) => shortcuts.some((f) => f.toLowerCase().startsWith(name) && f.endsWith('.lnk'));
export const extension = (id) => extensions.some((d) => d.toLowerCase().startsWith(id + '-'));

/** A command whose name other programs use too: it counts when it comes from the right package (npm and scoop shims
 *  name it, winget's links point into it) or when one of the harness's own folders exists. */
export async function genuine(name, pkg, ...folders) {
  const file = program(name);
  if (!file) return false;
  if (folders.some((f) => existsSync(f)) || pkg.test(await realpath(file).catch(() => file))) return true;
  return pkg.test(await readFile(file.replace(/exe$/i, 'shim'), 'utf8').catch(() => '')); // a .cmd is its own shim
}
