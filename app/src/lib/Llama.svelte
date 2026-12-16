<script>
  import { act, api, app } from './app.svelte.js';

  let { update = false } = $props(); // offer newer builds too
  const llama = $derived(app.status?.llama);
</script>

<div class="row">
  <div>
    <b>llama.cpp</b>
    {#if llama?.installing}
      <p class="muted small num">{llama.tag ? 'Updating' : 'Installing'}, {Math.round(llama.progress * 100)}%</p>
      <span class="bar" role="progressbar" aria-label="llama.cpp" aria-valuenow={Math.round(llama.progress * 100)}><span style="width: {llama.progress * 100}%"></span></span>
    {:else}
      <p class="muted small">{llama?.tag ? `Build ${llama.tag.split('-')[0]}, ${llama.kind === 'vulkan' ? 'for any graphics card or none' : 'for NVIDIA cards'}.` : 'Not installed.'} It runs any GGUF model.</p>
      {#if llama?.error}<p class="error-text small">{llama.error}</p>{/if}
    {/if}
  </div>
  {#if llama && !llama.installing && (update || !llama.tag)}
    <button class="pill quiet" class:primary={!llama.tag} onclick={() => act(() => api('/api/llama', 'POST'))}>{llama.error ? 'try again' : llama.tag ? 'update' : 'install'}</button>
  {/if}
</div>
