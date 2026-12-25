// Turns a file into what a model can take: { name, kind, note, text?, images?: [{ url, label? }], audio?, seconds? }.
// Everything happens in this window; nothing is uploaded anywhere. The PDF and Office readers load on first use.
import { clock, wav } from './wire.js';

const SIDE = 1536, FRAME = 512; // longest side in pixels: about 1,300 and 160 tokens on Qwen
const FRAMES = 16, SCANS = 20, SOUND = 600; // frames of a video, scanned pages of a PDF, seconds of sound
const OLD = { doc: 'docx', xls: 'xlsx', ppt: 'pptx' };

export async function read(file) {
  const ext = file.name.split('.').pop().toLowerCase(), name = file.name || 'pasted';
  const done = (kind, x) => ({ name, kind, ...x });
  if (OLD[ext]) throw new Error(`${name} is an old Office format. Save it as .${OLD[ext]} and add that.`);
  if (file.type.startsWith('image/') && ext !== 'svg') return done('image', await picture(file, name));
  if (file.type.startsWith('video/') || ext === 'mkv') return done('video', await video(file, name));
  if (file.type.startsWith('audio/')) return done('audio', await recording(file, name));
  if (file.size > 100 * 2 ** 20) throw new Error(`${name} is bigger than 100 MB.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const x = ext === 'pdf' ? await pdf(bytes) : ['docx', 'pptx', 'xlsx'].includes(ext) ? await office(bytes, ext) : { text: plain(bytes, name) };
  if (!x.text.trim() && !x.images?.length) throw new Error(`${name} has no text in it.`);
  return done('document', x);
}

const dataUrl = (blob) => new Promise((ok, fail) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => fail(r.error); r.readAsDataURL(blob); });
/** Draws a picture, frame or canvas at most `side` pixels long, as a JPEG or PNG: llama.cpp reads no WebP or AVIF. */
function shrink(src, w, h, side, type = 'image/jpeg') {
  const k = Math.min(1, side / Math.max(w, h));
  const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) });
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL(type, 0.9);
}

async function picture(file, name) {
  const b = await createImageBitmap(file).catch(() => { throw new Error(`${name} isn't a picture this PC can open. Save it as JPEG or PNG.`); });
  return { note: `${b.width} × ${b.height}`, images: [{ url: shrink(b, b.width, b.height, SIDE, file.type === 'image/png' ? 'image/png' : 'image/jpeg') }] };
}

/** Stills spread over the whole video, with their times. Every model that sees can use them, on any engine. */
async function video(file, name) {
  const v = Object.assign(document.createElement('video'), { muted: true, preload: 'auto', src: URL.createObjectURL(file) });
  const next = (event) => new Promise((ok, fail) => {
    v.addEventListener(event, ok, { once: true });
    v.addEventListener('error', fail, { once: true });
    setTimeout(fail, 20_000);
  });
  try {
    await next('loadeddata');
    if (!Number.isFinite(v.duration)) { v.currentTime = 1e7; await next('seeked'); } // screen recorders leave the length out; the end tells it
    const seconds = Number.isFinite(v.duration) ? v.duration : v.currentTime, n = Math.min(FRAMES, Math.max(1, Math.ceil(seconds * 2)));
    if (!v.videoWidth) throw 0;
    const images = [];
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) * seconds / n;
      v.currentTime = t;
      await next('seeked');
      images.push({ label: seconds < 60 ? `${t.toFixed(1)} s` : clock(t), url: shrink(v, v.videoWidth, v.videoHeight, FRAME) });
    }
    const audio = file.size < 300 * 2 ** 20 ? (await sound(file).catch(() => null))?.audio : null; // a silent video has none
    return { seconds, images, audio, note: `${clock(seconds)}, ${n} frames` };
  } catch { throw new Error(`This PC can't play ${name}. Convert it to MP4 (H.264) and add that.`); }
  finally { URL.revokeObjectURL(v.src); v.removeAttribute('src'); }
}

