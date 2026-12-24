/* Live simulation UI: canvas rendering, camera, controls, probe mode. */
(function () {
  'use strict';
  const NB = window.NBody;
  const $ = (id) => document.getElementById(id);

  const canvas = $('sim');
  const ctx = canvas.getContext('2d');
  const hud = $('hud');
  const legendSim = $('legendSim');

  // ───────── state ─────────
  const sim = new NB.Simulation({ theta: 0.7, eps: 0.05, dt: 0.005 });
  const view = { cx: 0, cy: 0, scale: 150, fx: 0.5, fy: 0.5 }; // world point shown at (fx·W, fy·H); pixels per world unit
  let dpr = 1, W = 0, H = 0;
  let running = true;
  let viewDirty = true;
  let probe = -1; // selected body for probe mode
  let speedRef = 1, heavyFlags = null, heavyRadius = null;
  let e0 = null, frames = 0, fps = 60, msStep = 0, lastT = performance.now(), energyTimer = 0;
  let energyDrift = null;

  const P = { // controls
    preset: 'galaxy', n: 2500, theta: 0.7, eps: 0.05, dt: 0.005, steps: 2,
    tree: false, com: false, probe: false, brute: false, trails: false,
  };

  const presetDefaults = {
    galaxy: { n: 2500, eps: 0.05, dt: 0.005, R: 1.45, theta: 0.7 },   // R: world radius to fit on screen
    collision: { n: 4000, eps: 0.04, dt: 0.005, R: 3.0, theta: 0.7 },
    cold: { n: 2000, eps: 0.05, dt: 0.004, R: 1.6, theta: 0.7 },
    eight: { n: 3, eps: 0, dt: 0.002, R: 1.3, theta: 0.0, steps: 6 },
  };

  // ───────── set-up helpers ─────────
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const r = canvas.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width * dpr)); H = Math.max(1, Math.round(r.height * dpr));
    canvas.width = W; canvas.height = H;
    layoutView();
    viewDirty = true;
  }
  let lastCssW = 0, lastCssH = 0;
  function layoutView() { // where the galaxy sits on screen: right of the headline on wide screens
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const wide = w > 900;
    view.fx = wide ? 0.64 : 0.5; view.fy = wide ? 0.52 : 0.66;
    lastCssW = w; lastCssH = h;
  }
  function fitScale(R) { // pixels per world unit so a radius-R system fills the free part of the screen
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const half = w > 900 ? 0.92 * Math.min(w * 0.6, h * 0.92) / 2 : 0.46 * Math.min(w, h * 0.55);
    return half / R;
  }
  if (window.ResizeObserver) new ResizeObserver(resize).observe(canvas); else window.addEventListener('resize', resize);

  function reset(keepView) {
    const p = P.preset;
    let b;
    if (p === 'galaxy') b = NB.presets.galaxy(P.n, { eps: P.eps });
    else if (p === 'collision') b = NB.presets.collision(P.n, { eps: P.eps });
    else if (p === 'cold') b = NB.presets.coldCollapse(P.n);
    else b = NB.presets.figureEight();
    sim.G = 1; sim.eps = P.eps; sim.theta = P.theta; sim.dt = P.dt; sim.useBruteForce = P.brute;
    sim.setBodies(b);
    probe = -1;
    // reference speed for colouring (95th percentile) and "heavy" bodies drawn larger
    const sp = Array.from(sim.vx, (v, i) => Math.hypot(v, sim.vy[i])).sort((a, b) => a - b);
    speedRef = Math.max(1e-6, sp[Math.floor(sp.length * 0.95)] || 1);
    const ms = Array.from(sim.m).sort((a, b) => a - b);
    const med = ms[Math.floor(ms.length / 2)] || 1;
    heavyRadius = new Float32Array(sim.n);
    for (let i = 0; i < sim.n; i++) {
      const ratio = sim.m[i] / med;
      heavyRadius[i] = sim.n <= 12 ? 5 : (ratio > 8 ? Math.min(7, 2.5 + Math.log10(ratio) * 1.1) : 0);
    }
    e0 = null; energyDrift = null; energyTimer = 0;
    if (!keepView) { view.cx = 0; view.cy = 0; view.scale = fitScale(presetDefaults[p].R); }
    viewDirty = true;
  }

  // ───────── drawing ─────────
  const palette = ['#3d3d44', '#6b6b76', '#9b9ba8', '#c6c6d4', '#e4e4f2', '#ffffff']; // dim → bright by speed
  const toX = (x) => (x - view.cx) * view.scale * dpr + W * view.fx;
  const toY = (y) => H * view.fy - (y - view.cy) * view.scale * dpr; // y up

  function ensureTree() { // overlays and probe need the tree even in brute-force mode
    if (sim.useBruteForce) sim.tree.build(sim.x, sim.y, sim.m, sim.n);
  }

  function draw() {
    const t = sim.tree;
    if (P.trails && !viewDirty) { ctx.fillStyle = P.preset === 'eight' ? 'rgba(0,0,0,0.025)' : 'rgba(0,0,0,0.14)'; ctx.fillRect(0, 0, W, H); }
    else { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); }
    viewDirty = false;

    const needTree = (P.tree || P.com || (P.probe && probe >= 0));
    if (needTree) ensureTree();

    // quadtree outlines
    if (P.tree && t.count > 0) {
      const sc = view.scale * dpr;
      ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(240,240,250,0.2)';
      ctx.beginPath();
      for (let i = 0; i < t.count; i++) {
        if (t.n[i] === 0) continue;
        const px = t.half[i] * sc * 2;
        if (px < 4) continue; // too small to see
        const x0 = toX(t.cx[i] - t.half[i]), y0 = toY(t.cy[i] + t.half[i]);
        if (x0 > W || y0 > H || x0 + px < 0 || y0 + px < 0) continue;
        ctx.rect(Math.round(x0) + 0.5, Math.round(y0) + 0.5, Math.round(px), Math.round(px));
      }
      ctx.stroke();
    }

    // bodies, coloured by speed (slow = deep blue, fast = white), additive blending gives glow
    ctx.globalCompositeOperation = 'lighter';
    const size = Math.max(1.8, 1.7 * dpr);
    const buckets = palette.length;
    const bx = [], by = [];
    for (let k = 0; k < buckets; k++) { bx.push([]); by.push([]); }
    const hv = [];
    for (let i = 0; i < sim.n; i++) {
      const px = toX(sim.x[i]), py = toY(sim.y[i]);
      if (px < -8 || py < -8 || px > W + 8 || py > H + 8) continue;
      if (heavyRadius[i] > 0) { hv.push(i, px, py); continue; }
      const sp = Math.hypot(sim.vx[i], sim.vy[i]) / speedRef;
      const k = Math.min(buckets - 1, Math.floor(sp * 3.2));
      bx[k].push(px); by[k].push(py);
    }
    for (let k = 0; k < buckets; k++) {
      ctx.fillStyle = palette[k];
      ctx.globalAlpha = sim.n > 6000 ? 0.75 : 0.95;
      const xs = bx[k], ys = by[k];
      for (let j = 0; j < xs.length; j++) ctx.fillRect(xs[j] - size / 2, ys[j] - size / 2, size, size);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    for (let j = 0; j < hv.length; j += 3) {
      const i = hv[j], r = heavyRadius[i] * dpr;
      const g = ctx.createRadialGradient(hv[j + 1], hv[j + 2], 0, hv[j + 1], hv[j + 2], r * 2.6);
      g.addColorStop(0, 'rgba(240,240,250,0.95)'); g.addColorStop(0.3, 'rgba(240,240,250,0.35)'); g.addColorStop(1, 'rgba(240,240,250,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(hv[j + 1], hv[j + 2], r * 2.6, 0, 7); ctx.fill();
    }

    // centers of mass of the larger internal cells
    if (P.com && t.count > 0) {
      const sc = view.scale * dpr;
      ctx.strokeStyle = 'rgba(240,240,250,0.85)'; ctx.lineWidth = 1.2 * dpr;
      for (let i = 0; i < t.count; i++) {
        if (t.n[i] < 2 || t.body[i] !== -1) continue;
        if (t.half[i] * 2 * sc < 14) continue;
        const px = toX(t.comx[i]), py = toY(t.comy[i]);
        if (px < 0 || py < 0 || px > W || py > H) continue;
        const r = 3.5 * dpr; // hollow diamond, same mark as the tree demo
        ctx.beginPath(); ctx.moveTo(px, py - r); ctx.lineTo(px + r, py); ctx.lineTo(px, py + r); ctx.lineTo(px - r, py); ctx.closePath(); ctx.stroke();
      }
    }

    // probe: which cells does body `probe` use?
    if (P.probe && probe >= 0 && probe < sim.n) drawProbe();
  }

  const pCells = [], pKinds = [], pOpened = [];
  function drawProbe() {
    const t = sim.tree, i = probe;
    t.interactions(sim.x[i], sim.y[i], sim.theta, i, pCells, pKinds, pOpened);
    const sc = view.scale * dpr;
    let lumps = 0, singles = 0;
    for (let k = 0; k < pCells.length; k++) {
      const c = pCells[k];
      if (pKinds[k] === 1) {
        lumps++;
        const px = 2 * t.half[c] * sc, x0 = toX(t.cx[c] - t.half[c]), y0 = toY(t.cy[c] + t.half[c]);
        ctx.fillStyle = 'rgba(240,240,250,0.07)'; ctx.fillRect(x0, y0, px, px);
        ctx.strokeStyle = 'rgba(240,240,250,0.9)'; ctx.lineWidth = 1 * dpr; ctx.strokeRect(x0 + .5, y0 + .5, px - 1, px - 1);
        ctx.fillStyle = '#f0f0fa'; ctx.fillRect(toX(t.comx[c]) - 2 * dpr, toY(t.comy[c]) - 2 * dpr, 4 * dpr, 4 * dpr);
      } else {
        singles++;
        ctx.fillStyle = '#f0f0fa'; ctx.beginPath(); ctx.arc(toX(t.comx[c]), toY(t.comy[c]), 2.6 * dpr, 0, 7); ctx.fill();
        ctx.strokeStyle = 'rgba(240,240,250,0.9)'; ctx.lineWidth = 1 * dpr; ctx.beginPath(); ctx.arc(toX(t.comx[c]), toY(t.comy[c]), 5 * dpr, 0, 7); ctx.stroke();
      }
    }
    const px = toX(sim.x[i]), py = toY(sim.y[i]);
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 * dpr; ctx.beginPath(); ctx.arc(px, py, 11 * dpr, 0, 7); ctx.stroke();
    probeInfo = { lumps, singles };
  }
  let probeInfo = null;

  // ───────── HUD ─────────
  const fmt = (n) => n.toLocaleString('en-US');
  function updateHud() {
    const n = sim.n;
    const perBody = sim.lastInteractions / Math.max(1, n);
    let h = `<div class="row"><span>bodies</span><b>${fmt(n)}</b></div>`;
    h += `<div class="row"><span>time / step</span><b>${msStep.toFixed(1)} ms</b></div>`;
    h += `<div class="row"><span>fps</span><b>${fps.toFixed(0)}</b></div>`;
    if (P.brute) {
      h += `<div class="row"><span>pair terms / step</span><b>${fmt(sim.lastInteractions)}</b></div>`;
    } else {
      h += `<div class="row"><span>force terms / body</span><b>${perBody.toFixed(0)}</b></div>`;
      h += `<div class="row"><span>brute force would use</span><b>${fmt(n - 1)}</b></div>`;
      h += `<div class="row"><span>tree cells</span><b>${fmt(sim.tree.count)}</b></div>`;
    }
    if (energyDrift !== null) h += `<div class="row"><span>energy drift</span><b>${(energyDrift * 100).toFixed(2)} %</b></div>`;
    if (P.probe && probe >= 0 && probeInfo) {
      h += `<div class="row sep"><span>probe uses</span><b>${probeInfo.lumps + probeInfo.singles} terms</b></div>`;
      h += `<div class="row"><span>▢ lumps</span><b>${probeInfo.lumps}</b></div>`;
      h += `<div class="row"><span>● single bodies</span><b>${probeInfo.singles}</b></div>`;
    }
    hud.innerHTML = h;
    legendSim.style.display = (P.probe) ? 'block' : 'none';
    $('hint').style.display = P.probe ? 'none' : '';
    $('hint').textContent = P.probe ? (probe < 0 ? 'click a body to probe it' : 'click another body · drag to pan · scroll to zoom') : 'drag to pan · scroll to zoom';
  }

  // ───────── main loop ─────────
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = now - lastT; lastT = now;
    if (dt > 0) fps = fps * 0.9 + (1000 / dt) * 0.1;
    if (running && sim.n > 0 && sim._visible !== false) {
      const t0 = performance.now();
      const k = P.steps;
      // keep the UI responsive: never spend more than ~40 ms on physics per frame
      let done = 0;
      for (; done < k; done++) { sim.step(); if (performance.now() - t0 > 40) { done++; break; } }
      msStep = (performance.now() - t0) / Math.max(1, done);
      energyTimer++;
      if (sim.n <= 3000 && energyTimer % 20 === 1) {
        const e = sim.totalEnergy();
        if (e0 === null) e0 = e; else energyDrift = (e - e0) / Math.abs(e0);
      }
    }
    draw();
    if ((frames++ & 3) === 0) updateHud();
  }

  // ───────── input: pan / zoom / probe ─────────
  let dragging = false, moved = 0, lastX = 0, lastY = 0, downX = 0, downY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    dragging = true; moved = 0; lastX = downX = e.clientX; lastY = downY = e.clientY;
    canvas.setPointerCapture(e.pointerId); canvas.classList.add('dragging');
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    moved += Math.abs(dx) + Math.abs(dy);
    view.cx -= dx / view.scale; view.cy += dy / view.scale;
    lastX = e.clientX; lastY = e.clientY; viewDirty = true;
  });
  canvas.addEventListener('pointerup', (e) => {
    dragging = false; canvas.classList.remove('dragging');
    if (moved < 5 && P.probe) pick(e.clientX, e.clientY);
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    const mx = e.clientX - r.left - r.width * view.fx, my = r.height * view.fy - (e.clientY - r.top);
    const wx = view.cx + mx / view.scale, wy = view.cy + my / view.scale;
    view.scale = Math.min(4000, Math.max(20, view.scale * Math.exp(-e.deltaY * 0.0015)));
    view.cx = wx - mx / view.scale; view.cy = wy - my / view.scale; viewDirty = true;
  }, { passive: false });

  function pick(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    const wx = view.cx + (clientX - r.left - r.width * view.fx) / view.scale;
    const wy = view.cy - (clientY - r.top - r.height * view.fy) / view.scale;
    let best = -1, bd = Infinity;
    for (let i = 0; i < sim.n; i++) {
      const d = (sim.x[i] - wx) ** 2 + (sim.y[i] - wy) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    probe = best;
  }

  // ───────── controls ─────────
  function bindRange(id, key, fmtFn, onChange) {
    const el = $(id), out = $(id + 'Val');
    const upd = () => {
      P[key] = parseFloat(el.value); out.textContent = fmtFn(P[key]);
      if (onChange) onChange();
    };
    el.addEventListener('input', upd);
    out.textContent = fmtFn(parseFloat(el.value));
    return {
      set(v) { el.value = v; P[key] = parseFloat(el.value); out.textContent = fmtFn(P[key]); },
    };
  }
  const rN = bindRange('n', 'n', (v) => fmt(v), () => { clearTimeout(rN.t); rN.t = setTimeout(() => reset(true), 150); });
  const rTheta = bindRange('theta', 'theta', (v) => v.toFixed(2), () => { sim.theta = P.theta; });
  const rEps = bindRange('eps', 'eps', (v) => v.toFixed(3), () => { sim.eps = P.eps; e0 = null; energyDrift = null; });
  const rDt = bindRange('dt', 'dt', (v) => v.toFixed(4), () => { sim.dt = P.dt; e0 = null; energyDrift = null; });
  const rSteps = bindRange('steps', 'steps', (v) => v.toFixed(0));

  function setPreset(name) {
    P.preset = name;
    const d = presetDefaults[name];
    P.n = d.n; rN.set(d.n); P.eps = d.eps; rEps.set(d.eps); P.dt = d.dt; rDt.set(d.dt); P.theta = d.theta; rTheta.set(d.theta); P.steps = d.steps || 2; rSteps.set(P.steps);
    $('n').disabled = name === 'eight';
    P.trails = name === 'eight'; $('trails').checked = P.trails; // trace the figure-8 path
    reset(false);
  }
  $('preset').addEventListener('change', (e) => setPreset(e.target.value));
  const bindCheck = (id, key, cb) => $(id).addEventListener('change', (e) => { P[key] = e.target.checked; viewDirty = true; if (cb) cb(); });
  bindCheck('tree', 'tree'); bindCheck('com', 'com'); bindCheck('probe', 'probe', () => { if (!P.probe) probe = -1; else if (probe < 0) { pickCenterish(); } });
  bindCheck('trails', 'trails');
  bindCheck('brute', 'brute', () => { sim.useBruteForce = P.brute; sim.computeAccelerations(); });
  function pickCenterish() { // choose an off-centre body so the probe is visible straight away
    let best = -1, bd = Infinity; const tx = view.cx + 0.45, ty = view.cy + 0.15;
    for (let i = 0; i < sim.n; i++) { const d = (sim.x[i] - tx) ** 2 + (sim.y[i] - ty) ** 2; if (d < bd) { bd = d; best = i; } }
    probe = best;
  }
  $('pause').addEventListener('click', () => { running = !running; $('pause').textContent = running ? 'Pause' : 'Play'; });
  $('restart').addEventListener('click', () => reset(true));
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.code === 'Space') { e.preventDefault(); $('pause').click(); }
  });

  const controls = $('controls'), toggle = $('ctlToggle');
  function setControls(open) { controls.classList.toggle('collapsed', !open); toggle.setAttribute('aria-expanded', String(open)); }
  toggle.addEventListener('click', () => setControls(controls.classList.contains('collapsed')));
  setControls(window.innerWidth > 900 && window.innerHeight > 640);

  // pause when the simulation is scrolled out of view (saves battery)
  new IntersectionObserver((en) => { sim._visible = en[0].isIntersecting; }, { threshold: 0.05 }).observe(canvas);

  // expose for the demo / benchmark section
  window.__sim = { sim, P, pause() { const was = running; running = false; return () => { running = was; }; } };

  resize();
  setPreset('galaxy');
  requestAnimationFrame(frame);
})();
