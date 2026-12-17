<script>
  import { slide } from 'svelte/transition';
  import { act, api, app, gb, load, refresh } from './app.svelte.js';
  import Toggle from './Toggle.svelte';

  let { m } = $props();
  let saved = $state(false), changed = $state(false), sure = $state(false);
  const CONTEXTS = [16384, 32768, 65536, 131072, 262144];
  const engine = $derived(app.status?.engine);
  const loaded = $derived(engine?.model === m.id && engine.state !== 'error');
  const stale = $derived(loaded && (changed || engine.context !== m.settings.context));
  const speeds = $derived(Object.entries(m.speeds ?? {}).sort((a, b) => a[0] - b[0]));
  const k = (c) => `${Math.round(c / 1024)}K`;

  async function save(patch) {
    saved = false;
    await act(async () => {
      await api('/api/settings/' + m.id, 'PUT', patch);
      saved = true;
      changed ||= loaded;
      await refresh();
    });
  }
</script>

<div class="panel" transition:slide={{ duration: 200 }}>
  <div class="row">
    <div><b>context</b><p class="muted small">How much text the model sees at once. Agents need 64K. More context uses more memory, which can slow answers.</p></div>
    <div class="segmented" role="group" aria-label="Context">
      {#each CONTEXTS.filter((c) => c <= m.context_max) as c}
        <button aria-pressed={m.settings.context === c} onclick={() => save({ context: c })}>{k(c)}</button>
      {:else}<span class="muted">{k(m.settings.context)}</span>{/each}
    </div>
  </div>
  {#if speeds.length}
    <div class="row">
      <div><b>measured here</b><p class="muted small num">{#each speeds as [c, s], i}{i ? ' · ' : ''}{k(c)}: {[s.generation && `writes ${s.generation}`, s.prefill && `reads ${s.prefill.toLocaleString()}`].filter(Boolean).join(', ')} tokens a second{/each}</p></div>
    </div>
  {/if}
  {#if m.spec}
    <div class="row">
      <div><b>speculative decoding</b><p class="muted small">
        {m.spec === 'draft-mtp' ? 'Guesses a few tokens ahead and checks them in one pass. Faster for code.'
          : 'A small second model guesses ahead and this one checks. Used only when both fit on the card.'}
      </p></div>
      <Toggle on={m.settings.spec} label="Speculative decoding" change={(spec) => save({ spec })} />
    </div>
  {/if}
  {#if m.engine !== 'trt' && m.engine !== 'basalt'}
    <div class="row">
      <div><b>extra flags</b><p class="muted small">For llama-server. They override Redline's own. Example: <code>--temp 0.6</code></p></div>
      <input class="field" value={m.settings.extra} placeholder="none" spellcheck="false" onchange={(e) => save({ extra: e.currentTarget.value })} aria-label="Extra llama-server flags" />
    </div>
  {/if}
  <div class="row end">
    {#if sure}
      <p>Delete {gb(m.bytes)} from this PC?</p>
      <button class="pill quiet" onclick={() => (sure = false)}>keep</button>
      <button class="pill quiet danger" onclick={() => act(() => api('/api/library/' + m.id, 'DELETE').then(refresh))}>delete</button>
    {:else}
      <p class="muted small" role="status">{stale ? 'Saved. Reload the model to use it.' : saved ? 'Saved.' : ''}</p>
      {#if stale}<button class="pill quiet primary" onclick={() => { changed = false; load(m.id); }}>reload</button>{/if}
      <button class="pill quiet" onclick={() => (sure = true)}>delete model</button>
    {/if}
  </div>
</div>

<style>
  .panel { padding: 0 0 var(--sp-4) var(--sp-5); margin-left: 2px; border-left: 1px solid var(--line); }
  .end { align-items: center; gap: var(--sp-5); }
  .end > p { flex: 1; }
  .field { width: min(320px, 40vw); }
</style>
