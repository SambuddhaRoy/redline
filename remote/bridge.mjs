// Redline remote bridge: lets the phone app drive coding harnesses (OpenCode, Hermes Agent, anything that speaks
// the Agent Client Protocol) running on this PC. Zero dependencies: `node remote/bridge.mjs`.
//
// The bridge is a pipe, not an ACP client. Each agent is one harness process (`opencode acp`, `hermes acp`);
// the phone writes JSON-RPC lines to its stdin and reads its stdout as server-sent events. Both directions are
// logged with a sequence number, so a phone that reconnects (or a second phone) replays the whole conversation.
//
// Auth: a pairing code saved in ~/.redline-remote.json, sent as "Authorization: Bearer <code>".
// ponytail: plain HTTP on the LAN; put it behind Tailscale or a TLS proxy before exposing it anywhere else.
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, hostname, networkInterfaces } from 'node:os';
import { join } from 'node:path';

const CONFIG = join(homedir(), '.redline-remote.json');
const GATEWAY = 'http://127.0.0.1:47800';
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
const cfg = { ...defaults, ...saved, harnesses: { ...defaults.harnesses, ...saved.harnesses } };
if (!cfg.code) {
  cfg.code = Array.from(randomBytes(10), (b) => ABC[b % ABC.length]).join('');
  writeFileSync(CONFIG, JSON.stringify({ ...saved, code: cfg.code }, null, 2));
}

function which(cmd) {
  try {
    const out = execFileSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const lines = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    // npm puts an extensionless sh shim first on Windows; only .exe/.cmd/.bat can be spawned there
    return process.platform === 'win32' ? lines.find((l) => /\.(exe|cmd|bat|com)$/i.test(l)) ?? null : lines[0] ?? null;
  } catch { return null; }
}
const harnesses = Object.entries(cfg.harnesses).map(([id, h]) => ({ id, name: h.name, command: h.command, path: which(h.command[0]) }));

function projects() {
  const home = homedir();
  const found = new Set(cfg.projects);
  for (const d of readdirSync(home, { withFileTypes: true })) {
    if (d.isDirectory() && !d.name.startsWith('.') && existsSync(join(home, d.name, '.git'))) found.add(join(home, d.name));
  }
  return [...found].filter((p) => existsSync(p)).sort((a, b) => a.localeCompare(b));
}

// ---------- agents ----------
const agents = new Map();
let nextId = 1;

function startAgent(harnessId, cwd) {
  const h = harnesses.find((x) => x.id === harnessId);
  if (!h?.path) throw new Error(`${harnessId} isn't installed on this PC`);
  if (!existsSync(cwd)) throw new Error(`${cwd} doesn't exist`);
  // .cmd/.bat shims (npx) need a shell on Windows; real executables don't
  const shell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(h.path);
  const proc = spawn(shell ? h.command[0] : h.path, h.command.slice(1), { cwd, shell, windowsHide: true });
  const a = { id: String(nextId++), harness: h.id, name: h.name, cwd, started: Date.now(), proc, log: [], subs: new Set(), stderr: [], exited: null };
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

// ---------- http ----------
const fails = new Map(); // ip -> [count, firstAt]
function authorized(req) {
  const ip = req.socket.remoteAddress;
  const [count, at] = fails.get(ip) ?? [0, 0];
  if (count >= 10 && Date.now() - at < 60_000) return false; // ten wrong codes: locked out for a minute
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
async function gateway(path) {
  try { return await (await fetch(GATEWAY + path, { signal: AbortSignal.timeout(3000) })).json(); } catch { return null; }
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const parts = url.pathname.split('/').filter(Boolean); // api, agents, :id, send|events
  if (parts[0] !== 'api') return json(res, 404, { error: 'not found' });
  if (!authorized(req)) return json(res, 401, { error: 'Wrong pairing code' });
  try {
    if (parts[1] === 'hello') {
      return json(res, 200, { host: hostname(), harnesses: harnesses.map(({ command, ...h }) => ({ ...h, available: !!h.path })), projects: projects() });
    }
    if (parts[1] === 'redline') {
      // engine state and the last request's speed, for the phone's live readout
      const s = await gateway('/manage/status');
      return json(res, 200, { online: !!s, engine: s?.engine ?? null, gpu: s?.gpu ?? null });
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
    json(res, 400, { error: e.message });
  }
}).listen(cfg.port, process.env.REDLINE_REMOTE_HOST ?? cfg.host ?? '0.0.0.0', () => {
  const ips = Object.values(networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
  console.log(`\n  redline remote\n`);
  for (const ip of ips) console.log(`  address   ${ip}:${cfg.port}`);
  console.log(`  code      ${cfg.code}\n`);
  console.log(`  harnesses ${harnesses.map((h) => `${h.name}${h.path ? '' : ' (not installed)'}`).join(', ')}\n`);
});
