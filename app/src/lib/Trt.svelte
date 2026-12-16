<script>
  import { act, api, app } from './app.svelte.js';

  let { remove = false } = $props(); // offer to take it off again
  let sure = $state(false), removing = $state(false);
  const trt = $derived(app.status?.trt);
  const blocker = $derived(app.picks?.trt.blocker);

  async function drop() {
    removing = true;
    await act(() => api('/api/trt', 'DELETE'));
    removing = sure = false;
  }
</script>

<div class="row">
  <div>
    <b>TensorRT-LLM</b>
    {#if trt?.installing}
      <p class="muted small">{trt.step ?? 'starting'}… This takes 10 to 30 minutes. You can keep using Redline.</p>
      <span class="bar" role="progressbar" aria-label="TensorRT-LLM" aria-valuenow={Math.round(trt.progress * 100)}><span style="width: {trt.progress * 100}%"></span></span>
    {:else if trt?.installed}
      <p class="muted small">Installed, in a Linux environment of its own.{sure ? ' Removing it frees about 18 GB. Its models stay until you delete them.' : ''}</p>
    {:else}
      <p class="muted small">Optional. NVIDIA's own engine reads long prompts faster than llama.cpp and runs a short list of models.
        {#if blocker}{blocker}{:else}Setting it up takes 18 GB and 10 to 30 minutes.{/if}</p>
      {#if trt?.error}<p class="error-text small">{trt.error}</p>{/if}
    {/if}
  </div>
  {#if trt?.installed && remove}
    {#if sure}
      <button class="pill quiet" disabled={removing} onclick={() => (sure = false)}>keep</button>
      <button class="pill quiet danger" disabled={removing} onclick={drop}>{removing ? 'removing…' : 'remove it'}</button>
    {:else}<button class="pill quiet" onclick={() => (sure = true)}>remove</button>{/if}
  {:else if trt && !trt.installed && !trt.installing && app.picks && !blocker}
    <button class="pill quiet primary" onclick={() => act(() => api('/api/trt', 'POST'))}>{trt.error ? 'try again' : 'set up'}</button>
  {/if}
</div>
