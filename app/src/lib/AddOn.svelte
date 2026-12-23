<script>
  import { act, api, app } from './app.svelte.js';

  // An engine the user can add. remove: offer to take it off again
  let { id, remove = false } = $props();
  const about = {
    trt: { name: 'TensorRT-LLM', time: ' This takes 10 to 30 minutes. You can keep using Redline.', where: 'Installed, in a Linux environment of its own.', frees: '18 GB',
      what: "Optional. NVIDIA's own engine reads long prompts faster than llama.cpp and runs a short list of models.", cost: 'Setting it up takes 18 GB and 10 to 30 minutes.' },
    basalt: { name: 'Basalt', time: '', where: 'Installed.', frees: '360 MB',
      what: 'Optional. An engine for RTX 50 cards, which reads about three times as fast as llama.cpp and writes faster too.', cost: 'Setting it up takes 360 MB and about a minute.' },
  };
  const a = $derived(about[id]);
  let sure = $state(false), removing = $state(false);
  const engine = $derived(app.status?.[id]);
  const blocker = $derived(app.picks?.[id]?.blocker);

  async function drop() {
    removing = true;
    await act(() => api('/api/' + id, 'DELETE'));
    removing = sure = false;
  }
</script>

<div class="row">
  <div>
    <b>{a.name}</b>
    {#if engine?.installing}
      <p class="muted small">{engine.step ?? 'starting'}…{a.time}</p>
      <span class="bar" role="progressbar" aria-label={a.name} aria-valuenow={Math.round(engine.progress * 100)}><span style="width: {engine.progress * 100}%"></span></span>
    {:else if engine?.installed}
      {#if engine.error}<p class="error-text small">{engine.error}</p>{/if}
      <p class="muted small">{a.where}{engine.outdated ? ' A newer version runs more models. The update takes about a minute.' : ''}{sure ? ` Removing it frees about ${a.frees}. Its models stay until you delete them.` : ''}</p>
    {:else}
      <p class="muted small">{a.what}
        {#if blocker}{blocker}{:else}{a.cost}{/if}</p>
      {#if engine?.error}<p class="error-text small">{engine.error}</p>{/if}
    {/if}
  </div>
  {#if engine?.outdated && !engine.installing && !sure}<button class="pill quiet primary" onclick={() => act(() => api('/api/' + id, 'POST'))}>{engine.error ? 'try again' : 'update'}</button>{/if}
  {#if engine?.installed && remove && !engine.installing}
    {#if sure}
      <button class="pill quiet" disabled={removing} onclick={() => (sure = false)}>keep</button>
      <button class="pill quiet danger" disabled={removing} onclick={drop}>{removing ? 'removing…' : 'remove it'}</button>
    {:else}<button class="pill quiet" onclick={() => (sure = true)}>remove</button>{/if}
  {:else if engine && !engine.installed && !engine.installing && app.picks && !blocker}
    <button class="pill quiet primary" onclick={() => act(() => api('/api/' + id, 'POST'))}>{engine.error ? 'try again' : 'set up'}</button>
  {/if}
</div>
