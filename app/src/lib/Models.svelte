<script>
  import { slide } from 'svelte/transition';
  import { api, app, fitText, gb, nameOf } from './app.svelte.js';

  let library = $state([]);
  let picks = $state(null); // GET /api/catalog
  let kind = $state('llama'); // which engine's picks are listed
  let query = $state('');
  let results = $state(null);
  let open = $state(null); // repo whose quants are listed
  let quants = $state(null);
  let error = $state('');
  let confirm = $state(null); // model id waiting for a second click on delete

  const engine = $derived(app.status?.engine);
  const llama = $derived(app.status?.llama);
  const downloads = $derived((app.status?.downloads ?? []).filter((d) => d.status !== 'done'));

  const trt = $derived(app.status?.trt);
  const refresh = () => Promise.all([api('/api/library').then((l) => (library = l)), api('/api/catalog').then((c) => (picks = c))]).catch((e) => (error = e.message));
  const busy = $derived(new Set(downloads.filter((d) => d.status === 'downloading').map((d) => d.id)));
  // re-read the library when a download finishes or the loaded model changes
  const finished = $derived((app.status?.downloads ?? []).filter((d) => d.status === 'done').length);
  $effect(() => { finished; engine?.model; engine?.state; trt?.installed; refresh(); });

  async function act(fn) {
    error = '';
    try { await fn(); } catch (e) { error = e.message; }
    refresh();
  }
  async function find(e) {
    e.preventDefault();
    if (!query.trim()) return;
    open = null;
    results = 'searching';
    await act(async () => (results = await api('/api/search?q=' + encodeURIComponent(query.trim()))));
    if (results === 'searching') results = null;
  }
  async function pick(repo) {
    if (open === repo) return (open = null);
    open = repo;
    quants = null;
    await act(async () => (quants = await api('/api/quants?repo=' + encodeURIComponent(repo))));
  }
  const speed = (r) => r && [r.tokens_per_s && `${r.tokens_per_s} tok/s`, r.prefill_per_s && `${r.prefill_per_s.toLocaleString()} prefill`].filter(Boolean).join(' · ');
</script>

