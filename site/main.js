import { agents, picks, race } from './facts.js';
import { startWave } from './wave.js';

const $ = (s) => document.getElementById(s), all = (s) => [...document.querySelectorAll(s)];
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
let watch = null; // brings [data-in] elements in as they scroll into view; stays null with reduced motion
const fmt = (n) => (n >= 1000 ? Math.round(n).toLocaleString('en-US') : n.toFixed(1));

// ---- content from facts.js, before anything gets observed
$('names').append(...agents.map((a, i) => { const li = el('li', { textContent: a }); li.dataset.in = ''; li.dataset.wait = (i % 4) * 70; return li; }));
for (let i = 0; i < 536; i++) { // one character is 50 MB
  if (i === 0) $('scale').append(el('span', { className: 'key', textContent: '16 GB, the card' }));
  if (i === 320) $('scale').append(el('span', { className: 'key cut', textContent: '10.8 GB more, in system memory' }));
  $('scale').append(el('span', { textContent: '#%$@#&%#'[(i * 7 + (i >> 3)) % 8], className: i < 320 ? '' : 'over' }));
}
for (const h of all('[data-words]')) h.replaceChildren(...h.textContent.split(' ').flatMap((w, i) => {
  const s = el('span', { className: 'word', textContent: w }); s.dataset.in = ''; s.dataset.wait = i * 55; return i ? [' ', s] : [s];
}));

function choose(box, options, on) {
  const buttons = options.map(([label, value]) => el('button', { type: 'button', textContent: label, onclick() { set(value); } }));
  const set = (v) => { buttons.forEach((b, i) => b.setAttribute('aria-pressed', options[i][1] === v)); on(v); };
  box.append(...buttons);
  set(options[0][1]);
}