async function recording(file, name) {
  const x = await sound(file).catch(() => { throw new Error(`${name} isn't a recording this PC can play. Save it as MP3 or WAV.`); });
  return { ...x, note: clock(x.seconds) + (x.seconds > SOUND ? `, first ${SOUND / 60} minutes` : '') };
}
async function sound(file) {
  const a = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await file.arrayBuffer()); // resampled to 16 kHz, which speech encoders take
  const mix = a.getChannelData(0).slice(0, SOUND * 16000);
  for (let c = 1; c < a.numberOfChannels; c++) { const d = a.getChannelData(c); for (let i = 0; i < mix.length; i++) mix[i] += d[i]; }
  if (a.numberOfChannels > 1) for (let i = 0; i < mix.length; i++) mix[i] /= a.numberOfChannels;
  return { seconds: a.duration, audio: await dataUrl(new Blob([wav(mix, 16000)], { type: 'audio/wav' })) };
}

function plain(bytes, name) {
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : null;
  if (!utf16 && bytes.subarray(0, 8192).includes(0)) throw new Error(`Redline can't read ${name}. It takes text and code, PDF, Word, Excel, PowerPoint, pictures, video and sound.`);
  return new TextDecoder(utf16 ?? 'utf-8').decode(bytes);
}

/** The text of every page; pages without any (scans) come along as pictures. */
async function pdf(data) {
  const [lib, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  lib.GlobalWorkerOptions.workerSrc = worker.default;
  const task = lib.getDocument({ data });
  const doc = await task.promise.catch((e) => { throw new Error(e.name === 'PasswordException' ? 'That PDF has a password. Save a copy without one.' : "That PDF is damaged, or isn't a PDF."); });
  const text = [], images = [];
  let scans = 0;
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const t = (await page.getTextContent()).items.map((i) => i.str + (i.hasEOL ? '\n' : '')).join('').trim();
    if (t.length > 20) text.push(`[page ${n}]\n${t}`);
    else if (++scans <= SCANS) {
      const size = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: SIDE / Math.max(size.width, size.height) });
      const canvas = Object.assign(document.createElement('canvas'), { width: viewport.width, height: viewport.height });
      await page.render({ canvas, viewport }).promise;
      images.push({ label: `Page ${n}`, url: canvas.toDataURL('image/jpeg', 0.9) });
    }
    page.cleanup();
  }
  await task.destroy();
  const scanned = scans > SCANS ? `, first ${SCANS} of ${scans} scans` : scans ? `, ${scans} as ${scans > 1 ? 'pictures' : 'a picture'}` : '';
  return { text: text.join('\n\n'), images, note: `${doc.numPages} page${doc.numPages > 1 ? 's' : ''}${scanned}` };
}

