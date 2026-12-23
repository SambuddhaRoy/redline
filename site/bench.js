import { basalt, noCard, picks, race } from './facts.js';
import { $, bring, el, fmt, table } from './page.js';

// Redline next to stock. Writing and reading get a chart each, because their scales differ
for (const [key, title] of [['write', 'Writing'], ['read', 'Reading a prompt']]) {
  const top = Math.max(...race.flatMap((m) => [m.stock[key], m.redline[key]]));
  $('bars').append(el('figure', {}, el('figcaption', {}, title, el('small', { textContent: 'tokens a second' })), ...race.map((m, i) =>
    bring(el('div', { className: 'pair' }, el('p', { textContent: m.model }), ...['stock', 'redline'].map((k) => {
      const bar = el('i');
      bar.style.width = `${(m[k][key] / top) * 100}%`;
      return el('div', { className: k }, el('span', { textContent: k === 'stock' ? 'Stock' : 'Redline' }), el('span', { className: 'track' }, bar), el('b', { textContent: fmt(m[k][key]) }));
    })), i * 70))));
}

for (const k of ['llama', 'trt']) $(`sheet-${k}`).append(table(['Model', 'File', 'Context', 'Read', 'Written', 'Coding', 'All six took'],
  picks[k].map((m) => [m.name, m.quant, m.context, fmt(m.read), fmt(m.write), `${m.passed} of 6`, `${m.minutes} min`])));
$('sheet-basalt-all').append(table(['Model', 'File', 'Context', 'Read', 'Written', 'Coding tasks'], picks.basalt.map((m) => [m.name, m.quant, m.context, fmt(m.read), fmt(m.write), m.tasks])));
$('sheet-basalt').append(table(['Engine', 'Read', 'Written', 'Jobs done', 'All eight took'], basalt.map((m) => [m.on, fmt(m.read), fmt(m.write), `${m.passed} of 8`, `${m.minutes} min`])));
$('sheet-cpu').append(table(['Runs on', 'Read', 'Written'], noCard.map((m) => [m.on, fmt(m.read), fmt(m.write)])));
