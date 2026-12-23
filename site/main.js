import { agents, picks, race } from './facts.js';
import { $, bring, el, fmt, still } from './page.js';

// ---- content from facts.js
$('names').append(...agents.map((a, i) => bring(el('li', { textContent: a }), (i % 4) * 70)));
for (let i = 0; i < 536; i++) { // one character is 50 MB
  if (i === 0) $('scale').append(el('span', { className: 'key', textContent: '16 GB, the card' }));
  if (i === 320) $('scale').append(el('span', { className: 'key cut', textContent: '10.8 GB more, in system memory' }));
  $('scale').append(el('span', { textContent: '#%$@#&%#'[(i * 7 + (i >> 3)) % 8], className: i < 320 ? '' : 'over' }));
}


function choose(box, options, on) {
  const buttons = options.map(([label, value]) => el('button', { type: 'button', textContent: label, onclick() { set(value); } }));
  const set = (v) => { buttons.forEach((b, i) => b.setAttribute('aria-pressed', options[i][1] === v)); on(v); };
  box.append(...buttons);
  set(options[0][1]);
}

// ---- picks
const SAYS = {
  llama: 'Runs on any recent PC, with or without a graphics card. We tuned these six one setting at a time.',
  basalt: 'An engine made for RTX 50 cards. It reads about three times as fast. Redline installs it when you ask, and lists every model it runs.',
  trt: 'NVIDIA\'s own engine, for RTX cards. Faster at reading long prompts. Redline installs it when you ask.',
};
choose($('engine-pick'), [['llama.cpp', 'llama'], ['Basalt', 'basalt'], ['TensorRT-LLM', 'trt']], (k) => {
  $('engine-says').textContent = SAYS[k];
  $('picks').replaceChildren(...picks[k].map((m, i) => {
    const row = el('div', { className: 'row' }, el('span', { className: 'size', textContent: m.size }), el('span', { className: 'name', textContent: m.name }, el('small', { textContent: m.note })),
      el('span', { className: 'n', textContent: fmt(m.read) }, el('small', { textContent: 'read' })), el('span', { className: 'n', textContent: fmt(m.write) }, el('small', { textContent: 'written' })));
    for (const c of row.children) c.setAttribute('role', 'cell');
    row.setAttribute('role', 'row');
    return bring(row, i * 45);
  }));
});

// ---- the race: both lanes type the same code at their measured speed, in real time
const CODE = `import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

const LINE = /^(\\S+) \\S+ \\S+ \\[([^\\]]+)\\] "(\\w+) ([^ "]+)[^"]*" (\\d{3}) (\\d+|-)/;

/** Reads an access log once and returns what an on-call engineer asks first. */
export async function summarize(file, { top = 10, slowest = 5 } = {}) {
  const paths = new Map(), clients = new Map(), minutes = new Map();
  let requests = 0, bytes = 0, errors = 0, skipped = 0;

  const lines = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  for await (const line of lines) {
    const m = LINE.exec(line);
    if (!m) { skipped++; continue; }
    const [, ip, time, method, url, status, size] = m;
    const path = url.split('?')[0];

    requests++;
    bytes += size === '-' ? 0 : Number(size);
    if (status >= 500) errors++;
    bump(paths, method + ' ' + path);
    bump(clients, ip);
    bump(minutes, time.slice(0, 17));
  }

  return {
    requests, bytes, skipped,
    errorRate: requests ? errors / requests : 0,
    topPaths: rank(paths, top),
    topClients: rank(clients, top),
    busiest: rank(minutes, slowest),
  };
}

const bump = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);

function rank(map, n) {
  return [...map].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, n).map(([key, count]) => ({ key, count }));
}

if (process.argv[2]) {
  const report = await summarize(process.argv[2]);
  console.log(JSON.stringify(report, null, 2));
}
`;
const TOKENS = (CODE + '\n' + CODE.replaceAll('summarize', 'tally')).match(/ {2,}|\s?[A-Za-z]{1,7}|\d{1,3}|\s|[^\sA-Za-z\d]{1,2}/g); // about the size of a model's tokens
let run = 0;
function start(m) {
  const mine = ++run, t0 = performance.now(), lanes = ['stock', 'redline'].map((k) => ({ k, speed: m[k].write, pre: $(`code-${k}`), end: $(`end-${k}`), n: 0 }));
  for (const l of lanes) { l.pre.textContent = ''; l.end.textContent = ''; l.text = document.createTextNode(''); l.pre.append(el('div', {}, l.text)); }
  (function frame() {
    if (mine !== run) return;
    const s = still ? Infinity : (performance.now() - t0) / 1000;
    for (const l of lanes) {
      const n = Math.min(TOKENS.length, Math.floor(s * l.speed));
      if (n > l.n) l.text.appendData(TOKENS.slice(l.n, n).join(''));
      l.n = n;
      if (n === TOKENS.length && !l.end.textContent) l.end.textContent = `done in ${(n / l.speed).toFixed(1)} s`;
    }
    if (lanes.some((l) => l.n < TOKENS.length)) requestAnimationFrame(frame);
  })();
}
let racing = race[0], seen = false;
choose($('race-pick'), race.map((r) => [r.model, r]), (m) => {
  racing = m;
  for (const k of ['stock', 'redline']) $(`write-${k}`).textContent = fmt(m[k].write);
  $('reads').textContent = `Reading a prompt: ${fmt(m.stock.read)} tokens a second stock, ${fmt(m.redline.read)} on Redline.`;
  if (seen) start(m);
});
$('again').onclick = () => start(racing);
new IntersectionObserver(([e], o) => { if (e.isIntersecting) { o.disconnect(); seen = true; start(racing); } }, { threshold: .35 }).observe($('lanes'));

// ---- small things
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('endpoint').textContent); $('copy').textContent = 'Copied'; } catch { $('copy').textContent = 'Press Ctrl+C'; getSelection().selectAllChildren($('endpoint')); }
  setTimeout(() => ($('copy').textContent = 'Copy'), 1800);
};
