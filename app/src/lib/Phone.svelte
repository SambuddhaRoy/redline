<script>
  import { phoneStatus, getBackground, setBackground } from './shell.js';

  let status = $state(null);
  let background = $state(null);
  let error = $state('');

  const refresh = async () => (status = await phoneStatus());
  $effect(() => {
    refresh();
    getBackground().then((on) => (background = on));
    const timer = setInterval(refresh, 3000); // the bridge writes its code a moment after Redline starts it
    return () => clearInterval(timer);
  });

  async function toggle() {
    error = '';
    try {
      await setBackground(!background);
      background = !background;
    } catch (e) {
      error = String(e);
    }
  }
</script>

<section>
  <h2 class="display">phone</h2>
  <p class="muted">
    Drive OpenCode and Hermes on this PC from Redline Remote on your phone. Open the app on the same Wi-Fi: it finds
    this PC by itself and asks for the code below, once. Away from home, turn on Tailscale on both.
  </p>
  {#if status === null}
    <p class="muted">Checking the bridge…</p>
  {:else if status.up}
    <div class="code">
      <span class="label muted">pairing code</span>
      <span class="num value">{status.code ?? '…'}</span>
      <span class="muted small">bridge running on port <span class="num">{status.port}</span></span>
    </div>
  {:else}
    <p class="error">
      The phone bridge isn’t running. It needs Node.js 18 or newer (nodejs.org); install it and reopen Redline.
      {#if status.log}Its log is at <span class="num">{status.log}</span>.{/if}
    </p>
  {/if}

  <div class="option">
    <div>
      <b>run in the background{background ? ': on' : ''}</b>
      <p class="muted small">
        Start Redline when you sign in to Windows, in the tray with no window, and keep it there when you close the
        window. The phone can then reach this PC whenever it’s on. The engine loads a model only when something asks
        for one. Quit from the tray icon.
      </p>
    </div>
    <button class="pill" class:primary={!background} aria-pressed={!!background} disabled={background === null} onclick={toggle}>
      {background ? 'turn off' : 'turn on'}
    </button>
  </div>
  {#if error}<p class="error">{error}</p>{/if}
</section>

<style>
  section { display: flex; flex-direction: column; gap: var(--sp-5); max-width: 760px; }
  h2 { margin: 0; font-size: clamp(72px, 9vw, 128px); }
  p { margin: 0; line-height: 1.6; }
  .small { font-size: 13px; }
  .code {
    display: flex; flex-direction: column; gap: var(--sp-2); padding: var(--sp-5); border-radius: var(--r-md);
    background: var(--surface-2);
  }
  .label { font-size: 13px; }
  .value { font-size: 44px; letter-spacing: 0.08em; color: var(--accent); }
  .option { display: flex; align-items: flex-start; gap: var(--sp-5); }
  .option > div { flex: 1; display: flex; flex-direction: column; gap: var(--sp-1); }
  .error { background: var(--surface-2); padding: var(--sp-3) var(--sp-4); border-radius: var(--r-sm); font-size: 14px; }
</style>
