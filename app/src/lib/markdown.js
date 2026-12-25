// A model's answer as HTML: Markdown, LaTeX and highlighted code. The answer isn't trusted (a web page or document the
// model read can steer it, and this window can delete models), so its own HTML loses everything but plain formatting,
// and nothing loads from the internet: a picture's address could carry the conversation out.
import DOMPurify from 'dompurify';
import hljs from 'highlight.js/lib/common';
import katex from 'katex';
import { Marked } from 'marked';

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// KaTeX and the highlighter write their own safe HTML, with the styles and classes the cleanup removes. So they wait here,
// and a numbered <code> holds their place until the rest is clean.
let made = [];
const keep = (html) => `<code data-made="${made.push(html) - 1}"></code>`;
const math = (tex, displayMode) => keep(katex.renderToString(tex.trim(), { displayMode, throwOnError: false, errorColor: 'var(--ink-2)', strict: false }));

// $$..$$ and \[..\] stand alone, $..$ and \(..\) sit in the line. As in Pandoc, a $ next to a space or before a digit is
// money: "from $5 to $10". A bare \begin{align} block counts as math too.
const DISPLAY = /^(?:\$\$([^]+?)\$\$|\\\[([^]+?)\\\]|(\\begin\{(equation|align|gather|alignat|multline|cases|[pbvBV]?matrix)(\*?)\}[^]+?\\end\{\4\5\}))/;
const INLINE = /^(?:\\\(([^]+?)\\\)|\$(?![\s$])((?:\\.|[^\\$\n])*?[^\s\\$]|(?:\\.|[^\\$\n])*?\\.)\$(?!\d))/;
const at = (re) => (src) => { const i = src.search(re); return i < 0 ? undefined : i; };
const marked = new Marked({ gfm: true, breaks: true, extensions: [
  { name: 'display', level: 'block', start: at(/\$\$|\\\[|\\begin\{/), renderer: (t) => `<p class="math">${math(t.tex, true)}</p>`,
    tokenizer(src) { const m = src.match(DISPLAY); if (m && /^[ \t]*(\n|$)/.test(src.slice(m[0].length))) return { type: 'display', raw: m[0], tex: m[1] ?? m[2] ?? m[3] }; } },
  { name: 'inline', level: 'inline', start: at(/\$|\\\(|\\\[|\\begin\{/), renderer: (t) => math(t.tex, t.big),
    tokenizer(src) { const d = src.match(DISPLAY), m = d ?? src.match(INLINE); if (m) return { type: 'inline', raw: m[0], big: !!d, tex: m[1] ?? m[2] ?? m[3] }; } },
] });
marked.use({ renderer: {
  code({ text, lang }) {
    const l = lang?.split(/\s/)[0].toLowerCase() ?? '';
    const html = hljs.getLanguage(l) ? hljs.highlight(text, { language: l, ignoreIllegals: true }).value : esc(text);
    return keep(`<div class="block"><p><span>${esc(l)}</span><button data-copy>copy</button></p><pre><code>${html}</code></pre></div>`);
  },
  image: ({ href, text }) => `<a href="${esc(href)}">${esc(text || href)}</a>`,
  checkbox: ({ checked }) => (checked ? '☑ ' : '☐ '),
} });

const CLEAN = { USE_PROFILES: { html: true }, FORBID_ATTR: ['style', 'class', 'id', 'name'],
  FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select', 'option', 'img', 'picture', 'source', 'video', 'audio', 'track', 'map', 'area', 'dialog'] };
/** `clean` is swapped in tests, which have no browser to clean with. */
export const html = (token, clean = (s) => DOMPurify.sanitize(s, CLEAN)) => {
  made = [];
  return clean(marked.parser([token])).replace(/<code data-made="(\d+)"><\/code>/g, (_, i) => made[i] ?? '');
};

const done = new Map();
/** One HTML string per paragraph, list, table or code block. While an answer streams in, only its last block changes, so
 *  the finished ones are neither made nor drawn again, and a selection in them survives. */
export function blocks(text) {
  return marked.lexer(text).filter((t) => t.type !== 'space').map((t) => {
    if (!done.has(t.raw)) {
      if (done.size > 2000) done.clear();
      done.set(t.raw, html(t));
    }
    return done.get(t.raw);
  });
}
export const lex = (text) => marked.lexer(text);
