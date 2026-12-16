<script>
  let { on, label, change, disabled = false } = $props();
</script>

<button class="pill quiet" role="switch" aria-checked={!!on} aria-label={label} {disabled} onclick={() => change(!on)}>
  <span class:ink={on}>on</span><span class:ink={!on}>off</span>
</button>

<style>
  button { gap: var(--sp-3); }
  span { color: var(--ink-2); }
  .ink { color: var(--ink); }
  button:hover:not(:disabled) { opacity: 0.8; }
  [aria-checked='true'] .ink { color: var(--accent); }
</style>
