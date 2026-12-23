<script>
  import { slide } from 'svelte/transition';
  import { act, api, app, download, fitText, gb, load, nameOf, unload } from './app.svelte.js';
  import { room, runs, suggest } from './suggest.js';
  import Download from './Download.svelte';
  import Llama from './Llama.svelte';
  import ModelSettings from './ModelSettings.svelte';
  import AddOn from './AddOn.svelte';

  let tab = $state('picks'); // picks | trending | basalt | trt | search
  let opened = $state(null); // model id whose settings are open
  let query = $state('');
  let kind = $state('gguf'); // what the search looks for: 'gguf' or 'basalt'
  let results = $state(null), searching = $state(false);
  let repo = $state(null), quants = $state(null); // the search result that's open, and its files

  const engine = $derived(app.status?.engine), llama = $derived(app.status?.llama);
  const free = $derived(app.status?.pc?.disk_free ?? Infinity);
  const downloads = $derived((app.status?.downloads ?? []).filter((d) => d.status !== 'done'));
  const busy = $derived(new Set(downloads.filter((d) => d.status === 'downloading').map((d) => d.id)));
  const picks = $derived((app.picks?.models ?? []).filter((c) => c.engine === (tab === 'picks' ? 'llama' : tab)));
  const best = $derived(suggest(app.picks?.models ?? [], free)[0]);
  const failed = $derived(engine?.state === 'error' ? app.library?.find((m) => m.id === engine.model) : null);
  // the same model on llama.cpp, which needs less system memory: offered when Basalt has no room
  const other = $derived(failed?.engine === 'basalt' ? app.library.find((m) => m.engine !== 'basalt' && m.engine !== 'trt' && m.base && m.base === failed.base) : null);
  const engines = { trt: 'TensorRT · ', basalt: 'Basalt · ' };
  const K = (c) => `${Math.round(c / 1024)}K context`;

  async function find(e) {
    e.preventDefault();
    if (!query.trim()) return;
    repo = results = null;
    searching = true;
    await act(async () => (results = await api(`/api/search?for=${kind}&q=${encodeURIComponent(query.trim())}`)));
    searching = false;
  }
  async function pick(r) {
    if (repo === r) return (repo = null);
    repo = r;
    quants = null;
    await act(async () => { const q = await api('/api/quants?repo=' + encodeURIComponent(r)); if (repo === r) quants = q; });
    if (app.error && repo === r) repo = null;
  }
  const tabs = [['picks', 'picked for this PC'], ['trending', 'trending'], ['basalt', 'Basalt'], ['trt', 'TensorRT'], ['search', 'search Hugging Face']];
  async function show(key) {
    tab = key;
    if (key === 'trending') await act(async () => (app.trending = await api('/api/trending')));
  }
  const on = { llama: 'llama.cpp', basalt: 'Basalt', trt: 'TensorRT' };
  const how = (c) => [c.quant, gb(c.bytes), fitText[c.fit] ?? c.fit];
  const date = (d) => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
</script>