// ---- picks
const SAYS = {
  llama: 'llama.cpp runs nearly every open model, even ones bigger than the card. For these six we measured the settings one by one, so you don\'t have to.',
  trt: 'TensorRT-LLM is NVIDIA\'s own engine. It reads long prompts faster, and runs a short list of models that fit on the card whole. Redline installs it when you ask and can remove it again.',
};
choose($('engine-pick'), [['llama.cpp', 'llama'], ['TensorRT-LLM', 'trt']], (k) => {
  $('engine-says').textContent = SAYS[k];
  $('picks').replaceChildren(...picks[k].map((m, i) => {
    const row = el('div', { className: 'row' }, el('span', { className: 'size', textContent: m.size }), el('span', { className: 'name', textContent: m.name }, el('small', { textContent: m.note })),
      el('span', { className: 'n', textContent: fmt(m.read) }, el('small', { textContent: 'read' })), el('span', { className: 'n', textContent: fmt(m.write) }, el('small', { textContent: 'written' })));
    for (const c of row.children) c.setAttribute('role', 'cell');
    row.setAttribute('role', 'row'); row.dataset.in = ''; row.dataset.wait = i * 45;
    watch?.observe(row);
    return row;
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
$('ask').onclick = (e) => {
  const say = e.target.dataset.say;
  if (!say) return;
  $('ask').hidden = true;
  $('ran').textContent = say === 'yes' ? 'Ran node test.mjs: PASS. The total is right again.' : 'You rejected the command. The edit stays, the test hasn\'t run.';
};

// ---- motion. Things arrive from the left too fast to see, and brake. The blur is their speed, so it's sideways only.
const moving = new Set();
let smear = 0;
function arrive(node) {
  const filter = document.createElementNS('http://www.w3.org/2000/svg', 'filter'), blur = document.createElementNS('http://www.w3.org/2000/svg', 'feGaussianBlur');
  filter.id = `f${(arrive.n = (arrive.n ?? 0) + 1)}`;
  const w = Math.max(40, node.offsetWidth), pad = Math.ceil(26000 / w); // room for the smear, in % of the element
  for (const [k, v] of Object.entries({ x: -pad, y: -10, width: 100 + 2 * pad, height: 120 })) filter.setAttribute(k, `${v}%`);
  filter.append(blur); $('filters').append(filter);
  moving.add({ node, filter, blur, t0: performance.now() + +(node.dataset.wait ?? 0), far: +(node.dataset.far ?? 260) * (1 + smear * .9) });
}
if (!still) watch = new IntersectionObserver((list) => { for (const e of list) if (e.isIntersecting) { watch.unobserve(e.target); arrive(e.target); } }, { rootMargin: '0px 0px -60px 0px' });
if (!still) all('[data-in]').forEach((n) => watch.observe(n));

const MS = 780;
function move(now) {
  for (const m of moving) {
    const p = (now - m.t0) / MS;
    if (p < 0) continue;
    if (p >= 1) { m.node.style.transform = m.node.style.filter = m.node.style.opacity = ''; m.node.classList.add('in'); m.filter.remove(); moving.delete(m); continue; }
    const left = (1 - p) ** 4, speed = (1 - p) ** 3; // where it still has to go, and how fast it's going
    m.node.classList.add('in');
    m.node.style.transform = `translateX(${(-m.far * left).toFixed(1)}px)`;
    m.node.style.opacity = Math.min(1, p * 5);
    m.blur.setAttribute('stdDeviation', `${(Math.min(60, m.far * .2) * speed).toFixed(1)} 0`);
    m.node.style.filter = `url(#${m.filter.id})`;
  }
}

// ---- scrolling is the throttle: the wave speeds up and reddens, and big type smears until you stop
let wave = null;
try { wave = startWave($('wave'), { still }); } catch (e) { console.warn(e); } // the page works without it
const stops = all('[data-wave]').map((n) => ({ n, s: n.dataset.wave.split(',').map(Number) }));
const quiet = all('.lead, .quiet, .lanes, .picks, .start, .pick, .under, .last p');
const big = all('.smear'), smearBlur = document.querySelector('#smear feGaussianBlur');
let y = scrollY, at = performance.now(), v = 0;
function follow() {
  const mid = innerHeight / 2, pos = stops.map(({ n }) => { const r = n.getBoundingClientRect(); return (r.top + r.bottom) / 2 - mid; });
  let i = pos.findIndex((p) => p > 0);
  if (i < 0) i = pos.length - 1;
  const a = stops[Math.max(0, i - 1)].s, b = stops[i].s, span = pos[i] - pos[Math.max(0, i - 1)], k = span > 0 ? Math.min(1, Math.max(0, -pos[Math.max(0, i - 1)] / span)) : 1;
  const e = k * k * (3 - 2 * k), s = a.map((x, j) => x + (b[j] - x) * e), narrow = innerWidth < 700;
  wave?.avoid(quiet.map((n) => n.getBoundingClientRect()).filter((r) => r.width && r.bottom > 0 && r.top < innerHeight));
  wave?.shape(narrow ? .5 + (s[0] - .5) * .5 : s[0], s[1], narrow ? s[2] * 1.6 : s[2], s[3], narrow && i > 0 ? s[4] * .8 : s[4]);
}
function tick(now) {
  const dt = Math.max(.001, (now - at) / 1000), raw = (scrollY - y) / innerHeight / dt; // screens a second
  at = now; y = scrollY;
  v += (raw - v) * Math.min(1, dt * 14);
  const rev = Math.max(-1, Math.min(1, v / 3.2));
  smear = Math.abs(rev);
  wave?.rev(smear < .02 ? 0 : rev);
  const px = smear < .06 ? 0 : smear * 26;
  if (px || big.on) {
    smearBlur.setAttribute('stdDeviation', `0 ${px.toFixed(1)}`);
    for (const n of big) { const r = px && n.getBoundingClientRect(); n.style.filter = px && r.bottom > 0 && r.top < innerHeight ? 'url(#smear)' : ''; }
    big.on = px > 0;
  }
  follow(); move(now);
  requestAnimationFrame(tick);
}
follow();
if (still) { addEventListener('scroll', follow, { passive: true }); addEventListener('resize', follow); } else requestAnimationFrame(tick);
