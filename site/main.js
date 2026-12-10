(function () {
  'use strict';

  /* ---------- Memory map data (MiB) ---------- */
  var EXPERTS = [];
  for (var i = 0; i < 20; i++) EXPERTS.push(547);
  for (i = 0; i < 4; i++) EXPERTS.push(1033);
  var PASSES = [1, 1, 1, 1, 1, 1, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 1, 1, 1, 1, 1, 1];
  var TOTAL_MODEL_MIB = 16332; // Inkling 2 Mini, UD-Q4_K_XL
  var OVERHEAD_MIB = 2560;
  var KV_BYTES = 8704 * 65536 + 43520 * 1536; // 64K context
  var KV_MIB = KV_BYTES / 1048576;
  var READS_FRACTION = 8 / 128; // 8 of 128 experts used per token
  var TOTAL_EXPERTS_MIB = EXPERTS.reduce(function (a, b) { return a + b; }, 0);

  function orderedLayers(strategy) {
    var idx = [];
    for (var i = 0; i < 24; i++) idx.push(i);
    if (strategy === 'first') return idx; // layers 0,1,2,... in order
    // single-pass layers first: passes ascending, size descending
    return idx.sort(function (a, b) {
      return (PASSES[a] - PASSES[b]) || (EXPERTS[b] - EXPERTS[a]) || (a - b);
    });
  }

  function plan(freeGiB, strategy) {
    var freeMiB = freeGiB * 1024;
    var available = freeMiB - OVERHEAD_MIB - KV_MIB; // room for model weights
    var need = TOTAL_MODEL_MIB - available;
    var order = orderedLayers(strategy);
    var moved = [], freed = 0;
    if (need > 0) {
      for (var k = 0; k < order.length; k++) {
        var i = order[k];
        moved.push(i);
        freed += EXPERTS[i];
        if (freed >= need) break;
      }
    }
    var fits = need <= 0 || freed >= need;
    var reads = moved.reduce(function (sum, i) {
      return sum + EXPERTS[i] * PASSES[i];
    }, 0) * READS_FRACTION;
    return { moved: moved, freed: freed, fits: fits, reads: reads };
  }

  /* ---------- Build the map ---------- */
  var diagram = document.getElementById('mapDiagram');
  var cells = [];
  var maxSize = 1033;
  EXPERTS.forEach(function (size, i) {
    var cell = document.createElement('div');
    cell.className = 'layer';
    cell.title = 'Layer ' + (i + 1) + ': ' + size + ' MiB experts, ×' + PASSES[i] + ' per token';
    var bar = document.createElement('div');
    bar.className = 'layer-bar';
    bar.style.height = (size / maxSize * 100).toFixed(1) + '%';
    cell.appendChild(bar);
    diagram.appendChild(cell);
    cells.push(cell);
  });

  var freeInput = document.getElementById('freeGpu');
  var freeVal = document.getElementById('freeVal');
  var onGpuEl = document.getElementById('onGpu');
  var inRamEl = document.getElementById('inRam');
  var layersMovedEl = document.getElementById('layersMoved');
  var mapFitEl = document.getElementById('mapFit');
  var readsLineEl = document.getElementById('readsLine');
  var stratSingleBtn = document.getElementById('stratSingle');
  var stratFirstBtn = document.getElementById('stratFirst');
  var state = { strategy: 'single' };

  function fmtGB(mib) { return (mib / 1024).toFixed(1) + ' GB'; }

  function render() {
    var freeGiB = parseFloat(freeInput.value);
    if (isNaN(freeGiB)) freeGiB = 12;
    freeVal.textContent = freeGiB.toFixed(1) + ' GB';

    var p = plan(freeGiB, state.strategy);
    diagram.classList.toggle('na', !p.fits);
    mapFitEl.hidden = p.fits;

    var inRam = {};
    p.moved.forEach(function (i) { inRam[i] = true; });
    cells.forEach(function (cell, i) {
      cell.classList.toggle('in-ram', !!inRam[i]);
    });

    onGpuEl.textContent = fmtGB(TOTAL_MODEL_MIB - p.freed);
    inRamEl.textContent = fmtGB(p.freed);
    layersMovedEl.textContent = String(p.moved.length);

    var singleReads = plan(freeGiB, 'single').reads / 1024;
    var firstReads = plan(freeGiB, 'first').reads / 1024;
    readsLineEl.textContent = 'Expert reads from RAM per token: ' +
      singleReads.toFixed(2) + ' GB vs ' + firstReads.toFixed(2) + ' GB';
  }

  function setStrategy(s) {
    state.strategy = s;
    stratSingleBtn.setAttribute('aria-pressed', s === 'single' ? 'true' : 'false');
    stratFirstBtn.setAttribute('aria-pressed', s === 'first' ? 'true' : 'false');
    render();
  }
  /* ---------- Intro animation on the memory map ---------- */
  var prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  var introFrame = null;
  var introCancelled = false;
  var introSeen = false;
  var introRestore = null;

  function stopIntro() {
    if (!introCancelled) {
      introCancelled = true;
      if (introFrame !== null) {
        cancelAnimationFrame(introFrame);
        introFrame = null;
      }
    }
    if (introRestore) {
      introRestore();
      introRestore = null;
    }
  }

  function runIntro() {
    if (prefersReduced.matches || introSeen) return;
    introSeen = true;
    introCancelled = false;
    var from = 24, to = 12, duration = 2400, start = null;
    var oldStep = freeInput.step;
    freeInput.step = '0.01';
    introRestore = function () { freeInput.step = oldStep; };

    function frame(ts) {
      if (introCancelled) {
        if (introRestore) { introRestore(); introRestore = null; }
        return;
      }
      if (start === null) start = ts;
      var t = Math.min(1, (ts - start) / duration);
      var eased = 1 - Math.pow(1 - t, 3); // ease-out cubic
      freeInput.value = (from + (to - from) * eased).toFixed(2);
      render();
      if (t < 1) {
        introFrame = requestAnimationFrame(frame);
      } else {
        introFrame = null;
        if (introRestore) { introRestore(); introRestore = null; }
      }
    }
    introFrame = requestAnimationFrame(frame);
  }

  if (window.IntersectionObserver) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          runIntro();
          io.disconnect();
        }
      });
    }, { threshold: 0.25 });
    io.observe(document.querySelector('.map-panel'));
  }

  stratSingleBtn.addEventListener('click', function () { stopIntro(); setStrategy('single'); });
  stratFirstBtn.addEventListener('click', function () { stopIntro(); setStrategy('first'); });
  freeInput.addEventListener('pointerdown', stopIntro);
  freeInput.addEventListener('input', stopIntro);
  freeInput.addEventListener('input', render);
  render();

  /* ---------- Benchmark bars ---------- */
  var fills = Array.prototype.slice.call(document.querySelectorAll('.bar-fill'));
  var vals = fills.map(function (f) {
    var t = f.querySelector('.mono');
    return t ? parseFloat(t.textContent.replace(/,/g, '')) || 0 : 0;
  });
  var maxVal = vals.reduce(function (a, v) { return Math.max(a, v); }, 0);
  if (maxVal > 0) {
    fills.forEach(function (f, j) {
      f.style.width = (vals[j] / maxVal * 100).toFixed(1) + '%';
    });
  }

  /* ---------- Connect tabs ---------- */
  var tabs = Array.prototype.slice.call(document.querySelectorAll('.tab'));

  function activate(tab) {
    tabs.forEach(function (t) {
      var selected = t === tab;
      t.setAttribute('aria-selected', selected ? 'true' : 'false');
      t.tabIndex = selected ? 0 : -1;
      var panel = document.getElementById(t.getAttribute('aria-controls'));
      if (panel) panel.hidden = !selected;
    });
  }

  tabs.forEach(function (tab, i) {
    tab.addEventListener('click', function () { activate(tab); });
    tab.addEventListener('keydown', function (e) {
      var next = null;
      if (e.key === 'ArrowRight') next = tabs[(i + 1) % tabs.length];
      else if (e.key === 'ArrowLeft') next = tabs[(i - 1 + tabs.length) % tabs.length];
      else if (e.key === 'Home') next = tabs[0];
      else if (e.key === 'End') next = tabs[tabs.length - 1];
      if (next) {
        e.preventDefault();
        activate(next);
        next.focus();
      }
    });
  });

  /* ---------- Copy buttons ---------- */
  Array.prototype.slice.call(document.querySelectorAll('.btn-copy')).forEach(function (btn) {
    var original = btn.textContent;
    btn.addEventListener('click', function () {
      var target = document.getElementById(btn.getAttribute('data-target'));
      if (!target) return;
      var text = target.textContent;
      var done = function (ok) {
        btn.textContent = ok ? 'Copied' : 'Copy failed';
        setTimeout(function () { btn.textContent = original; }, 1500);
      };
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
        } else {
          done(false);
        }
      } catch (err) {
        done(false);
      }
    });
  });
})();