<main class="page">
  <h1 class="display">models</h1>

  {#if llama && !llama.tag}
    <section class="note card">
      {#if llama.installing}
        <p>Installing llama.cpp for your GPU… {Math.round(llama.progress * 100)}%</p>
        <span class="bar"><span style="width: {llama.progress * 100}%"></span></span>
      {:else}
        <p>llama.cpp isn't installed. {llama.error ?? ''}</p>
        <button class="pill primary" onclick={() => act(() => api('/api/llama', 'POST'))}>install</button>
      {/if}
    </section>
  {/if}

  {#if engine}
    <p class="engine">
      {#if engine.state === 'ready'}<span class="accent">{engine.model}</span> loaded{#if engine.last_request}<span class="muted"> · last answer {speed(engine.last_request)}</span>{/if}
      {:else if engine.state === 'starting'}loading <span class="accent">{engine.model}</span>…
      {:else if engine.state === 'error'}<span class="error-text">{engine.model} failed to load</span>
      {:else}<span class="muted">No model loaded. OpenCode and Hermes load one when they ask for it.</span>{/if}
    </p>
    {#if engine.state === 'error'}<pre class="log">{engine.error}</pre>{/if}
  {/if}

  <section>
    <h2 class="eyebrow">on this PC</h2>
    {#if !library.length}<p class="muted">Nothing downloaded yet. Pick one below.</p>{/if}
    <ul class="rows">
      {#each library as m (m.id)}
        <li>
          <div class="what">
            <b>{nameOf(m)}</b>
            <span class="muted small">{m.engine === 'trt' ? 'TensorRT · ' : ''}{m.quant} · {gb(m.bytes)} · {fitText[m.fit] ?? ''} · {m.settings.context / 1024}K context</span>
          </div>
          {#if m.loaded || (engine?.model === m.id && engine.state === 'starting')}
            <button class="pill quiet" onclick={() => act(() => api('/api/unload', 'POST'))}>unload</button>
          {:else}
            <button class="pill quiet primary" onclick={() => act(() => api('/api/load', 'POST', { id: m.id }))}>load</button>
          {/if}
          <button class="pill quiet" onclick={() => { app.settingsFor = m.id; app.screen = 'settings'; }}>settings</button>
          <button class="pill quiet" onclick={() => (confirm === m.id ? act(() => api('/api/library/' + m.id, 'DELETE')).then(() => (confirm = null)) : (confirm = m.id))}>
            {confirm === m.id ? `delete ${gb(m.bytes)}?` : 'delete'}
          </button>
        </li>
      {/each}
      {#each downloads as d (d.id)}
        <li transition:slide>
          <div class="what">
            <b>{d.id}</b>
            <span class="muted small">
              {d.status === 'downloading' ? `${gb(d.done)} of ${gb(d.bytes)}` : d.status === 'error' ? d.error : 'cancelled'}
            </span>
            <span class="bar"><span style="width: {(d.done / (d.bytes || 1)) * 100}%"></span></span>
          </div>
          {#if d.status === 'downloading'}
            <button class="pill quiet" onclick={() => act(() => api('/api/downloads/' + d.id, 'DELETE'))}>cancel</button>
          {:else}
            <button class="pill quiet primary" onclick={() => act(() => api('/api/downloads', 'POST', { repo: d.repo, file: d.file }))}>resume</button>
          {/if}
        </li>
      {/each}
    </ul>
  </section>

  <section>
    <div class="head">
      <h2 class="eyebrow">picked for your card</h2>
      <div class="segmented" role="group" aria-label="Engine">
        <button aria-pressed={kind === 'llama'} onclick={() => (kind = 'llama')}>llama.cpp</button>
        <button aria-pressed={kind === 'trt'} onclick={() => (kind = 'trt')}>TensorRT</button>
      </div>
    </div>
    {#if kind === 'llama'}
      <p class="muted small">The best model we found in each size, with settings measured for it. Bigger models are smarter and slower.</p>
    {:else}
      <p class="muted small">NVIDIA's own engine. It reads long prompts much faster than llama.cpp, and runs only these models, which must fit on the card whole.</p>
      {#if trt && !trt.installed}
        <div class="note card">
          {#if trt.installing}
            <p>{trt.step}…</p>
            <span class="bar"><span style="width: {trt.progress * 100}%"></span></span>
            <p class="muted small">This takes 10 to 30 minutes, mostly downloading. You can keep using Redline.</p>
          {:else if picks?.trt.blocker}
            <p>{picks.trt.blocker}</p>
          {:else}
            <p>TensorRT runs in a small Linux environment that Redline sets up and can remove again. It takes about 18 GB, plus a copy of the model you last ran on it.</p>
            {#if trt.error}<p class="error-text small">{trt.error}</p>{/if}
            <button class="pill primary" onclick={() => act(() => api('/api/trt', 'POST'))}>{trt.error ? 'try again' : 'set up TensorRT'}</button>
          {/if}
        </div>
      {/if}
    {/if}
    <ul class="rows">
      {#each (picks?.models ?? []).filter((c) => c.engine === kind) as c (c.id)}
        <li class:dim={c.fit !== 'gpu' && c.fit !== 'partial'}>
          <span class="size num">{c.size}</span>
          <div class="what">
            <b>{c.name}</b>
            <span class="small">{c.note}</span>
            <span class="muted small">{c.quant} · {gb(c.bytes)} · {fitText[c.fit] ?? c.fit} · {c.context ? `${c.context / 1024}K context · ` : ''}{c.license}</span>
          </div>
          {#if c.downloaded}<span class="muted">downloaded</span>
          {:else if busy.has(c.id)}<span class="muted">downloading</span>
          {:else if (c.fit === 'gpu' || c.fit === 'partial') && (kind === 'llama' || trt?.installed)}
            <button class="pill quiet primary" onclick={() => act(() => api('/api/downloads', 'POST', { repo: c.repo, file: c.file }))}>download</button>
          {/if}
        </li>
      {/each}
    </ul>
  </section>

  <section>
    <h2 class="eyebrow">or search hugging face</h2>
    <form onsubmit={find}>
      <input class="field" placeholder="qwen, gemma, inkling…" bind:value={query} aria-label="Search GGUF models" />
      <button class="pill primary">search</button>
    </form>
    {#if results === 'searching'}<p class="muted">Searching…</p>
    {:else if results?.length === 0}<p class="muted">No GGUF models match.</p>
    {:else if results}
      <ul class="rows">
        {#each results as r (r.repo)}
          <li class="result">
            <button class="what" onclick={() => pick(r.repo)} aria-expanded={open === r.repo}>
              <b>{r.repo}</b>
              <span class="muted small">{(r.downloads ?? 0).toLocaleString()} downloads</span>
            </button>
          </li>
          {#if open === r.repo}
            <li class="quants" transition:slide>
              {#if !quants}<p class="muted">Reading the repo…</p>{:else if !quants.length}<p class="muted">No GGUF files in this repo.</p>{/if}
              {#each quants ?? [] as q (q.file)}
                <div class="quant" class:dim={q.fit === 'too big'}>
                  <span class="q">{q.quant}</span>
                  <span class="muted small">{gb(q.bytes)} · {fitText[q.fit] ?? ''}</span>
                  {#if q.downloaded}<span class="muted small">downloaded</span>
                  {:else}<button class="pill quiet primary" onclick={() => act(() => api('/api/downloads', 'POST', { repo: r.repo, file: q.file }))}>download</button>{/if}
                </div>
              {/each}
            </li>
          {/if}
        {/each}
      </ul>
    {/if}
  </section>
  {#if error}<p class="error">{error}</p>{/if}
</main>

<style>
  .page { max-width: 1040px; margin: 0 auto; padding: var(--sp-6) var(--pad) var(--sp-8); display: flex; flex-direction: column; gap: var(--sp-6); }
  h1 { margin: 0; font-size: clamp(64px, 8vw, 112px); }
  h2 { margin: 0 0 var(--sp-2); }
  p { margin: 0; }
  .small { font-size: 13px; }
  .note { margin: var(--sp-3) 0; padding: var(--sp-4) var(--sp-5); align-items: flex-start; display: flex; flex-direction: column; gap: var(--sp-3); }
  .engine { font-size: 20px; font-weight: 300; }
  .error-text { color: #ff6b5b; }
  .log { margin: 0; padding: var(--sp-3) var(--sp-4); background: var(--surface); border-radius: var(--r-sm); font-size: 12px; white-space: pre-wrap; max-height: 180px; overflow: auto; }
  .rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
  .rows > li { display: flex; align-items: center; gap: var(--sp-5); padding: var(--sp-2) 0; border-bottom: 1px solid var(--line); }
  .what { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; text-align: left; }
  .what b { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .what .bar { margin-top: var(--sp-1); }
  .result .what { min-height: var(--hit); justify-content: center; }
  .head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0 var(--sp-5); }
  .size { width: 64px; font-size: 26px; font-weight: 200; letter-spacing: -0.03em; }
  .head + p { margin-bottom: var(--sp-3); }
  .quants { flex-direction: column; align-items: stretch !important; padding-left: var(--sp-5) !important; }
  .quant { display: flex; align-items: center; gap: var(--sp-4); min-height: var(--hit); }
  .quant .q { width: 160px; }
  .quant .muted:first-of-type { flex: 1; }
  .dim { opacity: 0.45; }
  form { display: flex; gap: var(--sp-4); align-items: center; }
  form .field { flex: 1; }
  .error { background: var(--surface); padding: var(--sp-3) var(--sp-4); border-radius: var(--r-sm); font-size: 14px; }
</style>
