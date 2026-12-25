<script>
  import 'katex/dist/katex.min.css';
  import { act, app, nameOf, visit } from './app.svelte.js';
  import { answer, chat, remove, show, start, stop } from './chat.svelte.js';
  import { read } from './files.js';
  import { blocks } from './markdown.js';
  import { weight } from './wire.js';

  const d = chat.draft;
  const engine = $derived(app.status?.engine), library = $derived(app.library ?? []);
  // this chat's model, or the one in memory, so a new chat doesn't swap out what an agent is using
  let chosen = $state(null);
  $effect(() => { chat.open.id; chosen = null; });
  const model = $derived([chosen, chat.open.model, engine?.model].map((id) => library.find((m) => m.id === id)).find(Boolean) ?? library[0]);
  const title = (id) => { const m = library.find((x) => x.id === id); return m ? nameOf(m) + (m.engine === 'basalt' ? ' (Basalt)' : m.engine === 'trt' ? ' (TensorRT)' : '') : id; };
  const mine = $derived(chat.busy?.id === chat.open.id);

  const files = $derived([...d.files, ...chat.open.messages.flatMap((m) => m.files ?? [])]);
  const size = $derived(files.reduce((n, f) => n + weight(f), 0));
  const k = (n) => `${Math.max(1, Math.round(n / 1000))}K`;
  const warnings = $derived(!model ? [] : [
    !model.mmproj && d.files.some((f) => f.images?.length) && `${title(model.id)} reads text only. It won't get the pictures.`,
    !model.hears && d.files.some((f) => f.kind === 'audio') && `${title(model.id)} can't hear. It won't get the recording.`,
    d.files.length && size > model.settings.context * 0.8 && `The files are about ${k(size)} tokens and this model takes ${Math.round(model.settings.context / 1024)}K. Raise its context under settings on the models screen, or add less.`,
    engine?.state === 'ready' && engine.model !== model.id && (d.text || d.files.length) && `Sending unloads ${title(engine.model)} and loads ${title(model.id)}.`,
  ].filter(Boolean));

  async function add(list) {
    chat.error = '';
    d.reading += list.length;
    for (const f of list) {
      try { d.files.push(await read(f)); } catch (e) { chat.error = e.message ?? `${f.name} can't be read.`; }
      d.reading--;
    }
  }
  const ready = $derived(model && !chat.busy && !d.reading && (d.text.trim() || d.files.length));
  function send() {
    if (!ready) return;
    chat.error = '';
    answer(model, d.text.trim(), $state.snapshot(d.files));
    Object.assign(d, { text: '', files: [] });
    follow = true;
  }
  function key(e) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
  }
  function paste(e) {
    const list = [...e.clipboardData.files];
    if (list.length && !e.clipboardData.getData('text/plain')) { e.preventDefault(); add(list); } // Word and Excel put a picture beside the text
  }
  let over = $state(false), picker = $state(), sure = $state(null), copied = $state(null);
  function drop(e) { e.preventDefault(); over = false; add([...e.dataTransfer.files]); }

  // Links open in the browser, and the copy buttons in code blocks work, though both arrive as plain HTML
  function click(e) {
    const a = e.target.closest('a[href]'), b = e.target.closest('[data-copy]');
    if (a) { e.preventDefault(); visit(a.href); }
    if (b) copy(b.closest('.block').querySelector('code').textContent, () => { b.textContent = 'copied'; setTimeout(() => (b.textContent = 'copy'), 1500); });
  }
  const copy = (text, then) => act(async () => { await navigator.clipboard.writeText(text); then(); });

  // Stays at the newest line until you scroll up
  let log = $state(), follow = true;
  $effect(() => { chat.open.id; follow = true; });
  $effect(() => {
    const m = chat.open.messages.at(-1);
    chat.open.messages.length; m?.text; m?.think; m?.error; mine;
    if (follow && log) log.scrollTop = log.scrollHeight;
  });
  const doing = $derived(engine?.state === 'starting' ? `loading ${title(engine.model)}, ${Math.max(0, Math.round((Date.now() - engine.since) / 1000))} s` : 'reading');
