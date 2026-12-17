// The Windows uninstaller runs this. It takes Redline out of every agent's config, and with "all" (the "delete the
// application data" box) it removes Basalt and TensorRT's Linux environment too. Models and settings stay in ~/.redline.
import * as basalt from './basalt.mjs';
import { PORT } from './config.mjs';
import { quit } from './connect.mjs';
import { uninstall } from './trt.mjs';

const all = process.argv[2] === 'all';
// a running service would connect them again, so it does the work itself and exits
const r = await fetch(`http://127.0.0.1:${PORT}/api/uninstall`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ all }) }).catch(() => null);
if (!r?.ok) {
  await quit().catch((e) => console.log(e.message));
  if (all) { await uninstall(); await basalt.uninstall(); }
}
process.exit(0);
