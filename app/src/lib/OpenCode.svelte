<script>
  import { act, api, app } from './app.svelte.js';

  const oc = $derived(app.status?.opencode);
</script>

<div class="row">
  <div>
    <b>OpenCode</b>
    <p class="muted small">{oc?.installing ? 'Installing with winget. This takes a minute or two.' : 'A free, open source coding agent for the terminal. Redline installs it with winget and connects it.'}</p>
    {#if oc?.error}<p class="error-text small">{oc.error}</p>{/if}
  </div>
  <button class="pill primary" disabled={!oc || oc.installing} onclick={() => act(() => api('/api/opencode', 'POST'))}>{oc?.installing ? 'installing…' : oc?.error ? 'try again' : 'install OpenCode'}</button>
</div>
