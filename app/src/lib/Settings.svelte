<script>
  import { api, app, nameOf, shell, inApp } from './app.svelte.js';

  let library = $state([]);
  let error = $state('');
  let saved = $state('');
  let atLogin = $state(null);
  let sure = $state(false);
  let removing = $state(false);
  api('/api/library').then((l) => {
    library = l;
    app.settingsFor ??= l[0]?.id;
  }).catch((e) => (error = e.message));
  shell('get_background').then((on) => (atLogin = on));

  const m = $derived(library.find((x) => x.id === app.settingsFor));
  const engine = $derived(app.status?.engine);
  const llama = $derived(app.status?.llama);
  const CONTEXTS = [16384, 32768, 65536, 131072, 262144];

  async function save(patch) {
    error = saved = '';
    try {
      m.settings = await api('/api/settings/' + m.id, 'PUT', patch);
      saved = engine?.model === m.id ? 'Saved. It applies when the model loads again.' : 'Saved.';
    } catch (e) { error = e.message; }
  }
  async function removeTrt() {
    if (!sure) return (sure = true);
    removing = true;
    try { await api('/api/trt', 'DELETE'); } catch (e) { error = e.message; }
    removing = sure = false;
  }
  async function toggleLogin() {
    try { await shell('set_background', { on: !atLogin }); atLogin = !atLogin; } catch (e) { error = String(e); }
  }
</script>

<main class="page">
  <h1 class="display">settings</h1>

  {#if library.length}
    <nav class="segmented models" aria-label="Model">
      {#each library as x (x.id)}
        <button aria-pressed={x.id === app.settingsFor} onclick={() => { app.settingsFor = x.id; saved = ''; }}>{nameOf(x)} {x.quant}</button>
      {/each}
    </nav>
  {:else}
    <p class="muted">Download a model first; its settings show up here.</p>
  {/if}

  {#if m}
    <section class="rows">
      <div class="row">
        <div><b>context</b><p class="muted small">How much text the model sees at once. OpenCode and Hermes need 64K. More takes VRAM, and llama.cpp moves model layers to system RAM to make room, which slows answers.</p></div>
        <div class="segmented">
          {#each CONTEXTS.filter((c) => c <= m.context_max) as c}
            <button aria-pressed={m.settings.context === c} onclick={() => save({ context: c })}>{c / 1024}K</button>
          {/each}
        </div>
      </div>
      {#if Object.keys(m.speeds ?? {}).length}
        <p class="muted small">Measured on this PC: {Object.entries(m.speeds).sort((a, b) => a[0] - b[0])
          .map(([c, s]) => `${c / 1024}K ${s.generation ?? '?'} tok/s` + (s.prefill ? ` (reads ${s.prefill.toLocaleString()} tok/s)` : '')).join(' · ')}</p>
      {/if}
      {#if m.spec}
        <div class="row">
          <div><b>speculative decoding</b><p class="muted small">
            {m.spec === 'draft-mtp' ? "Drafts a few tokens ahead with the model's own MTP head, then checks them in one pass. Faster for coding, where most drafts are right."
              : 'Drafts tokens with the small model that came with it. Used only when the whole model fits on the GPU; otherwise it slows things down.'}
          </p></div>
          <button class="pill quiet" class:primary={!m.settings.spec} onclick={() => save({ spec: !m.settings.spec })}>{m.settings.spec ? 'on, turn off' : 'turn on'}</button>
        </div>
      {/if}
      {#if m.engine !== 'trt'}<div class="row">
        <div><b>extra llama-server flags</b><p class="muted small">Added after Redline's own, so they win. For example <code>--temp 0.6</code> or <code>-ot exps=CPU</code>.</p></div>
        <input class="field" value={m.settings.extra} placeholder="none" onchange={(e) => save({ extra: e.currentTarget.value })} aria-label="Extra llama-server flags" />
      </div>{/if}
      {#if engine?.model === m.id}
        <button class="pill primary" onclick={() => api('/api/load', 'POST', { id: m.id }).then(() => (saved = 'Reloading…'))}>reload with these settings</button>
      {/if}
    </section>
  {/if}

  <section class="rows">
    <h2 class="eyebrow">redline</h2>
    {#if inApp}
      <div class="row">
        <div><b>start with windows</b><p class="muted small">Starts Redline in the tray when you sign in, so OpenCode, Hermes and the phone can reach it without opening this window. Closing the window always leaves it running; quit from the tray icon.</p></div>
        <button class="pill quiet" class:primary={!atLogin} disabled={atLogin === null} onclick={toggleLogin}>{atLogin ? 'on, turn off' : 'turn on'}</button>
      </div>
    {/if}
    <div class="row">
      <div><b>llama.cpp</b><p class="muted small">{llama?.installing ? `Updating… ${Math.round(llama.progress * 100)}%` : llama?.tag ? `Build ${llama.tag}, the official Windows CUDA release.` : 'Not installed.'} {llama?.error ?? ''}</p></div>
      <button class="pill quiet" disabled={llama?.installing} onclick={() => api('/api/llama', 'POST')}>update</button>
    </div>
    {#if app.status?.trt?.installed}
      <div class="row">
        <div><b>TensorRT-LLM</b><p class="muted small">Installed, in its own Linux environment. Removing it frees the space; its downloaded models stay until you delete them.</p></div>
        <button class="pill quiet" disabled={removing} onclick={removeTrt}>{removing ? 'removing…' : sure ? 'really remove it?' : 'remove'}</button>
      </div>
    {/if}
  </section>
  {#if saved}<p class="muted">{saved}</p>{/if}
  {#if error}<p class="error">{error}</p>{/if}
</main>

<style>
  .page { max-width: 1040px; margin: 0 auto; padding: var(--sp-6) var(--pad) var(--sp-8); display: flex; flex-direction: column; gap: var(--sp-6); }
  h1 { margin: 0; font-size: clamp(64px, 8vw, 112px); }
  h2 { margin: 0; }
  p { margin: 0; line-height: 1.55; }
  .small { font-size: 13px; }
  .models { font-size: 20px; }
  .rows { display: flex; flex-direction: column; gap: var(--sp-5); }
  .row { display: flex; align-items: flex-start; gap: var(--sp-6); }
  .row > div:first-child { flex: 1; display: flex; flex-direction: column; gap: var(--sp-1); }
  .row b { font-weight: 500; }
  .row .field { width: 320px; }
  code { font-size: 12px; }
  .error { background: var(--surface); padding: var(--sp-3) var(--sp-4); border-radius: var(--r-sm); font-size: 14px; }
</style>
