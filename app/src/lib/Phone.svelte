<script>
  import { api, app, open } from './app.svelte.js';

  let { brief = false } = $props(); // for the introduction: just the steps
  let phone = $state(null); // GET /api/phone
  $effect(() => { if (!app.offline) api('/api/phone').then((p) => (phone = p)).catch(() => {}); });

  // Tailscale's names and its 100.64.0.0/10 addresses
  const tailnet = (a) => a.endsWith('.ts.net') || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a);
  const home = $derived(phone?.addresses.filter((a) => !tailnet(a)) ?? []);
  const away = $derived(phone?.addresses.filter(tailnet) ?? []);
  const URL = 'https://github.com/SambuddhaRoy/redline/releases/latest';
</script>

<section class="pair">
  <ol>
    <li><b>Get the app</b><p class="muted small">Scan the code with your phone, or open <a href={URL} onclick={open}>the download page</a>. Pick the file that ends in .apk. It needs Android 11 or newer.</p></li>
    <li><b>Open it on the same Wi-Fi</b><p class="muted small">It finds this PC by itself.</p></li>
    <li><b>Type this code</b>
      {#if phone}<p class="code num">{phone.code}</p>{:else}<p class="muted small">{app.offline ? 'Waiting for the service.' : 'Reading the code…'}</p>{/if}
      <p class="muted small">Once per phone. Anyone with the code can run agents on this PC, so keep it to yourself.</p></li>
  </ol>
  <img src="/get-android.svg" alt="QR code for the download page" width="168" height="168" />
</section>

{#if !brief && phone}
  <section>
    <h2>addresses</h2>
    <ul class="rows">
      <li class="row"><div><b>at home</b><p class="muted small">If the phone doesn't find this PC, choose "type an address instead" and try these.</p></div>
        <p class="list">{#each home as a}<code>{a}</code>{:else}<span class="muted small">This PC isn't on a network.</span>{/each}</p></li>
      <li class="row"><div><b>away from home</b><p class="muted small">
        {away.length ? 'Tailscale runs on this PC. Run it on the phone too, and the phone reconnects by itself.' : 'Install Tailscale on this PC and on the phone, signed in to the same account. The phone then reaches this PC from anywhere.'}</p></div>
        <p class="list">{#each away as a}<code>{a}</code>{:else}<a class="pill quiet primary" href="https://tailscale.com/download" onclick={open}>get Tailscale</a>{/each}</p></li>
    </ul>
    <p class="muted small gap">The phone can drive {phone.harnesses.map((h) => h.name + (h.installed ? '' : ' (not installed here)')).join(' and ')}.</p>
  </section>
{/if}

<style>
  .pair { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--sp-6); }
  ol { margin: 0; padding: 0; list-style: none; counter-reset: n; display: flex; flex-direction: column; gap: var(--sp-5); min-width: 0; }
  ol > li { counter-increment: n; position: relative; padding-left: 40px; }
  ol > li::before { content: counter(n); position: absolute; left: 0; top: -2px; font-size: 26px; font-weight: 200; line-height: 1; color: var(--ink-2); }
  .code { font-size: clamp(40px, 7vw, 76px); font-weight: 200; letter-spacing: 0.04em; line-height: 1.2; color: var(--accent); user-select: all; }
  img { flex: none; border-radius: var(--r-sm); }
  a:not(.pill) { color: var(--ink); text-decoration: underline; text-underline-offset: 3px; }
  .list { display: flex; flex-direction: column; align-items: flex-end; font-size: 14px; user-select: text; }
  .gap { margin-top: var(--sp-4); }
</style>
