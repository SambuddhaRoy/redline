// Phone bridge: lets the phone app drive coding harnesses (OpenCode, Hermes Agent, anything that speaks the Agent
// Client Protocol) running on this PC. Part of the Redline service; startPhone() opens it.
//
// The bridge is a pipe, not an ACP client. Each agent is one harness process (`opencode acp`, `hermes acp`);
// the phone writes JSON-RPC lines to its stdin and reads its stdout as server-sent events. Both directions are
// logged with a sequence number, so a phone that reconnects (or a second phone) replays the whole conversation.
//
// Auth: a pairing code saved in ~/.redline-remote.json, sent as "Authorization: Bearer <code>".
// Discovery: phones broadcast "redline?" to UDP 47820; the reply carries the PC's name and addresses, never the code.
// ponytail: plain HTTP on the LAN; off it, reach the PC over Tailscale (WireGuard) rather than opening the port.
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, hostname, networkInterfaces } from 'node:os';
import { basename, dirname, join, parse, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { program } from './detect.mjs';

const CONFIG = join(homedir(), '.redline-remote.json');
const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I/L: it gets typed on a phone

const defaults = {
  port: 47820,
  harnesses: {
    opencode: { name: 'OpenCode', command: ['opencode', 'acp'] },
    hermes: { name: 'Hermes Agent', command: ['hermes', 'acp'] },
    // e.g. claude: { name: 'Claude Code', command: ['npx', '-y', '@zed-industries/claude-code-acp'] }
  },
  projects: [], // extra folders to offer; git repos in your home folder are found on their own
};
const saved = existsSync(CONFIG) ? JSON.parse(readFileSync(CONFIG, 'utf8')) : {};
const cfg = { recent: [], ...defaults, ...saved, harnesses: { ...defaults.harnesses, ...saved.harnesses } };
if (process.env.REDLINE_REMOTE_PORT) cfg.port = Number(process.env.REDLINE_REMOTE_PORT);
const DISCOVERY = 47820; // fixed, so a phone knows where to ask even when the HTTP port moves
const save = () => writeFileSync(CONFIG, JSON.stringify({ ...saved, code: cfg.code, recent: cfg.recent }, null, 2));
if (!cfg.code) {
  cfg.code = Array.from(randomBytes(10), (b) => ABC[b % ABC.length]).join('');
  save();
}

function which(cmd) {
  try {
    const out = execFileSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const lines = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    // npm puts an extensionless sh shim first on Windows; only .exe/.cmd/.bat can be spawned there
    return process.platform === 'win32' ? lines.find((l) => /\.(exe|cmd|bat|com)$/i.test(l)) ?? null : lines[0] ?? null;
  } catch { return null; }
}
// The PC's Tailscale name, so a paired phone can still reach it away from home
let tailnet = null;
try {
  const ts = which('tailscale');
  if (ts) tailnet = JSON.parse(execFileSync(ts, ['status', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 })).Self?.DNSName?.replace(/\.$/, '') || null;
} catch { /* not logged in */ }
const addresses = () => [
  ...Object.values(networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address),
  ...(tailnet ? [tailnet] : []),
];

// looked up each time: an agent can be installed while the service runs, on a PATH newer than the service's own
const harnesses = () => Object.entries(cfg.harnesses).map(([id, h]) => ({ id, name: h.name, command: h.command, path: program(h.command[0]) ?? which(h.command[0]) }));

function projects() {
  const home = homedir();
  const found = new Set(cfg.projects);
  for (const d of readdirSync(home, { withFileTypes: true })) {
    if (d.isDirectory() && !d.name.startsWith('.') && existsSync(join(home, d.name, '.git'))) found.add(join(home, d.name));
  }
  return [...found].filter((p) => existsSync(p) && !cfg.recent.includes(p)).sort((a, b) => a.localeCompare(b));
}

// ---------- agents ----------
const agents = new Map();

function startAgent(harnessId, cwd) {
  const h = harnesses().find((x) => x.id === harnessId);
  if (!h?.path) throw new Error(`${harnessId} isn't installed on this PC`);
  cwd = resolve(cwd);
  if (!existsSync(cwd)) throw new Error(`${cwd} doesn't exist`);
  cfg.recent = [cwd, ...cfg.recent.filter((p) => p !== cwd)].slice(0, 6);
  save();
  // .cmd/.bat shims (npx) need a shell on Windows; real executables don't
  const shell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(h.path);
  const proc = spawn(shell ? [h.path, ...h.command.slice(1)].map((x) => `"${x}"`).join(' ') : h.path, shell ? [] : h.command.slice(1), { cwd, shell, windowsHide: true });
  const a = { id: randomBytes(6).toString('hex'), harness: h.id, name: h.name, cwd, started: Date.now(), proc, log: [], subs: new Set(), stderr: [], exited: null };
  const push = (dir, msg) => {
    const e = { n: a.log.length, dir, msg };
    a.log.push(e);
    for (const res of a.subs) res.write(`id: ${e.n}\ndata: ${JSON.stringify(e)}\n\n`);
  };
  a.push = push;
  let buf = '';
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try { push('out', JSON.parse(line)); } catch { a.stderr.push(line); } // harness chatter on stdout
    }
  });
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', (t) => { a.stderr.push(...t.split(/\r?\n/).filter(Boolean)); a.stderr.splice(0, a.stderr.length - 50); });
  proc.on('error', (e) => { a.exited = { error: e.message }; push('bridge', { event: 'exit', error: e.message }); });
  proc.on('exit', (code) => { a.exited = { code }; push('bridge', { event: 'exit', code, stderr: a.stderr.slice(-8) }); });
  agents.set(a.id, a);
  return a;
}