</script>

<main class:over ondragover={(e) => { e.preventDefault(); over = true; }} ondragleave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) over = false; }} ondrop={drop}>
  <aside aria-label="Chats">
    <button class="pill quiet primary" onclick={start}>new chat</button>
    <ul>
      {#each chat.list as c (c.id)}
        <li class:current={c.id === chat.open.id}>
          {#if sure === c.id}
            <button class="danger" onclick={() => { sure = null; remove(c.id); }}>delete</button><button onclick={() => (sure = null)}>keep</button>
          {:else}
            <button class="title" aria-current={c.id === chat.open.id ? 'true' : undefined} title={c.title} onclick={() => show(c.id)}>{c.title || 'untitled'}</button>
            <button class="x" aria-label="Delete {c.title}" onclick={() => (sure = c.id)}>×</button>
          {/if}
        </li>
      {/each}
    </ul>
  </aside>

  <section aria-label="Conversation">
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions (links and buttons inside handle keys) -->
    <div class="log" role="log" aria-busy={mine} bind:this={log} onclick={click} onscroll={({ currentTarget: l }) => (follow = l.scrollHeight - l.scrollTop - l.clientHeight < 60)}>
      {#each chat.open.messages as m, i (i)}
        {@const last = i === chat.open.messages.length - 1}
        {#if m.role === 'user'}
          <div class="user">
            {#if m.files.length}{@render attached(m.files)}{/if}
            {#if m.text}<p>{m.text}</p>{/if}
          </div>
        {:else}
          <article>
            {#if m.think}
              <details><summary class="muted small">{last && mine && !m.text ? 'thinking…' : 'thoughts'}</summary><p class="thoughts">{m.think}</p></details>
            {:else if last && mine && !m.text}<p class="muted small" role="status">{doing}…</p>{/if}
            <div class="text">{#each blocks(m.text) as b, j (j)}{@html b}{/each}</div>
            {#if m.error}<p class="error-text small" role="alert">{m.error}</p>{/if}
            {#if m.stopped}<p class="muted small">stopped</p>{/if}
            {#if !(last && mine)}
              <p class="after small">
                {#if m.text}<button onclick={() => copy(m.text, () => { copied = i; setTimeout(() => (copied = null), 1500); })}>{copied === i ? 'copied' : 'copy'}</button>{/if}
                {#if last && model}<button disabled={!!chat.busy} onclick={() => { follow = true; answer(model); }}>try again</button>{/if}
                {#if m.model !== model?.id}<span>{title(m.model)}</span>{/if}
              </p>
            {/if}
          </article>
        {/if}
      {:else}
        <h1 class="display">chat</h1>
        {#if !library.length}<p class="muted">Download a model first. <button class="ink" onclick={() => (app.screen = 'models')}>Go to models</button></p>
        {:else}<p class="muted">Ask anything, or drop in a picture, a video, a recording, a PDF, an Office file or code. It all stays on this PC.</p>{/if}
      {/each}
    </div>

    <div class="composer">
      {#each warnings as w}<p class="muted small">{w}</p>{/each}
      {#if chat.error}<p class="error-text small" role="alert">{chat.error}</p>{/if}
      {#if d.files.length || d.reading}{@render attached(d.files, (f) => d.files.splice(d.files.indexOf(f), 1))}{/if}
      <textarea class="field" rows="1" bind:value={d.text} onkeydown={key} onpaste={paste} placeholder="message" aria-label="Message" {@attach (el) => el.focus()}></textarea>
      <div class="bar-row">
        <button class="pill quiet" onclick={() => picker.click()}>add files</button>
        <input type="file" multiple hidden bind:this={picker} onchange={() => { add([...picker.files]); picker.value = ''; }} />
        <button class="pill quiet" role="switch" aria-checked={chat.think} title="Some models think anyway" onclick={() => (chat.think = !chat.think)}>thinking <span class:accent={chat.think}>{chat.think ? 'on' : 'off'}</span></button>
        <select aria-label="Model" value={model?.id} onchange={(e) => (chosen = e.currentTarget.value)}>
          {#each library as m (m.id)}<option value={m.id}>{title(m.id)}</option>{/each}
        </select>
        {#if mine}<button class="pill primary" onclick={stop}>stop</button>
        {:else}<button class="pill primary" disabled={!ready} title={chat.busy ? 'Another chat is being answered' : undefined} onclick={send}>send</button>{/if}
      </div>
    </div>
  </section>
</main>

{#snippet attached(list, drop)}
  <ul class="files">
    {#each list as f}
      <li>
        {#if f.images?.length}<img src={f.images[0].url} alt="" />{/if}
        <span class="small"><b>{f.name}</b><span class="muted">{[f.note, f.text && `about ${k(weight(f))} tokens`].filter(Boolean).join(', ')}</span></span>
        {#if drop}<button aria-label="Remove {f.name}" onclick={() => drop(f)}>×</button>{/if}
      </li>
    {/each}
    {#if drop && d.reading}<li class="muted small" role="status">reading {d.reading} file{d.reading > 1 ? 's' : ''}…</li>{/if}
  </ul>
{/snippet}

<style>
  main { height: 100%; display: flex; gap: var(--sp-6); padding: 0 var(--pad); }
  main.over { box-shadow: inset 0 0 0 2px var(--accent); }
  button { color: var(--ink-2); }
  button:hover:not(:disabled) { color: var(--ink); }
  button:disabled { opacity: 0.35; cursor: default; }
  aside { flex: none; width: 200px; display: flex; flex-direction: column; min-height: 0; padding-top: var(--sp-3); }
  aside ul { list-style: none; margin: 0; padding: 0 0 var(--sp-4); overflow-y: auto; }
  aside li { display: flex; align-items: center; gap: var(--sp-4); font-size: 15px; min-height: 34px; }
  .title { flex: 1; min-width: 0; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; line-height: 34px; }
  .current .title { color: var(--ink); }
  .x { opacity: 0; width: 24px; height: 34px; }
  li:hover .x, .x:focus-visible { opacity: 1; }
  .danger, .danger:hover { color: var(--red); }
  section { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .log { flex: 1; min-height: 0; overflow-y: auto; padding: var(--sp-5) var(--sp-3) var(--sp-5) 0; display: flex; flex-direction: column; gap: var(--sp-5); user-select: text; }
  h1 { margin-top: auto; }
  .log > p { max-width: 560px; }
  .ink { color: var(--ink); text-decoration: underline; text-underline-offset: 3px; }
  .user { align-self: flex-end; max-width: 85%; display: flex; flex-direction: column; align-items: flex-end; gap: var(--sp-2); }
  .user > p { padding: var(--sp-3) var(--sp-4); border-radius: var(--r-sm); background: var(--surface); white-space: pre-wrap; overflow-wrap: anywhere; }
  article { min-width: 0; display: flex; flex-direction: column; gap: var(--sp-2); }
  summary { cursor: pointer; width: fit-content; }
  .thoughts { margin-top: var(--sp-2); padding-left: var(--sp-4); border-left: 1px solid var(--line); color: var(--ink-2); font-size: 15px; white-space: pre-wrap; overflow-wrap: anywhere; }
  .error-text { white-space: pre-line; overflow-wrap: anywhere; }
  .after { display: flex; gap: var(--sp-4); color: var(--ink-2); min-height: 24px; }
  .composer { flex: none; padding: var(--sp-2) 0 var(--sp-2); display: flex; flex-direction: column; gap: var(--sp-2); }
  textarea { width: 100%; height: auto; min-height: 48px; max-height: 32vh; padding: 11px var(--sp-4); resize: none; field-sizing: content; }
  .bar-row { display: flex; align-items: center; gap: var(--sp-5); }
  select { flex: 1; min-width: 0; height: var(--hit); border: 0; background: none; color: var(--ink-2); font-size: 16px; font-weight: 300; text-align: right; text-overflow: ellipsis; cursor: pointer; }
  select:hover { color: var(--ink); }
  option { background: var(--canvas); }
  .files { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--sp-2); }
  .files li { display: flex; align-items: center; gap: var(--sp-3); padding: var(--sp-2) var(--sp-3); border-radius: var(--r-sm); background: var(--surface); max-width: 320px; }
  .files img { width: 48px; height: 48px; object-fit: cover; border-radius: 4px; }
  .files span { min-width: 0; display: flex; flex-direction: column; line-height: 1.35; }
  .files b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  /* The answer, which arrives as HTML */
  .text { line-height: 1.65; overflow-wrap: anywhere; }
  .text :global(> *) { margin: 0 0 0.8em; }
  .text :global(> *:last-child) { margin-bottom: 0; }
  .text :global(:is(h1, h2, h3, h4, h5, h6)) { font-size: 20px; font-weight: 500; letter-spacing: -0.01em; line-height: 1.35; margin: 1.2em 0 0.5em; }
  .text :global(h1) { font-size: 26px; font-weight: 300; }
  .text :global(h2) { font-size: 23px; font-weight: 400; }
  .text :global(> :is(h1, h2, h3):first-child) { margin-top: 0; }
  .text :global(:is(ul, ol)) { padding-left: 1.4em; }
  .text :global(li > :is(ul, ol)) { margin: 0; }
  .text :global(a) { text-decoration: underline; text-underline-offset: 3px; }
  .text :global(blockquote) { padding-left: var(--sp-4); border-left: 1px solid var(--line); color: var(--ink-2); }
  .text :global(hr) { border: 0; border-top: 1px solid var(--line); }
  .text :global(table) { display: block; width: fit-content; max-width: 100%; overflow-x: auto; border-collapse: collapse; font-size: 15px; }
  .text :global(:is(th, td)) { padding: 6px var(--sp-4) 6px 0; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; overflow-wrap: normal; }
  .text :global(th) { font-weight: 500; }
  .text :global([align='right']) { text-align: right; }
  .text :global([align='center']) { text-align: center; }
  .text :global(code) { font-size: 0.86em; padding: 1px 5px; border-radius: 4px; background: var(--surface); }
  .text :global(.block) { border-radius: var(--r-sm); background: var(--surface); }
  .text :global(.block > p) { display: flex; justify-content: space-between; padding: 6px var(--sp-4) 0; font-size: 13px; color: var(--ink-2); }
  .text :global(.block button:hover) { color: var(--ink); }
  .text :global(pre) { margin: 0; padding: var(--sp-2) var(--sp-4) var(--sp-3); overflow-x: auto; line-height: 1.5; }
  .text :global(pre code) { padding: 0; background: none; font-size: 14px; overflow-wrap: normal; }
  .text :global(.math) { overflow-x: auto; overflow-y: hidden; }
  .text :global(.katex-display) { margin: 0.4em 0; }
  .text :global(.katex-error) { color: inherit !important; font-family: var(--mono); font-size: 0.86em; }
  .text :global(:is(.hljs-comment, .hljs-quote, .hljs-meta)) { color: var(--ink-2); }
  .text :global(:is(.hljs-string, .hljs-number, .hljs-literal, .hljs-regexp, .hljs-addition, .hljs-attr)) { color: var(--accent); }
  .text :global(.hljs-deletion) { color: var(--red); }
  .text :global(:is(.hljs-keyword, .hljs-title, .hljs-name, .hljs-selector-tag, .hljs-section)) { font-weight: 600; }

  @media (max-width: 900px) { aside { width: 150px; } main { gap: var(--sp-5); } .bar-row { gap: var(--sp-4); } }
</style>
