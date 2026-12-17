<script>
  import { app, gb, open, setTheme, setWelcome } from './app.svelte.js';
  import { update } from './updater.svelte.js';
  import Llama from './Llama.svelte';
  import Login from './Login.svelte';
  import AddOn from './AddOn.svelte';

  const s = $derived(app.status);
  const themes = [['system', 'auto'], ['light', 'light'], ['dark', 'dark']];
</script>

<main class="page">
  <h1 class="display">settings</h1>

  <section>
    <h2>general</h2>
    <ul class="rows">
      <li class="row"><div><b>theme</b><p class="muted small">Auto follows Windows.</p></div>
        <div class="segmented" role="group" aria-label="Theme">{#each themes as [key, label]}<button aria-pressed={app.theme === key} onclick={() => setTheme(key)}>{label}</button>{/each}</div></li>
      <li><Login /></li>
    </ul>
  </section>

  <section>
    <h2>engines</h2>
    <ul class="rows"><li><Llama update /></li><li><AddOn id="basalt" remove /></li><li><AddOn id="trt" remove /></li></ul>
  </section>

  <section>
    <h2>about</h2>
    <ul class="rows">
      <li class="row"><div><b>Redline {s?.version ?? ''}</b>
        <p class="muted small">{update.version ? `${update.version} is downloaded. It installs when Redline is idle and this window is closed, or now from the top bar.` : 'Updates download by themselves and install when Redline is idle.'}</p></div>
        <a class="pill quiet" href="https://github.com/SambuddhaRoy/redline/releases" onclick={open}>release notes</a></li>
      {#if s?.pc}<li class="row"><div><b>this PC</b>
        <p class="muted small">{s.gpu ? `${s.gpu.name}${s.gpu.shared ? ', built in' : `, ${Math.round(s.gpu.total_mib / 1024)} GB`}` : s.pc.cpu} · {Math.round(s.pc.ram / 2 ** 30)} GB of memory · {gb(s.pc.disk_free)} free on disk</p></div></li>{/if}
      <li class="row"><div><b>introduction</b><p class="muted small">The steps from the first start.</p></div>
        <button class="pill quiet" onclick={() => setWelcome(0)}>show it again</button></li>
    </ul>
  </section>
</main>