{#snippet get(m, r = m)}
  {#if m.downloaded || app.library?.some((x) => x.id === m.id)}<span class="muted small">on this PC</span>
  {:else if busy.has(m.id)}<span class="muted small">downloading</span>
  {:else if !room(m, free)}<span class="muted small">not enough disk space</span>
  {:else if runs(m)}<button class="pill quiet primary" aria-label="Download {r.name ?? r.repo} {m.quant}" onclick={() => download({ repo: r.repo, file: m.file })}>download</button>{/if}
{/snippet}

{#snippet now(c)}
  {#if c.short && runs(c)}<span class="error-text small">Right now it needs {(Math.ceil(c.short * 10) / 10).toFixed(1)} GB more free {c.of === 'card' ? 'memory on the card' : 'system memory'}.</span>{/if}
{/snippet}

<main class="page">
  <h1 class="display">models</h1>

  {#if llama && !llama.tag}<section><Llama /></section>{/if}

  {#if engine?.state === 'error'}
    <section class="failed" role="alert">
      <div class="row">
        <div><b class="error-text">{failed ? nameOf(failed) : engine.model} didn't load</b></div>
        {#if failed}<button class="pill quiet" onclick={() => (opened = failed.id)}>settings</button>{/if}
        <button class="pill quiet" onclick={unload}>dismiss</button>
        {#if other}<button class="pill quiet primary" onclick={() => load(other.id)}>use llama.cpp instead</button>{/if}
        {#if failed}<button class="pill quiet" class:primary={!other} onclick={() => load(failed.id)}>try again</button>{/if}
      </div>
      <pre>{engine.error}</pre>
    </section>
  {/if}

  {#if downloads.length}
    <section>
      <h2>downloads</h2>
      <ul class="rows">
        {#each downloads as d (d.id)}<li transition:slide><Download {d} /></li>{/each}
      </ul>
    </section>
  {/if}

  <section>
    <h2>on this PC</h2>
    {#if app.library?.length === 0}<p class="muted">{downloads.length ? 'Your first model shows up here when its download is done.' : 'Nothing yet. Pick a model below.'}</p>{/if}
    <ul class="rows">
      {#each app.library ?? [] as m (m.id)}
        {@const on = engine?.model === m.id && engine.state !== 'error'}
        <li>
          <div class="row">
            <div class="what">
              <b class:accent={on}>{nameOf(m)}</b>
              <span class="muted small">{engines[m.engine] ?? ''}{m.quant} · {gb(m.bytes)} · {K(m.settings.context)}{m.fit === 'gpu' ? '' : ` · ${fitText[m.fit] ?? m.fit}`}</span>
            </div>
            <button class="pill quiet" class:ink={opened === m.id} aria-expanded={opened === m.id} aria-label="Settings for {nameOf(m)} {m.quant}" onclick={() => (opened = opened === m.id ? null : m.id)}>settings</button>
            {#if on}<button class="pill quiet do" aria-label="Unload {nameOf(m)} {m.quant}" onclick={unload}>{engine.state === 'starting' ? 'cancel' : 'unload'}</button>
            {:else}<button class="pill quiet primary do" aria-label="Load {nameOf(m)} {m.quant}" onclick={() => load(m.id)}>load</button>{/if}
          </div>
          {#if opened === m.id}<ModelSettings {m} />{/if}
        </li>
      {/each}
    </ul>
  </section>

  <section>
    <h2>get more</h2>
    <div class="segmented tabs" role="group" aria-label="Where from">
      {#each tabs as [key, label]}<button aria-pressed={tab === key} onclick={() => show(key)}>{label}</button>{/each}
    </div>

    {#if tab === 'search'}
      <form onsubmit={find}>
        <input class="field" type="search" placeholder="qwen, gemma, gpt-oss" bind:value={query} aria-label="Search models on Hugging Face" />
        {#if app.status?.basalt?.installed}
          <div class="segmented" role="group" aria-label="For which engine">
            {#each [['gguf', 'llama.cpp'], ['basalt', 'Basalt']] as [k, label]}<button type="button" aria-pressed={kind === k} onclick={(e) => { kind = k; find(e); }}>{label}</button>{/each}
          </div>
        {/if}
        <button class="pill primary" disabled={searching}>search</button>
      </form>
      {#if searching}<p class="muted" role="status">Searching…</p>
      {:else if results?.length === 0}<p class="muted" role="status">No models match.</p>{/if}
      <ul class="rows">
        {#each results ?? [] as r (r.repo)}
          <li>
            <button class="row repo" onclick={() => pick(r.repo)} aria-expanded={repo === r.repo}>
              <b>{r.repo}</b><span class="muted small num">{(r.downloads ?? 0).toLocaleString()} downloads</span>
            </button>
            {#if repo === r.repo}
              <div class="quants" transition:slide={{ duration: 200 }}>
                {#if !quants}<p class="muted small">Reading the file list…</p>{:else if !quants.length}<p class="muted small">No files in this one that Redline can run.</p>{/if}
                {#each quants ?? [] as q (q.file)}
                  <div class="quant" class:dim={!runs(q)}>
                    <span class="q">{q.quant}</span>
                    <span class="muted small num">{gb(q.bytes)} · {fitText[q.fit] ?? q.fit}</span>
                    {@render get(q, r)}
                  </div>
                {/each}
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    {:else if tab === 'trending'}
      <p class="muted small intro">What people are trying on Hugging Face right now, from the last three months, with the best way to run each one on this PC.</p>
      {#if !app.trending && !app.error}<p class="muted" role="status">Looking…</p>{/if}
      <ul class="rows">
        {#each app.trending ?? [] as t (t.base)}
          {@const w = t.way}
          <li class="row" class:dim={!w}>
            <div class="what">
              <b>{t.name}</b>
              <span class="muted small">{t.maker} · {date(t.released)}</span>
              {#if w}
                <span class="small">{on[w.engine]}: {how(w).join(' · ')}{w.bits && w.bits < 4 ? w.bits < 3 ? '. Squeezed hard to fit, expect mistakes' : '. Squeezed to fit, a little less exact' : ''}</span>
                {@render now(w)}
              {:else}<span class="small">{t.why}</span>{/if}
            </div>
            {#if t.old}<span class="muted small">needs a newer llama.cpp</span>{#if !llama?.installing}<button class="pill quiet primary" onclick={() => act(() => api('/api/llama', 'POST'))}>update it</button>{/if}
            {:else if w && w.engine !== 'llama' && !app.status?.[w.engine]?.installed}<button class="pill quiet primary" onclick={() => show(w.engine)}>set up {on[w.engine]}</button>
            {:else if w}{@render get(w)}{/if}
          </li>
        {/each}
      </ul>
    {:else}
      {#if tab !== 'picks' && app.status?.[tab] && (!app.status[tab].installed || app.status[tab].outdated)}<AddOn id={tab} />
      {:else}<p class="muted small intro">{tab === 'trt' ? "These run on NVIDIA's own engine and must fit on the card whole." : tab === 'basalt' ? 'Every model Basalt runs, for RTX 50 cards. Copies made by other people are in the search.' : 'The best model we found in each size, with settings we measured for it. Bigger models are smarter and slower.'}</p>{/if}
      <ul class="rows">
        {#each picks as c (c.id)}
          <li class="row" class:dim={!runs(c)}>
            <span class="size num">{c.size}</span>
            <div class="what">
              <b>{c.name}{#if c === best && !c.downloaded}<span class="accent small best">best for this PC</span>{/if}</b>
              <span class="small">{c.note}</span>
              <span class="muted small">{how(c).join(' · ')} · {c.license}{c.tested === false && runs(c) ? ' · not tested by us' : ''}</span>
              {@render now(c)}
            </div>
            {#if tab === 'picks' || app.status?.[tab]?.installed}{@render get(c)}{/if}
          </li>
        {:else}<li class="muted small">{app.offline ? '' : 'Looking at this PC…'}</li>{/each}
      </ul>
    {/if}
  </section>
</main>

<style>
  .failed pre { margin: 0; padding: var(--sp-3) var(--sp-4); background: var(--surface); border-radius: var(--r-sm); font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 40vh; overflow: auto; user-select: text; }
  .do { min-width: 56px; justify-content: flex-end; }
  .tabs { font-size: 18px; margin-bottom: var(--sp-2); }
  .intro { margin-bottom: var(--sp-2); }
  .size { width: 56px; font-size: 26px; font-weight: 200; letter-spacing: -0.03em; }
  .best { margin-left: var(--sp-3); font-weight: 400; }
  .repo { width: 100%; min-height: var(--hit); justify-content: space-between; align-items: center; text-align: left; }
  .repo b { overflow-wrap: anywhere; }
  .quants { padding: 0 0 var(--sp-3) var(--sp-5); }
  .quant { display: flex; align-items: center; gap: var(--sp-4); min-height: var(--hit); }
  .q { width: 150px; overflow-wrap: anywhere; }
  .quant .num { flex: 1; }
  .dim { opacity: 0.5; }
  form { display: flex; gap: var(--sp-4); align-items: center; margin-bottom: var(--sp-3); }
  form .field { flex: 1; min-width: 0; }
</style>
