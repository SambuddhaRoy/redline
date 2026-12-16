// What every page shares: the background, elements arriving as you scroll, and the top bar.
import { startWave } from './wave.js';

export const $ = (s) => document.getElementById(s);
const all = (s) => [...document.querySelectorAll(s)];
export const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
export const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
export const fmt = (n) => (Number.isInteger(n) ? n.toLocaleString('en-US') : n.toFixed(1));
let watch = null; // brings [data-in] elements in as they scroll into view; stays null with reduced motion
for (const h of all('[data-words]')) h.replaceChildren(...h.textContent.split(' ').flatMap((w, i) => {
  const s = el('span', { className: 'word', textContent: w }); s.dataset.in = ''; s.dataset.wait = i * 55; return i ? [' ', s] : [s];
}));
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
/** Makes an element that a script adds later arrive the same way. */
export function bring(node, wait = 0) { node.dataset.in = ''; node.dataset.wait = wait; watch?.observe(node); return node; }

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
const quiet = all('.lead, .quiet, .lanes, .picks, .start, .pick, .under, .last p, #bar nav, .scale, .spec, .bars, .sheet, .gets, .steps');
const big = all('.smear'), smearBlur = document.querySelector('#smear feGaussianBlur');
let y = scrollY, at = performance.now(), v = 0;

// the top bar leaves while you scroll down and comes back as soon as you scroll up
let turned = scrollY;
function header() {
  const now = Math.max(0, scrollY), bar = $('bar').classList;
  bar.toggle('over', now > 40);
  if (now < 80) { bar.remove('away'); turned = now; }
  else if (bar.contains('away') ? now > turned : now < turned) turned = now; // still going the same way
  else if (Math.abs(now - turned) > 6) { bar.toggle('away', now > turned); turned = now; }
}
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
  header();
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
if (still) { addEventListener('scroll', () => { header(); follow(); }, { passive: true }); addEventListener('resize', follow); } else requestAnimationFrame(tick);

/** A plain table. The first cell of a row names it; on a phone each row becomes a list with the column names. */
export const table = (heads, rows) => el('table', {}, el('thead', {}, el('tr', {}, ...heads.map((t) => el('th', { textContent: t, scope: 'col' })))),
  el('tbody', {}, ...rows.map((r) => el('tr', {}, ...r.map((t, i) => {
    const c = el(i ? 'td' : 'th', { textContent: t });
    if (i) c.dataset.head = heads[i]; else c.scope = 'row';
    return c;
  })))));
