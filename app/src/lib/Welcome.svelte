<script>
  // First start: what Redline is, the engine, a model, the agents, the phone. Everything in it is also on the other
  // screens, so any step can be skipped.
  import { app, download, fitText, gb, setWelcome } from './app.svelte.js';
  import { room, suggest } from './suggest.js';
  import Agents from './Agents.svelte';
  import Download from './Download.svelte';
  import Llama from './Llama.svelte';
  import Login from './Login.svelte';
  import Phone from './Phone.svelte';
  import AddOn from './AddOn.svelte';

  const titles = ['redline', 'engine', 'first model', 'agents', 'phone', 'ready'];
  const step = $derived(Math.min(Number(app.welcome) || 0, titles.length - 1));
  let heading = $state();
  $effect(() => { step; heading?.focus(); }); // read out, and Tab goes on from here

  const s = $derived(app.status);
  const G = 2 ** 30, whole = (b) => `${Math.round(b / G)} GB`;
  const ram = $derived(s?.pc?.ram ?? 0), card = $derived(s?.gpu && !s.gpu.shared ? s.gpu.total_mib * 2 ** 20 : 0);
  const upTo = $derived(whole(Math.max(0, card + ram * 0.7 - 2.5 * G))); // as fit() in service/hub.mjs

  const free = $derived(s?.pc?.disk_free ?? Infinity);
  const offered = $derived(suggest(app.picks?.models ?? [], free));
  const jobs = $derived(s?.downloads ?? []);
  const jobOf = (m) => jobs.find((d) => d.id === m?.id && d.status !== 'done');
  const here = (m) => m?.downloaded || app.library?.some((x) => x.id === m?.id);
  let chosen = $state(null), asked = $state(false);
  const model = $derived(offered.find((m) => m.id === chosen) ?? offered.find(jobOf) ?? offered[0]);
  const why = (m) => (m !== offered[0] ? (m.bytes < offered[0].bytes ? 'Smaller and faster.' : 'Stronger and slower.')
    : m.fit === 'gpu' ? 'Best for this PC.' : 'Best for this PC: small enough to answer without a big graphics card.');
  const running = $derived(jobOf(model)?.status === 'downloading');

  const next = () => setWelcome(step + 1);
  const finish = () => { setWelcome('done'); app.screen = 'models'; };
  async function get() {
    asked = true;
    await download(model);
    asked = false;
  }
</script>

<div class="top">
  <span class="word">redline</span>
  <span class="muted small num">{step + 1} of {titles.length}</span>
  <button class="pill quiet" onclick={finish}>skip introduction</button>
</div>

