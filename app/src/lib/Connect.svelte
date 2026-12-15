<script>
  import { api } from './app.svelte.js';

  let c = $state(null);
  let phone = $state(null);
  let busy = $state('');
  let error = $state('');
  let copied = $state(false);

  const refresh = () => api('/api/connect').then((x) => (c = x)).catch((e) => (error = e.message));
  refresh();
  api('/api/phone').then((p) => (phone = p)).catch(() => {});

  async function run(which, method) {
    busy = which;
    error = '';
    try { await api('/api/connect/' + which, method); } catch (e) { error = e.message; }
    busy = '';
    refresh();
  }
  function copy() {
    navigator.clipboard.writeText(c.url);
    copied = true;
    setTimeout(() => (copied = false), 1500);
  }
</script>

<main class="page">
  <h1 class="display">connect</h1>
  {#if c}
    <p class="lead">
      Any app that speaks the OpenAI API can use <code>{c.url}</code>
      <button class="pill quiet" onclick={copy}>{copied ? 'copied' : 'copy'}</button>
    </p>

    {#each [['opencode', 'OpenCode', 'Adds a provider named peregrine to your opencode.json with every downloaded model. Pick one with /models.'], ['cline', 'Cline', 'Adds a provider named Redline to the Cline app and CLI, with each model\'s context size so Cline shows the context meter and compacts on time. Restart Cline after connecting.'], ['hermes', 'Hermes Agent', 'Adds a provider named peregrine to Hermes for Windows. Models need 64K of context.']] as [key, name, what]}
      {@const s = c[key]}
      <section class="row">
        <div>
          <b>{name}</b>
          <span class="state" class:on={s.connected}>{s.connected ? 'connected' : s.installed ? 'not connected' : 'not installed'}</span>
          <p class="muted small">{what}{#if key === 'hermes' && s.connected} Run <code>{s.use}</code>.{/if}</p>
        </div>
        {#if s.installed}
          <button class="pill quiet primary" disabled={!!busy} onclick={() => run(key, 'POST')}>{busy === key ? 'working…' : s.connected ? 'refresh models' : 'connect'}</button>
          {#if s.connected}<button class="pill quiet" disabled={!!busy} onclick={() => run(key, 'DELETE')}>disconnect</button>{/if}
        {/if}
      </section>
    {/each}
  {/if}

  {#if phone}
    <section class="phone card">
      <div>
        <b>phone</b>
        <p class="muted small">
          Open Redline Remote on the same Wi-Fi: it finds this PC by itself and asks for this code once. Away from home,
          turn on Tailscale on both and it reconnects on its own.
          {#if phone.harnesses.some((h) => !h.installed)}Not installed here: {phone.harnesses.filter((h) => !h.installed).map((h) => h.name).join(', ')}.{/if}
        </p>
      </div>
      <span class="code num">{phone.code}</span>
    </section>
  {/if}
  {#if error}<p class="error">{error}</p>{/if}
</main>

<style>
  .page { max-width: 1040px; margin: 0 auto; padding: var(--sp-6) var(--pad) var(--sp-8); display: flex; flex-direction: column; gap: var(--sp-6); }
  h1 { margin: 0; font-size: clamp(64px, 8vw, 112px); }
  p { margin: 0; line-height: 1.55; }
  .lead { font-size: 20px; font-weight: 300; display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-3); }
  .lead code { font-size: 16px; }
  .small { font-size: 13px; }
  .row { display: flex; align-items: flex-start; gap: var(--sp-5); }
  .row > div { flex: 1; display: flex; flex-direction: column; gap: var(--sp-1); }
  b { font-weight: 500; }
  .state { font-size: 13px; color: var(--ink-2); }
  .state.on { color: var(--accent); }
  code { font-size: 13px; }
  .phone { display: flex; align-items: center; gap: var(--sp-6); padding: var(--sp-5); }
  .phone > div { flex: 1; display: flex; flex-direction: column; gap: var(--sp-1); }
  .code { font-size: 40px; font-weight: 300; letter-spacing: 0.08em; color: var(--accent); }
  .error { background: var(--surface); padding: var(--sp-3) var(--sp-4); border-radius: var(--r-sm); font-size: 14px; }
</style>