/** Word, PowerPoint and Excel files are zipped XML. Text, headings, tables and notes come out; pictures and charts don't. */
async function office(bytes, ext) {
  const { unzipSync, strFromU8 } = await import('fflate');
  let zip;
  try { zip = unzipSync(bytes, { filter: (f) => f.name.endsWith('.xml') || f.name.endsWith('.rels') }); } catch { throw new Error("That file is damaged or has a password."); }
  const xml = (path) => zip[path] && new DOMParser().parseFromString(strFromU8(zip[path]), 'text/xml');
  const all = (el, tag) => [...(el?.getElementsByTagNameNS('*', tag) ?? [])];
  const attr = (el, name) => el?.getAttribute(name) ?? [...(el?.attributes ?? [])].find((a) => a.localName === name)?.value;
  const numbered = (re) => Object.keys(zip).filter((p) => re.test(p)).sort((a, b) => a.match(/\d+/)[0] - b.match(/\d+/)[0]);
  // the runs of a paragraph, with tabs and line breaks
  const runs = (p) => [...p.getElementsByTagName('*')].map((e) => ({ t: e.textContent, tab: '\t', br: '\n' })[e.localName] ?? '').join('');
  const row = (cells) => `| ${cells.map((c) => c.replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|').trim()).join(' | ')} |`;

  if (ext === 'docx') {
    const walk = (el) => [...el.children].flatMap((e) => {
      if (e.localName === 'p') {
        const style = attr(all(e, 'pStyle')[0], 'val') ?? '', level = style.match(/^Heading(\d)/i)?.[1], t = runs(e);
        return !t ? t : level ? '#'.repeat(level) + ' ' + t : all(e, 'numPr').length || /^List(Bullet|Number)/.test(style) ? '- ' + t : t;
      }
      if (e.localName === 'tbl') return ['', ...[...e.children].filter((r) => r.localName === 'tr').map((r) => row([...r.children].filter((c) => c.localName === 'tc').map((c) => walk(c).join(' ')))), ''].join('\n');
      return ['sdt', 'sdtContent'].includes(e.localName) ? walk(e) : [];
    });
    const body = all(xml('word/document.xml'), 'body')[0];
    if (!body) throw new Error("That isn't a Word document.");
    return { text: walk(body).join('\n').replace(/\n{3,}/g, '\n\n') };
  }
  if (ext === 'pptx') {
    const slides = numbered(/^ppt\/slides\/slide\d+\.xml$/);
    const paragraphs = (d) => {
      for (const f of all(d, 'fld')) if (f.getAttribute('type') === 'slidenum') f.remove();
      return all(d, 'p').filter((p) => p.prefix === 'a').map(runs).filter((t) => t.trim()).join('\n');
    };
    return { note: `${slides.length} slides`, text: slides.map((p, i) => {
      const rel = all(xml(p.replace('slides/', 'slides/_rels/') + '.rels'), 'Relationship').find((r) => /notesSlide$/.test(r.getAttribute('Type')))?.getAttribute('Target');
      const notes = rel && paragraphs(xml(rel.replace('..', 'ppt')));
      return `[slide ${i + 1}]\n${paragraphs(xml(p))}${notes ? `\nNotes: ${notes}` : ''}`;
    }).join('\n\n') };
  }
  const shared = all(xml('xl/sharedStrings.xml'), 'si').map((s) => all(s, 't').filter((t) => t.parentNode.localName !== 'rPh').map((t) => t.textContent).join(''));
  // Dates are day counts that only their number format gives away
  const custom = Object.fromEntries(all(xml('xl/styles.xml'), 'numFmt').map((f) => [attr(f, 'numFmtId'), attr(f, 'formatCode').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')]));
  const dated = [...(all(xml('xl/styles.xml'), 'cellXfs')[0]?.children ?? [])].map((x) => { const id = attr(x, 'numFmtId'); return custom[id] ? /[ymdhs]/i.test(custom[id]) : (id >= 14 && id <= 22) || (id >= 45 && id <= 47); });
  const epoch = Date.UTC(1899, 11, 30) + (/^(1|true)$/.test(attr(all(xml('xl/workbook.xml'), 'workbookPr')[0], 'date1904')) ? 1462 * 864e5 : 0);
  const date = (n) => { const iso = new Date(Math.round((epoch + n * 864e5) / 1000) * 1000).toISOString(); return n < 1 ? iso.slice(11, 19) : n % 1 ? iso.slice(0, 19).replace('T', ' ') : iso.slice(0, 10); };
  const cell = (c) => {
    const v = all(c, 'v')[0]?.textContent ?? '', type = attr(c, 't');
    if (type === 's') return shared[v] ?? '';
    if (type === 'inlineStr') return all(c, 't').map((t) => t.textContent).join('');
    if (type === 'b') return v === '1' ? 'TRUE' : 'FALSE';
    return v && (!type || type === 'n') && dated[attr(c, 's')] ? date(+v) : v;
  };
  const column = (ref) => [...ref.replace(/\d+/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
  const targets = Object.fromEntries(all(xml('xl/_rels/workbook.xml.rels'), 'Relationship').map((r) => [r.getAttribute('Id'), 'xl/' + r.getAttribute('Target').replace(/^\/?(xl\/)?/, '')]));
  const sheets = all(xml('xl/workbook.xml'), 'sheet').filter((s) => zip[targets[attr(s, 'id')] ?? '']);
  return { note: `${sheets.length} sheet${sheets.length > 1 ? 's' : ''}`, text: sheets.map((s) => {
    const rows = all(xml(targets[attr(s, 'id')]), 'row').map((r) => {
      const out = [];
      for (const c of all(r, 'c')) out[column(attr(c, 'r') ?? '') < 0 ? out.length : column(attr(c, 'r'))] = cell(c);
      return Array.from(out, (x) => x ?? '');
    }).filter((r) => r.some(Boolean));
    return `[sheet ${attr(s, 'name')}]\n${rows.map((r) => r.map((x) => (/[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x)).join(',')).join('\n')}`; // CSV: the shortest way to write a table
  }).join('\n\n') };
}
