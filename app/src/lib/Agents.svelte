<script>
  import { act, api, app } from './app.svelte.js';
  import OpenCode from './OpenCode.svelte';
  import Toggle from './Toggle.svelte';

  let { brief = false } = $props(); // for the introduction: what was found, and nothing to set
  let c = $state(null); // GET /api/connect
  let busy = $state('');
  let copied = $state('');
  let fresh = $state([]); // connected by themselves since the last visit

  const names = new Intl.ListFormat('en');
  const here = $derived(c?.harnesses.filter((h) => h.installed || h.connected) ?? []);
  const missing = $derived(c?.harnesses.filter((h) => !h.installed && !h.connected) ?? []);
  const news = $derived(here.filter((h) => h.connected && fresh.includes(h.id)));

  async function refresh() {
    c = await api('/api/connect');
    if (!c.fresh.length || brief) return;
    fresh = [...fresh, ...c.fresh];
    await api('/api/connect', 'PUT', { seen: true });
  }
  $effect(() => {
    const look = () => { if (!busy && !document.hidden) refresh().catch(() => {}); }; // the strip says when the service is gone
    look();
    const t = setInterval(look, 4000);
    return () => clearInterval(t);
  });

  async function run(name, ...calls) { // calls: [path, method, body]
    busy = name;
    await act(async () => {
      const failed = []; // one that can't be changed doesn't keep the rest waiting
      for (const [path, method, body] of calls) await api('/api/connect' + path, method, body).catch((e) => failed.push(e.message));
      await refresh();
      if (failed.length) throw new Error(failed.join('\n'));
    });
    busy = '';
  }
  function copy(text) {
    act(() => navigator.clipboard.writeText(text));
    copied = text;
    setTimeout(() => (copied = ''), 1500);
  }
</script>

{#snippet copyable(text, what)}
  <p class="copy"><code>{text}</code> <button class="pill quiet primary" onclick={() => copy(text)} aria-label="Copy {what}">{copied === text ? 'copied' : 'copy'}</button></p>
{/snippet}

{#if c}
  {#if news.length}
    <section class="row" role="status">
      <div><b>Connected {names.format(news.map((h) => h.name))}.</b></div>
      <button class="pill quiet" disabled={!!busy} onclick={() => run('undo', ...news.map((h) => ['/' + h.id, 'DELETE']))}>{busy === 'undo' ? 'undoing…' : 'undo'}</button>
    </section>
  {/if}

  <section>
    {#if !brief}<h2>on this PC</h2>{/if}
    {#if !here.length}<p class="muted">No coding agent found yet. Redline looks again every few minutes.</p>
    {:else if !app.library?.length}<p class="muted">They connect by themselves once there's a model on this PC.</p>{/if}
    <ul class="rows">
      {#each here as h (h.id)}
        <li class="row">
          <div>
            <p><b>{h.name}</b> <span class="small state" class:accent={h.connected}>{h.connected ? (h.id === 'claude' ? 'ready' : 'connected') : 'not connected'}</span></p>
            <p class="muted small">{brief ? h.what.replace(/(?<=\.) .*/, '') : h.what}</p>
            {#if h.connected && h.command}{@render copyable(h.command, `the command for ${h.name}`)}{/if}
            {#if !brief && h.connected && h.guides !== undefined}
              <div class="guides"><p class="muted small">Coding rules and a design skill from Redline, for every model in OpenCode.</p>
                <Toggle on={h.guides} label="Redline's guides in OpenCode" disabled={!!busy} change={(guides) => run('guides', ['/opencode', 'PUT', { guides }])} /></div>
            {/if}
            {#if h.error}<p class="error-text small">{h.error}</p>{/if}
          </div>
          {#if !brief || !h.connected}
            <button class="pill quiet" class:primary={!h.connected} disabled={!!busy} aria-label="{h.connected ? 'Disconnect' : 'Connect'} {h.name}"
              onclick={() => run(h.id, ['/' + h.id, h.connected ? 'DELETE' : 'POST'])}>{busy === h.id ? 'working…' : h.connected ? 'disconnect' : 'connect'}</button>
          {/if}
        </li>
      {/each}
      {#if !here.length}<li><OpenCode /></li>{/if}
    </ul>
    {#if !brief && missing.length}<p class="muted small gap">Redline also works with {names.format(missing.map((h) => h.name))}.</p>{/if}
  </section>

  {#if !brief}
    <section>
      <h2>everything else</h2>
      <ul class="rows">
        <li class="row">
          <div><b>connect agents automatically</b>
            <p class="muted small">Redline adds its models to each agent it finds. Your default models stay as they are. An agent you disconnect stays disconnected.</p></div>
          <Toggle on={c.auto} label="Connect agents automatically" disabled={!!busy} change={(auto) => run('auto', ['', 'PUT', { auto }])} />
        </li>
        <li class="row">
          <div><b>API address</b><p class="muted small">For any other app that speaks the OpenAI API. It needs no key.</p>{@render copyable(c.url, 'the API address')}</div>
        </li>
      </ul>
    </section>
  {/if}
{:else}<p class="muted" role="status">Looking for coding agents…</p>{/if}

<style>
  .state { margin-left: var(--sp-2); }
  .state:not(.accent) { color: var(--ink-2); }
  .copy { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--sp-3); }
  .copy code { font-size: 14px; overflow-wrap: anywhere; }
  .guides { display: flex; align-items: center; gap: var(--sp-5); }
  .gap { margin-top: var(--sp-4); }
</style>
