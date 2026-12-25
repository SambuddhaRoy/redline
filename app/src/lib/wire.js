// What the engine gets for a conversation: the OpenAI chat format, with files turned into text, pictures and sound.

/** `can`: { sees, hears }, what the model takes. What it can't take is named instead, so it can say so. */
export function wire(messages, can) {
  const out = [];
  for (const m of messages) {
    if (m.role === 'assistant') { if (m.text) out.push({ role: 'assistant', content: m.text }); continue; }
    const parts = [...m.files.flatMap((f) => fileParts(f, can)), ...(m.text ? [{ type: 'text', text: m.text }] : [])];
    // an answer that failed leaves two questions in a row, which some chat templates refuse
    if (out.at(-1)?.role === 'user') out.at(-1).content.push(...parts);
    else out.push({ role: 'user', content: parts });
  }
  // plain text stays a string: not every template takes a list
  for (const m of out) if (m.role === 'user' && m.content.every((p) => p.type === 'text')) m.content = m.content.map((p) => p.text).join('\n\n');
  return out;
}

function fileParts(f, { sees, hears }) {
  const say = (text) => ({ type: 'text', text });
  const out = [], video = f.kind === 'video';
  // Sound goes first: after the frames, Gemma 4 12B made up what was said in 5 of 6 tries, and before them it got both right
  if (f.audio && hears) out.push(...(video ? [say(`The sound of the video "${f.name}":`)] : []), { type: 'input_audio', input_audio: { data: f.audio.split(',')[1], format: 'wav' } });
  else if (f.kind === 'audio') out.push(say(`[${f.name}: a recording, which you can't hear]`));
  if (video) out.push(say(`The video "${f.name}", ${clock(f.seconds)} long, as ${f.images.length} still frames:`));
  if (f.text) out.push(say(`<document name="${f.name}">\n${f.text}\n</document>`));
  if (f.images?.length && !sees) out.push(say(`[${f.name}: pictures, which you can't see]`));
  else for (const i of f.images ?? []) out.push(...(i.label ? [say(i.label)] : []), { type: 'image_url', image_url: { url: i.url } });
  return out;
}

export const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

const words = (t) => { const rest = t.replace(/[\d\u3040-\uffff]/g, '').length; return t.length - rest + rest / 4; };
/** About how many tokens a file takes: one for each digit or Chinese character, one per 4 other characters, and a few hundred for a picture. */
export const weight = (f) => words(f.text ?? '') + (f.images?.length ?? 0) * (f.kind === 'video' ? 150 : 800);

/** The JSON events of a text/event-stream body. */
export async function* events(body) {
  let rest = '';
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    for (const l of lines) if (l.startsWith('data: ') && !l.startsWith('data: [DONE]')) yield JSON.parse(l.slice(6));
  }
}

/** 16-bit mono WAV from samples between -1 and 1. */
export function wav(samples, rate) {
  const b = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const word = (at, s) => [...s].forEach((c, i) => b.setUint8(at + i, c.charCodeAt(0)));
  word(0, 'RIFF'); b.setUint32(4, 36 + samples.length * 2, true); word(8, 'WAVEfmt ');
  b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, rate, true);
  b.setUint32(28, rate * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true);
  word(36, 'data'); b.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => b.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 32767, true));
  return b.buffer;
}
