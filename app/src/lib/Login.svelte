<script>
  import { act, inApp, shell } from './app.svelte.js';
  import Toggle from './Toggle.svelte';

  let on = $state(null);
  const read = () => shell('get_background').then((v) => (on = v));
  read();
</script>

{#if inApp}
  <div class="row">
    <div><b>start with Windows</b><p class="muted small">Redline starts in the tray when you sign in, so agents and the phone can reach it.</p></div>
    <Toggle {on} label="Start with Windows" disabled={on === null} change={(v) => act(() => shell('set_background', { on: v })).then(read)} />
  </div>
{/if}
