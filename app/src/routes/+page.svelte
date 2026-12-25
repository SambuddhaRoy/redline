<script>
  import '@fontsource-variable/inter';
  import '$lib/tokens.css';
  import { app, gb, nameOf, poll, refresh, setWelcome, shell, unload } from '$lib/app.svelte.js';
  import { update, watchUpdates, installUpdate } from '$lib/updater.svelte.js';
  import Agents from '$lib/Agents.svelte';
  import Chat from '$lib/Chat.svelte';
  import Models from '$lib/Models.svelte';
  import Phone from '$lib/Phone.svelte';
  import Settings from '$lib/Settings.svelte';
  import Wave from '$lib/Wave.svelte';
  import Welcome from '$lib/Welcome.svelte';

  poll();
  watchUpdates();
  let reason = $state(null); // why the service doesn't answer
  $effect(() => { if (app.offline) shell('service_error').then((e) => (reason = e)); });

  const s = $derived(app.status), engine = $derived(s?.engine), gpu = $derived(s?.gpu);
  // what changes the library or the picks: a download ends, a model loads or unloads, an engine or the card is found, the service comes back
  const key = $derived(s && !app.offline && [engine.model, engine.state, s.trt.installed, s.basalt.installed, s.llama.tag, s.gpu?.name, s.downloads.filter((d) => d.status === 'done').map((d) => d.id)].join());
  $effect(() => { if (key) refresh(); });
  $effect(() => { if (app.welcome === 'new' && app.library) setWelcome(app.library.length ? 'done' : 0); });

  const model = $derived(app.library?.find((m) => m.id === engine?.model));
  const name = $derived(model ? nameOf(model) : engine?.model);
  const last = $derived(engine?.state === 'ready' ? engine.last_request : null);
  const used = $derived(gpu?.used_mib ? gpu.used_mib / gpu.total_mib : null);
  const screens = ['models', 'chat', 'agents', 'phone', 'settings'];
  let view = $state();
  $effect(() => { app.screen; view?.scrollTo(0, 0); });
</script>

<Wave />
<div class="app">
  {#if !s || app.welcome === 'new'}
    <main class="down">
      <h1 class="display">starting</h1>
      <p class="muted" role="status">{reason ?? 'Waiting for the Redline service.'}</p>
    </main>
  {:else}
    {#if app.welcome !== 'done'}<Welcome />
    {:else}
      <header>
        <nav class="segmented" aria-label="Main">
          <span class="word">redline</span>
          {#each screens as x}<button aria-current={app.screen === x ? 'page' : undefined} onclick={() => (app.screen = x)}>{x}</button>{/each}
        </nav>
        {#if update.version}
          <button class="pill quiet primary" disabled={update.installing} onclick={installUpdate} title={update.error}>
            {update.installing ? 'updating…' : update.error ? 'update failed, try again' : `restart to update to ${update.version}`}</button>
        {/if}
      </header>
      <div class="view" bind:this={view}>
        {#if app.screen === 'models'}<Models />
        {:else if app.screen === 'chat'}<Chat />
        {:else if app.screen === 'settings'}<Settings />
        {:else}<main class="page"><h1 class="display">{app.screen}</h1>{#if app.screen === 'agents'}<Agents />{:else}<Phone />{/if}</main>{/if}
      </div>
    {/if}

    {#if app.error}
      <div class="strip problem" role="alert"><p class="error-text">{app.error}</p><button class="pill quiet" onclick={() => (app.error = '')}>dismiss</button></div>
    {/if}
    {#if app.offline}
      <div class="strip" role="alert"><p class="error-text">The Redline service isn't answering. {reason ?? 'Trying again.'}</p></div>
    {:else if app.welcome === 'done'}
      <footer class="strip" aria-label="Status">
        <p class="now">
          {#if engine.state === 'ready'}<span class="accent">{name}</span> <span class="muted">{Math.round(engine.context / 1024)}K</span>
          {:else if engine.state === 'starting'}loading {name}, {Math.max(0, Math.round((Date.now() - engine.since) / 1000))} s
          {:else if engine.state === 'error'}<span class="error-text">{name} didn't load</span>
          {:else}<span class="muted">no model loaded</span>{/if}
        </p>
        {#if last?.tokens_per_s}<span class="muted">wrote {last.tokens_per_s} tokens a second</span>{/if}
        {#if used !== null}
          <span class="muted mem" class:error-text={used > 0.96}>GPU {gb(gpu.used_mib * 2 ** 20)} of {Math.round(gpu.total_mib / 1024)} GB</span>
        {/if}
        {#if engine.state === 'ready'}<button class="pill quiet" onclick={unload}>unload</button>
        {:else if engine.state === 'starting'}<button class="pill quiet" onclick={unload}>cancel</button>
        {:else if engine.state === 'error'}<button class="pill quiet" onclick={() => { app.screen = 'models'; view?.scrollTo(0, 0); }}>see why</button>{/if}
      </footer>
    {/if}
  {/if}
</div>

<style>
  .app { position: relative; height: 100vh; display: flex; flex-direction: column; }
  header { min-height: 56px; padding: 0 var(--pad); display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0 var(--sp-5); }
  nav, nav button { font-size: 26px; }
  .word { font-weight: 400; margin-right: var(--sp-3); }
  .view { flex: 1; min-height: 0; overflow-y: auto; }
  .down { padding: var(--sp-7) var(--pad); display: flex; flex-direction: column; gap: var(--sp-5); }
  .down p { max-width: 640px; white-space: pre-line; user-select: text; }
  .strip { flex: none; min-height: 52px; padding: 0 var(--pad); display: flex; align-items: center; gap: var(--sp-5); border-top: 1px solid var(--line); background: var(--canvas); font-size: 14px; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .now { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; font-size: 16px; }
  .strip p.error-text { flex: 1; padding: var(--sp-3) 0; white-space: pre-line; overflow-wrap: anywhere; max-height: 30vh; overflow: auto; user-select: text; }
</style>
