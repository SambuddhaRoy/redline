<script>
  // The website's wave, faint, behind everything.
  import { MediaQuery } from 'svelte/reactivity';
  import { startWave } from '../../../site/wave.js';
  import { app } from './app.svelte.js';

  let canvas;
  let wave = $state.raw(null);
  const light = new MediaQuery('prefers-color-scheme: light');
  const paint = $derived(app.theme === 'light' || (app.theme === 'system' && light.current) ? [1, 0.26] : [0, 0.2]);
  const engine = $derived(app.status?.engine);
  // a little taller while a model loads and while answers keep coming
  const busy = $derived(engine?.state === 'starting' || app.status && Date.now() - (engine?.last_request?.at ?? 0) < 8000);

  $effect(() => {
    try { wave = startWave(canvas, { still: matchMedia('(prefers-reduced-motion: reduce)').matches, fps: 8, bg: 0, ink: 0 }); } catch { /* no WebGL: a plain background */ }
  });
  $effect(() => wave?.paint(...paint));
  $effect(() => wave?.shape(0.8, busy ? 0.6 : 0.42, 0.5, 0.62, 0.7));
</script>

<canvas bind:this={canvas} class:on={wave} aria-hidden="true"></canvas>

<style>
  canvas { position: fixed; inset: 0; width: 100%; height: 100%; pointer-events: none; opacity: 0; transition: opacity 1s; } /* black until the first frame */
  .on { opacity: 1; }
</style>
