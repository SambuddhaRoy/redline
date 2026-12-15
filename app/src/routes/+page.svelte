<script>
  import '@fontsource-variable/inter';
  import '@fontsource/ibm-plex-mono/400.css';
  import '$lib/tokens.css';
  import { fly } from 'svelte/transition';
  import { backOut } from 'svelte/easing';
  import { app, poll, setTheme, shell } from '$lib/app.svelte.js';
  import { update, watchUpdates, installUpdate } from '$lib/updater.svelte.js';
  import Models from '$lib/Models.svelte';
  import Settings from '$lib/Settings.svelte';
  import Connect from '$lib/Connect.svelte';

  poll();
  watchUpdates();
  let serviceError = $state(null);
  $effect(() => { if (app.offline) shell('service_error').then((e) => (serviceError = e)); });

  const screens = ['models', 'settings', 'connect'];
  const themes = [['system', 'auto'], ['light', 'light'], ['dark', 'dark']];
</script>

<div class="app">
  <header>
    <nav class="segmented" aria-label="Main">
      <span class="word">redline</span>
      {#each screens as s}
        <button aria-current={app.screen === s ? 'page' : undefined} onclick={() => (app.screen = s)}>{s}</button>
      {/each}
    </nav>
    <div class="segmented right">
      {#if update.version}
        <button class="update" disabled={update.installing} onclick={installUpdate}
          title={update.error || `Downloaded. It installs by itself when Redline is idle and this window is closed.`}>
          {#if update.installing}updating…{:else if update.error}update failed, retry{:else}restart to update to {update.version}{/if}
        </button>
      {/if}
      {#each themes as [key, label]}
        <button aria-pressed={app.theme === key} onclick={() => setTheme(key)}>{label}</button>
      {/each}
    </div>
  </header>

  {#if app.offline && !app.status}
    <main class="down">
      <h1 class="display">starting…</h1>
      <p class="muted">{serviceError ?? 'Waiting for the Redline service on port 47800.'}</p>
    </main>
  {:else}
    {#key app.screen}
      <div class="screen" in:fly={{ y: 16, duration: 450, easing: backOut }}>
        {#if app.screen === 'models'}<Models />{:else if app.screen === 'settings'}<Settings />{:else}<Connect />{/if}
      </div>
    {/key}
  {/if}
</div>

<style>
  .app { height: 100vh; display: flex; flex-direction: column; }
  header { min-height: 56px; padding: 0 var(--pad); display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0 var(--sp-5); }
  nav, nav button { font-size: 26px; }
  .word { font-size: 26px; font-weight: 400; margin-right: var(--sp-3); }
  .right { font-size: 16px; }
  .right button { font-size: 16px; }
  .update { color: var(--accent) !important; }
  .screen { flex: 1; min-height: 0; overflow-y: auto; }
  .down { padding: var(--sp-7) var(--pad); display: flex; flex-direction: column; gap: var(--sp-4); }
  .down h1 { margin: 0; font-size: clamp(64px, 8vw, 112px); }
  .down p { margin: 0; max-width: 640px; line-height: 1.6; }
</style>