{#key step}
  <main class="page">
    <h1 class="display" tabindex="-1" bind:this={heading}>{titles[step]}</h1>

    {#if step === 0}
      <p class="lead">Redline runs open AI models on this PC and adds them to the coding agents you already use. What you send to a model stays on this PC.</p>
      {#if s?.pc}
        <section>
          <h2>this PC</h2>
          <dl>
            <div><dt class="muted">graphics</dt><dd>{s.gpu?.name ?? 'no separate graphics card'}{#if card}, {whole(card)}{:else if s.gpu}, uses system memory{/if}</dd></div>
            <div><dt class="muted">memory</dt><dd>{Math.ceil(ram / G)} GB</dd></div>
            <div><dt class="muted">free on disk</dt><dd>{gb(s.pc.disk_free)}</dd></div>
          </dl>
          <p class="so">{#if card}Models up to {whole(card - 2.5 * G)} fit on the card and answer fast. Models up to {upTo} run too, partly from system memory and slower.
            {:else}Models run from system memory here, up to {upTo}. Small ones answer fastest, so start with one around 2 GB.{/if}</p>
        </section>
      {/if}
    {:else if step === 1}
      <p class="lead">The engine is the program that runs a model. {s?.llama?.tag ? 'It\'s installed.' : 'It installs by itself, and you can go on while it does.'}</p>
      <ul class="rows">
        <li><Llama /></li>
        {#each ['basalt', 'trt'] as id}{#if s?.[id]?.installed || s?.[id]?.installing || (app.picks && !app.picks[id].blocker)}<li><AddOn {id} /></li>{/if}{/each}
      </ul>
    {:else if step === 2}
      <p class="lead">{app.library?.length ? `You have ${app.library.length === 1 ? 'a model' : `${app.library.length} models`} already. Add one, or go on.` : 'Pick a model to start with. You can add others later.'}</p>
      {#if !app.picks}<p class="muted" role="status">Looking at this PC…</p>
      {:else if !offered.length}<p>{app.picks.models.some((m) => m.engine === 'llama' && !room(m, free)) ? `There's ${gb(free)} free on the disk, and the smallest pick needs 4 GB. Free some space, then come back to this from settings.` : 'None of the picks fit on this PC. Look for a smaller one on the models screen.'}</p>{/if}
      {#if jobOf(model)}<Download d={jobOf(model)} />{/if}
      <div role="radiogroup" aria-label="Model">
        {#each offered as m (m.id)}
          <label class="row choice">
            <input type="radio" name="model" value={m.id} checked={m.id === model?.id} onchange={() => (chosen = m.id)} />
            <span class="what"><b>{m.name}</b>
              <span class="small">{why(m)} {m.note}</span>
              <span class="muted small">{gb(m.bytes)} · {fitText[m.fit]}</span></span>
            {#if here(m)}<span class="muted small">on this PC</span>{/if}
          </label>
        {/each}
      </div>
      {#if offered.length}<p class="muted small">{gb(free)} free on disk.</p>{/if}
    {:else if step === 3}
      <p class="lead">Redline adds its models to the coding agents on this PC. Open one and pick a Redline model from its list.</p>
      <Agents brief />
    {:else if step === 4}
      <p class="lead">Optional. The Android app runs your agents from the phone.</p>
      <Phone brief />
    {:else}
      <p class="lead">Open your agent and pick a Redline model. It loads by itself when the agent asks for it, so you don't need this window.</p>
      <ul class="rows">
        <li class="row"><div><b>the window</b><p class="muted small">Closing it leaves Redline running in the tray, next to the clock. Right-click the icon to quit.</p></div></li>
        <li class="row"><div><b>the bar at the bottom</b><p class="muted small">It shows which model is loaded, how fast it answers and how much GPU memory is in use. Unload the model there to free that memory.</p></div></li>
        <li><Login /></li>
      </ul>
    {/if}
  </main>
{/key}

<footer class="bottom">
  {#if step}<button class="pill" onclick={() => setWelcome(step - 1)}>back</button>{/if}
  <span class="grow"></span>
  {#if step === 2 && model && !here(model) && !running}
    <button class="pill" onclick={next}>not now</button>
    <button class="pill primary main" disabled={asked} onclick={get}>{asked ? 'starting…' : `${jobOf(model) ? 'resume' : 'download'} ${gb(model.bytes)}`}</button>
  {:else if step === titles.length - 1}<button class="pill primary main" onclick={finish}>open redline</button>
  {:else}<button class="pill primary main" onclick={next}>{step === 2 && running ? 'next, it keeps downloading' : 'next'}</button>{/if}
</footer>

<style>
  .top, .bottom { display: flex; align-items: center; gap: var(--sp-5); padding: 0 var(--pad); flex: none; }
  .top { min-height: 56px; }
  .top .word { font-size: 26px; flex: 1; }
  main { flex: 1; min-height: 0; overflow-y: auto; width: 100%; }
  h1:focus { outline: none; }
  .lead { font-size: 20px; font-weight: 300; max-width: 34em; }
  .bottom { min-height: 72px; border-top: 1px solid var(--line); background: var(--canvas); }
  .grow { flex: 1; }
  .main { font-size: 26px; }
  dl { margin: 0; font-size: 20px; font-weight: 300; }
  dl div { display: flex; gap: var(--sp-5); padding: var(--sp-1) 0; }
  dt { width: 120px; flex: none; } dd { margin: 0; }
  .so { margin-top: var(--sp-4); max-width: 38em; }
  .choice { cursor: pointer; border-bottom: 1px solid var(--line); }
  .choice input { accent-color: var(--accent); width: 18px; height: 18px; margin: 4px 0 0; flex: none; }
  .choice:has(:checked) b { color: var(--accent); }
</style>
