<script>
  import { api } from './app.svelte.js';

  let c = $state(null);
  let phone = $state(null);
  let busy = $state('');
  let error = $state('');
  let copied = $state('');
  let fresh = $state([]); // connected by themselves since the last visit

  const names = new Intl.ListFormat('en');
  const here = $derived(c?.harnesses.filter((h) => h.installed || h.connected) ?? []);
  const missing = $derived(c?.harnesses.filter((h) => !h.installed && !h.connected) ?? []);
  const news = $derived(here.filter((h) => h.connected && fresh.includes(h.id)));

  async function refresh() {
    try {
      c = await api('/api/connect');
      if (c.fresh.length) { fresh = [...fresh, ...c.fresh]; await api('/api/connect', 'PUT', { seen: true }); }
    } catch (e) { error = e.message; }
  }
  $effect(() => {
    refresh();
    const t = setInterval(() => { if (!busy) refresh(); }, 5000);
    return () => clearInterval(t);
  });
  api('/api/phone').then((p) => (phone = p)).catch(() => {});

  async function run(name, ...calls) { // calls: [path, method, body]
    busy = name;
    error = '';
    const failed = []; // one that can't be changed doesn't keep the rest waiting
    for (const [path, method, body] of calls) await api('/api/connect' + path, method, body).catch((e) => failed.push(e.message));
    error = failed.join('\n');
    await refresh();
    busy = '';
  }
  function copy(text) {
    navigator.clipboard.writeText(text);
    copied = text;
    setTimeout(() => (copied = ''), 1500);
  }
</script>

<main class="page">
  <h1 class="display">connect</h1>
  {#if c}
    <p class="lead">
      Any app that speaks the OpenAI API can use <code>{c.url}</code>
      <button class="pill quiet" onclick={() => copy(c.url)}>{copied === c.url ? 'copied' : 'copy'}</button>
    </p>

    {#if news.length}
      <p class="lead" role="status">
        Connected {names.format(news.map((h) => h.name))}.
        <button class="pill quiet primary" disabled={!!busy} onclick={() => run('undo', ...news.map((h) => ['/' + h.id, 'DELETE']))}>{busy === 'undo' ? 'undoing…' : 'undo'}</button>
      </p>
    {/if}

    {#each here as h (h.id)}
      <section class="row">
        <div>
          <p><b>{h.name}</b> <span class="state" class:on={h.connected}>{h.connected ? (h.id === 'claude' ? 'ready' : 'connected') : 'not connected'}</span></p>
          <p class="muted small">{h.what}</p>
          {#if h.connected && h.command}
            <p class="small run"><code>{h.command}</code> <button class="word" onclick={() => copy(h.command)} aria-label="Copy the command for {h.name}">{copied === h.command ? 'copied' : 'copy'}</button></p>
          {/if}
          {#if h.connected && h.guides !== undefined}
            <p class="muted small run">Redline's coding rules and design skill, for every model in OpenCode:
              <button class="word" disabled={!!busy} onclick={() => run('guides', ['/opencode', 'PUT', { guides: !h.guides }])}>{h.guides ? 'on, turn off' : 'off, turn on'}</button></p>
          {/if}
          {#if h.error}<p class="small">{h.error}</p>{/if}
        </div>
        <button class="pill quiet" class:primary={!h.connected} disabled={!!busy} aria-label="{h.connected ? 'Disconnect' : 'Connect'} {h.name}"
          onclick={() => run(h.id, ['/' + h.id, h.connected ? 'DELETE' : 'POST'])}>{busy === h.id ? 'working…' : h.connected ? 'disconnect' : 'connect'}</button>
      </section>
    {/each}

    <section class="row">
      <div>
        <b>connect agents automatically</b>
        <p class="muted small">Redline looks for coding agents every few minutes and adds itself to their providers. Your default models stay as they are, and an agent you disconnect stays disconnected.</p>
      </div>
      <button class="pill quiet" class:primary={!c.auto} disabled={!!busy} onclick={() => run('auto', ['', 'PUT', { auto: !c.auto }])}>{c.auto ? 'on, turn off' : 'turn on'}</button>
    </section>

    {#if missing.length}<p class="muted small">Not installed here: {names.format(missing.map((h) => h.name))}.</p>{/if}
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
  p { margin: 0; line-height: 1.55; overflow-wrap: anywhere; }
  .lead { font-size: 20px; font-weight: 300; display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--sp-3); }
  .lead code { font-size: 16px; }
  .small { font-size: 13px; }
  .row { display: flex; align-items: baseline; gap: var(--sp-5); }
  .row > div { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--sp-1); }
  b { font-weight: 500; }
  .state { margin-left: var(--sp-2); font-size: 13px; color: var(--ink-2); }
  .state.on { color: var(--accent); }
  code { font-size: 13px; }
  .word { color: var(--accent); padding: var(--sp-1) var(--sp-2); transition: opacity 0.2s; }
  .word:hover:not(:disabled) { opacity: 0.8; }
  .word:disabled { opacity: 0.35; cursor: default; }
  .phone { display: flex; align-items: center; gap: var(--sp-6); padding: var(--sp-5); }
  .phone > div { flex: 1; display: flex; flex-direction: column; gap: var(--sp-1); }
  .code { font-size: 40px; font-weight: 300; letter-spacing: 0.08em; color: var(--accent); }
  .error { background: var(--surface); padding: var(--sp-3) var(--sp-4); border-radius: var(--r-sm); font-size: 14px; white-space: pre-line; }
</style>
