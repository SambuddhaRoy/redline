import { specs } from './facts.js';
import { $, table } from './page.js';

$('sheet-specs').append(table(['Model size', 'Card memory', 'System memory', 'Disk'], specs.map((s) => [s.size, s.card, s.ram, s.disk])));

// The buttons point at GitHub's release page. Once GitHub says which files are newest, they download those.
try {
  const r = await fetch('https://api.github.com/repos/SambuddhaRoy/redline/releases?per_page=20');
  if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
  const releases = (await r.json()).filter((x) => !x.draft && !x.prerelease);
  for (const [id, ending, needs] of [['exe', '-setup.exe', 'Windows 11, 64-bit'], ['apk', '.apk', 'Android 11 or newer']]) {
    const [rel, file] = releases.map((x) => [x, x.assets.find((a) => a.name.endsWith(ending))]).find(([, f]) => f) ?? [];
    if (!file) { $(`${id}-about`).textContent = `${needs}. Comes with version 1.1`; $('soon').hidden = false; continue; }
    $(id).href = file.browser_download_url;
    $(`${id}-about`).textContent = `${rel.tag_name.replace(/^v/, 'Version ')}, ${Math.round(file.size / 1e6)} MB. ${needs}`;
  }
} catch (e) { console.warn(e); }