const summary = (a) => ({ id: a.id, harness: a.harness, name: a.name, cwd: a.cwd, started: a.started, events: a.log.length, exited: a.exited });

const hidden = (e) => Number(e.name.startsWith('.')); // dot-folders go last: a home folder has dozens

// ---------- http ----------
const fails = new Map(); // ip -> [count, firstAt]
const locked = (req) => { const [count, at] = fails.get(req.socket.remoteAddress) ?? [0, 0]; return count >= 10 && Date.now() - at < 60_000; };
function authorized(req) {
  const ip = req.socket.remoteAddress;
  const [count, at] = fails.get(ip) ?? [0, 0];
  const got = Buffer.from((req.headers.authorization ?? '').replace(/^Bearer\s+/i, '').toUpperCase());
  const want = Buffer.from(cfg.code);
  if (got.length === want.length && timingSafeEqual(got, want)) { fails.delete(ip); return true; }
  fails.set(ip, Date.now() - at < 60_000 ? [count + 1, at] : [1, Date.now()]);
  return false;
}

const json = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};
const readBody = (req) => new Promise((ok, fail) => {
  let s = '';
  req.setEncoding('utf8');
  req.on('data', (c) => { s += c; if (s.length > 4 << 20) req.destroy(); });
  req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { fail(e); } });
});
let engineStatus = () => null;

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const parts = url.pathname.split('/').filter(Boolean); // api, agents, :id, send|events
  if (parts[0] !== 'api') return json(res, 404, { error: 'not found' });
  if (locked(req)) return json(res, 429, { error: 'Too many wrong codes. Wait a minute.' });
  if (!authorized(req)) return json(res, 401, { error: 'Wrong pairing code' });
  try {
    if (parts[1] === 'hello') {
      return json(res, 200, {
        host: hostname(), home: homedir(), addresses: addresses(),
        harnesses: harnesses().map(({ command, ...h }) => ({ ...h, available: !!h.path })),
        recent: cfg.recent.filter((p) => existsSync(p)), projects: projects(),
      });
    }
    if (parts[1] === 'fs') {
      // Browse the PC: a folder comes back as JSON, a file as its bytes. POST makes a folder.
      // ponytail: no sandbox; whoever holds the code can already run any command through an agent
      const p = resolve(url.searchParams.get('path') || homedir());
      if (req.method === 'POST') { mkdirSync(p, { recursive: true }); return json(res, 200, { path: p }); }
      const st = statSync(p);
      if (!st.isDirectory()) {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': st.size });
        return void (await pipeline(createReadStream(p), res));
      }
      const entries = readdirSync(p, { withFileTypes: true }).map((d) => {
        let size = 0;
        try { if (!d.isDirectory()) size = statSync(join(p, d.name)).size; } catch { /* locked or a broken link */ }
        return { name: d.name, path: join(p, d.name), dir: d.isDirectory(), size };
      }).sort((a, b) => b.dir - a.dir || hidden(a) - hidden(b) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
      return json(res, 200, { path: p, parent: dirname(p) === p ? null : dirname(p), entries });
    }
    if (parts[1] === 'upload' && req.method === 'POST') {
      // Phone attachments land in <project>/.redline/uploads, where the agent can read them and git won't see them
      const cwd = resolve(url.searchParams.get('dir') ?? '');
      if (!existsSync(cwd)) throw new Error(`${cwd} doesn't exist`);
      const dir = join(cwd, '.redline', 'uploads');
      mkdirSync(dir, { recursive: true });
      if (!existsSync(join(cwd, '.redline', '.gitignore'))) writeFileSync(join(cwd, '.redline', '.gitignore'), '*\n');
      const { name, ext } = parse(basename(url.searchParams.get('name') || 'file').replace(/[<>:"|?*\x00-\x1f]/g, '_'));
      let file = join(dir, name + ext);
      for (let k = 2; existsSync(file); k++) file = join(dir, `${name} ${k}${ext}`);
      await pipeline(req, createWriteStream(file));
      return json(res, 200, { path: file });
    }
    if (parts[1] === 'redline') {
      // engine state and the last request's speed, for the phone's live readout
      const s = engineStatus();
      return json(res, 200, { online: true, engine: s.engine, gpu: s.gpu });
    }
    if (parts[1] === 'agents' && parts.length === 2) {
      if (req.method === 'GET') return json(res, 200, [...agents.values()].map(summary));
      if (req.method === 'POST') {
        const { harness, cwd } = await readBody(req);
        return json(res, 200, summary(startAgent(harness, cwd)));
      }
    }
    const a = agents.get(parts[2]);
    if (parts[1] === 'agents' && !a) return json(res, 404, { error: 'No such agent' });
    if (parts[1] === 'agents' && parts.length === 3 && req.method === 'DELETE') {
      a.proc.kill();
      agents.delete(a.id);
      for (const r of a.subs) r.end();
      return json(res, 200, { ok: true });
    }
    if (parts[3] === 'send' && req.method === 'POST') {
      const msg = await readBody(req);
      if (a.exited) return json(res, 409, { error: `${a.name} has exited` });
      a.proc.stdin.write(JSON.stringify(msg) + '\n');
      a.push('in', msg);
      return json(res, 200, { ok: true });
    }
    if (parts[3] === 'events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      const since = Number(url.searchParams.get('since') ?? 0);
      for (const e of a.log.slice(since)) res.write(`id: ${e.n}\ndata: ${JSON.stringify(e)}\n\n`);
      a.subs.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 15_000); // keeps phone radios and NATs from dropping it
      req.on('close', () => { clearInterval(ping); a.subs.delete(res); });
      return;
    }
    json(res, 404, { error: 'not found' });
  } catch (e) {
    if (!res.headersSent) json(res, 400, { error: e.code === 'ENOENT' ? 'Not found' : e.message });
    else res.destroy();
  }
});

export const phoneInfo = () => ({ code: cfg.code, port: cfg.port, addresses: addresses(), harnesses: harnesses().map((h) => ({ name: h.name, installed: !!h.path })) });

/** Opens the bridge. status() gives the engine state and last speed for the phone's readout. */
export function startPhone(status) {
  engineStatus = status;
  server.on('error', (e) => console.log(`  phone bridge off: ${e.message}`)); // e.g. a bridge started by hand holds the port
  server.listen(cfg.port, process.env.REDLINE_REMOTE_HOST ?? cfg.host ?? '0.0.0.0', () => {
    console.log(`  phone     port ${cfg.port}, code ${cfg.code}`);
  });

  // ---------- discovery ----------
  const udp = createSocket({ type: 'udp4', reuseAddr: true });
  udp.on('message', (m, from) => {
    if (m.toString() !== 'redline?') return;
    udp.send(JSON.stringify({ redline: 1, host: hostname(), port: cfg.port, addresses: addresses() }), from.port, from.address);
  });
  udp.on('error', (e) => console.log(`  discovery off: ${e.message}`));
  udp.bind(DISCOVERY);
}
