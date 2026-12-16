<script>
  import { act, api, download, gb, nameOf } from './app.svelte.js';

  let { d } = $props();
  let last = null, rate = $state(0); // bytes a second, smoothed over a few readings
  $effect(() => {
    const now = { at: Date.now(), done: d.done };
    if (last && now.at - last.at < 1000) return;
    if (last && d.status === 'downloading') rate = (rate || (now.done - last.done) / (now.at - last.at) * 1000) * 0.7 + (now.done - last.done) / (now.at - last.at) * 300;
    last = now;
  });
  const left = $derived.by(() => {
    if (d.status !== 'downloading' || rate < 1e5) return '';
    const s = (d.bytes - d.done) / rate;
    return ` · ${gb(rate)}/s · ${s < 60 ? 'under a minute' : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`} left`;
  });
</script>

<div class="row">
  <div class="what">
    <b>{d.file ? d.file.split('/').pop().replace(/\.gguf$/, '') : nameOf(d)}</b>
    <span class="muted small num">
      {#if !d.bytes}starting…{:else}{gb(d.done)} of {gb(d.bytes)}{left}{/if}{d.status === 'cancelled' ? ' · stopped' : ''}
    </span>
    {#if d.status === 'error'}<span class="error-text small">{d.error}</span>{/if}
    <span class="bar" role="progressbar" aria-label="Download" aria-valuenow={Math.round((d.done / (d.bytes || 1)) * 100)}><span style="width: {(d.done / (d.bytes || 1)) * 100}%"></span></span>
  </div>
  {#if d.status === 'downloading'}
    <button class="pill quiet" onclick={() => act(() => api('/api/downloads/' + d.id, 'DELETE'))}>cancel</button>
  {:else}
    <button class="pill quiet" onclick={() => act(() => api('/api/downloads/' + d.id, 'DELETE'))}>discard</button>
    <button class="pill quiet primary" onclick={() => download(d)}>resume</button>
  {/if}
</div>
