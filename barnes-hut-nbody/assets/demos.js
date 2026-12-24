/* Teaching demos: interactive tree builder, benchmark chart, accuracy charts. */
(function () {
  'use strict';
  const NB = window.NBody;
  const $ = (id) => document.getElementById(id);
  const SVGNS = 'http://www.w3.org/2000/svg';
  // Monochrome: identity is carried by line style, marker shape and direct labels, never by hue.
  const C = { white: '#f0f0fa', soft: 'rgba(240,240,250,0.6)', grid: '#262628', axis: '#545457', text: '#f0f0fa', muted: 'rgba(240,240,250,0.62)' };

  /* ════════════════════════════════════════════════════════════════════
   *  A. Interactive tree builder (and opening-criterion explorer)
   * ════════════════════════════════════════════════════════════════════ */
  (function treeDemo() {
    const canvas = $('treeDemo'); if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const BOUNDS = { cx: 0.5, cy: 0.5, half: 0.5 };
    const rand = NB.mulberry32(5);
    const pts = { x: [], y: [], m: [] };
    const tree = new NB.Quadtree(256);
    let theta = 0.7, target = { x: 0.78, y: 0.27 }, S = 600, dpr = 1;
    const showCom = $('tdCom'), readout = $('tdReadout');

    function size() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth; S = Math.round(w * dpr);
      canvas.width = S; canvas.height = S; draw();
    }
    const X = (v) => v * S, Y = (v) => v * S;

    function addPoint(x, y) { pts.x.push(x); pts.y.push(y); pts.m.push(1); }
    function randomPts(n) { for (let i = 0; i < n; i++) addPoint(0.04 + 0.92 * rand(), 0.04 + 0.92 * rand()); }
    function clusterPts() {
      const centres = [[0.28, 0.3], [0.72, 0.62], [0.35, 0.78]];
      for (const [cx, cy] of centres) for (let i = 0; i < 14; i++) {
        const r = 0.07 * Math.sqrt(-2 * Math.log(1 - rand())), a = 6.283 * rand();
        addPoint(Math.min(0.98, Math.max(0.02, cx + r * Math.cos(a))), Math.min(0.98, Math.max(0.02, cy + r * Math.sin(a))));
      }
    }
    const cells = [], kinds = [], opened = [];

    function draw() {
      const n = pts.x.length;
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, S, S);
      tree.build(pts.x, pts.y, pts.m, n, BOUNDS);
      tree.interactions(target.x, target.y, theta, -1, cells, kinds, opened);

      // shade the cells that are used as one lump
      let nearL = -1, dL = Infinity, nearO = -1, dO = Infinity, lumps = 0, singles = 0;
      for (let k = 0; k < cells.length; k++) {
        const c = cells[k];
        if (kinds[k] === 1) {
          lumps++;
          const s = 2 * tree.half[c] * S, x0 = X(tree.cx[c] - tree.half[c]), y0 = Y(tree.cy[c] - tree.half[c]);
          ctx.fillStyle = 'rgba(240,240,250,0.11)'; ctx.fillRect(x0, y0, s, s);
          ctx.strokeStyle = 'rgba(240,240,250,0.95)'; ctx.lineWidth = 1.5 * dpr; ctx.strokeRect(x0, y0, s, s);
          const d = Math.hypot(tree.comx[c] - target.x, tree.comy[c] - target.y);
          if (d < dL) { dL = d; nearL = c; }
        } else singles++;
      }
      // cells that were too close and had to be opened
      ctx.setLineDash([5 * dpr, 4 * dpr]); ctx.strokeStyle = 'rgba(240,240,250,0.55)'; ctx.lineWidth = 1.2 * dpr;
      for (const c of opened) {
        if (c === 0) continue;
        const s = 2 * tree.half[c] * S; ctx.strokeRect(X(tree.cx[c] - tree.half[c]), Y(tree.cy[c] - tree.half[c]), s, s);
        const d = Math.hypot(tree.comx[c] - target.x, tree.comy[c] - target.y);
        if (d < dO) { dO = d; nearO = c; }
      }
      ctx.setLineDash([]);

      // all cells with bodies (the tree itself)
      ctx.strokeStyle = 'rgba(240,240,250,0.2)'; ctx.lineWidth = 1 * dpr;
      ctx.beginPath();
      for (let i = 0; i < tree.count; i++) {
        if (tree.n[i] === 0) continue;
        const s = 2 * tree.half[i] * S;
        ctx.rect(Math.round(X(tree.cx[i] - tree.half[i])) + .5, Math.round(Y(tree.cy[i] - tree.half[i])) + .5, Math.round(s), Math.round(s));
      }
      ctx.stroke();

      // centers of mass of internal cells (diamonds)
      if (showCom.checked) {
        for (let i = 0; i < tree.count; i++) {
          if (tree.n[i] < 2 || tree.body[i] !== -1) continue;
          const px = X(tree.comx[i]), py = Y(tree.comy[i]), r = (i === 0 ? 7 : 4.5) * dpr;
          ctx.strokeStyle = i === 0 ? '#ffffff' : 'rgba(240,240,250,0.8)'; ctx.lineWidth = (i === 0 ? 2 : 1.2) * dpr;
          ctx.beginPath(); ctx.moveTo(px, py - r); ctx.lineTo(px + r, py); ctx.lineTo(px, py + r); ctx.lineTo(px - r, py); ctx.closePath(); ctx.stroke();
        }
      }

      // bodies
      for (let i = 0; i < n; i++) {
        ctx.fillStyle = '#f0f0fa'; ctx.beginPath(); ctx.arc(X(pts.x[i]), Y(pts.y[i]), 3 * dpr, 0, 7); ctx.fill();
      }
      for (let k = 0; k < cells.length; k++) if (kinds[k] === 0) {
        const c = cells[k];
        ctx.strokeStyle = '#f0f0fa'; ctx.lineWidth = 1.6 * dpr; ctx.beginPath(); ctx.arc(X(tree.comx[c]), Y(tree.comy[c]), 7 * dpr, 0, 7); ctx.stroke();
      }

      // distance lines + labels
      const label = (txt, px, py, col) => { ctx.font = `${13 * dpr}px Barlow, sans-serif`; ctx.fillStyle = '#000'; const w = ctx.measureText(txt).width; ctx.fillRect(px - 3 * dpr, py - 12 * dpr, w + 6 * dpr, 17 * dpr); ctx.fillStyle = col; ctx.fillText(txt, px, py); };
      const line = (c, col) => {
        ctx.strokeStyle = col; ctx.lineWidth = 1.3 * dpr; ctx.setLineDash([2 * dpr, 4 * dpr]);
        ctx.beginPath(); ctx.moveTo(X(target.x), Y(target.y)); ctx.lineTo(X(tree.comx[c]), Y(tree.comy[c])); ctx.stroke(); ctx.setLineDash([]);
      };
      if (nearL >= 0) { line(nearL, 'rgba(240,240,250,0.95)'); label('d', X((target.x + tree.comx[nearL]) / 2) + 4 * dpr, Y((target.y + tree.comy[nearL]) / 2) - 4 * dpr, '#f0f0fa'); }
      if (nearO >= 0) line(nearO, 'rgba(240,240,250,0.45)');

      // the target point
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 * dpr;
      const tx = X(target.x), ty = Y(target.y), r = 9 * dpr;
      ctx.beginPath(); ctx.arc(tx, ty, r, 0, 7); ctx.moveTo(tx - r * 1.6, ty); ctx.lineTo(tx + r * 1.6, ty); ctx.moveTo(tx, ty - r * 1.6); ctx.lineTo(tx, ty + r * 1.6); ctx.stroke();

      // readout
      let h = `<b>${n}</b> bodies in the box. The target (⊕) feels gravity from <b>${cells.length}</b> terms `;
      h += `(<b>${lumps} lump${lumps === 1 ? '' : 's'}</b> + <b>${singles} single bod${singles === 1 ? 'y' : 'ies'}</b>) instead of ${n}.`;
      if (nearL >= 0) {
        const s = 2 * tree.half[nearL];
        h += `<br>Closest lump: width <i>s</i> = ${s.toFixed(3)}, distance <i>d</i> = ${dL.toFixed(3)} → <i>s</i>/<i>d</i> = <b>${(s / dL).toFixed(2)}</b> &lt; θ = ${theta.toFixed(2)} <span class="ok">✓ far enough: use as one lump</span>.`;
      }
      if (nearO >= 0) {
        const s = 2 * tree.half[nearO];
        h += `<br>Closest opened cell (dashed): <i>s</i>/<i>d</i> = <b>${(s / dO).toFixed(2)}</b> ≥ θ <span class="no">✗ too close: look inside it</span>.`;
      }
      readout.innerHTML = h;
    }

    const toUnit = (e) => { const r = canvas.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) }; };
    canvas.addEventListener('pointermove', (e) => { target = toUnit(e); draw(); });
    canvas.addEventListener('pointerdown', (e) => { target = toUnit(e); if (pts.x.length < 400) addPoint(target.x, target.y); draw(); });
    $('tdTheta').addEventListener('input', (e) => { theta = parseFloat(e.target.value); $('tdThetaVal').textContent = theta.toFixed(2); draw(); });
    showCom.addEventListener('change', draw);
    $('tdClear').addEventListener('click', () => { pts.x.length = pts.y.length = pts.m.length = 0; draw(); });
    $('tdRandom').addEventListener('click', () => { pts.x.length = pts.y.length = pts.m.length = 0; randomPts(40); draw(); });
    $('tdCluster').addEventListener('click', () => { pts.x.length = pts.y.length = pts.m.length = 0; clusterPts(); draw(); });
    window.addEventListener('resize', size);
    clusterPts(); size();
  })();

  /* ════════════════════════════════════════════════════════════════════
   *  B. Tiny SVG line-chart helper (log/linear axes, direct labels, hover tooltip, table view)
   * ════════════════════════════════════════════════════════════════════ */
  function el(name, attrs, parent, text) {
    const e = document.createElementNS(SVGNS, name);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (text !== undefined) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  function fmtTime(ms) {
    if (ms < 1) return (ms * 1000).toFixed(0) + ' µs';
    if (ms < 10) return ms.toFixed(1) + ' ms';
    if (ms < 1000) return ms.toFixed(0) + ' ms';
    return (ms / 1000).toFixed(ms < 10000 ? 1 : 0) + ' s';
  }
  const fmtInt = (v) => v >= 1000 ? (v / 1000) + 'k' : String(v);

  function makeChart(host, cfg) {
    host.innerHTML = '';
    const legend = document.createElement('div'); legend.className = 'legend'; host.appendChild(legend);
    const wrap = document.createElement('div'); host.appendChild(wrap);
    const tip = document.createElement('div'); tip.className = 'tip'; host.appendChild(tip);
    const status = document.createElement('div'); status.className = 'status'; host.appendChild(status);
    const det = document.createElement('details'); det.className = 'tbl';
    const sum = document.createElement('summary'); sum.textContent = 'Show the numbers as a table'; det.appendChild(sum);
    const tbl = document.createElement('table'); tbl.className = 'simple'; det.appendChild(tbl); host.appendChild(det);

    const Wd = 640, Hd = cfg.height || 330, m = { l: 92, r: cfg.rightPad || 20, t: 12, b: 48 };
    const pw = Wd - m.l - m.r, ph = Hd - m.t - m.b;
    let series = [];

    const sx = (v) => cfg.xlog ? Math.log10(v) : v;
    const sy = (v) => cfg.ylog ? Math.log10(v) : v;

    function render() {
      wrap.innerHTML = '';
      const svg = el('svg', { viewBox: `0 0 ${Wd} ${Hd}`, role: 'img', 'aria-label': cfg.aria || cfg.title }, wrap);
      const xs = [], ys = [];
      series.forEach((s) => s.pts.forEach((p) => { xs.push(p[0]); ys.push(p[1]); }));
      if (!xs.length) return;
      let x0 = sx(cfg.xmin !== undefined ? cfg.xmin : Math.min(...xs)), x1 = sx(cfg.xmax !== undefined ? cfg.xmax : Math.max(...xs));
      let y0 = cfg.ylog ? Math.floor(sy(Math.min(...ys))) : (cfg.ymin !== undefined ? cfg.ymin : 0);
      let y1 = cfg.ylog ? Math.ceil(sy(Math.max(...ys))) : Math.max(...ys) * 1.08;
      if (cfg.ylog && y1 === y0) y1 = y0 + 1;
      const X = (v) => m.l + (sx(v) - x0) / (x1 - x0) * pw;
      const Y = (v) => m.t + ph - (sy(v) - y0) / (y1 - y0) * ph;

      // grid + y ticks
      const yticks = cfg.ylog ? Array.from({ length: y1 - y0 + 1 }, (_, i) => Math.pow(10, y0 + i)) : cfg.yticks(y1);
      yticks.forEach((v) => {
        const y = Y(v); if (y < m.t - 1 || y > m.t + ph + 1) return;
        el('line', { x1: m.l, x2: m.l + pw, y1: y, y2: y, stroke: C.grid, 'stroke-width': 1 }, svg);
        el('text', { x: m.l - 8, y: y + 4, 'text-anchor': 'end', fill: C.muted, 'font-size': 11 }, svg, cfg.fmty(v));
      });
      cfg.xticks.forEach((v) => {
        const x = X(v); if (x < m.l - 1 || x > m.l + pw + 1) return;
        el('line', { x1: x, x2: x, y1: m.t + ph, y2: m.t + ph + 4, stroke: C.axis }, svg);
        el('text', { x, y: m.t + ph + 18, 'text-anchor': 'middle', fill: C.muted, 'font-size': 11 }, svg, cfg.fmtx(v));
      });
      el('line', { x1: m.l, x2: m.l + pw, y1: m.t + ph, y2: m.t + ph, stroke: C.axis }, svg);
      el('text', { x: m.l + pw / 2, y: Hd - 6, 'text-anchor': 'middle', fill: C.text, 'font-size': 11, 'letter-spacing': '0.1em' }, svg, cfg.xlabel.toUpperCase());
      el('text', { x: 12, y: m.t + ph / 2, 'text-anchor': 'middle', fill: C.text, 'font-size': 10, 'letter-spacing': '0.1em', transform: `rotate(-90 12 ${m.t + ph / 2})` }, svg, cfg.ylabel.toUpperCase());

      if (cfg.vline) {
        const x = X(cfg.vline.x);
        el('line', { x1: x, x2: x, y1: m.t, y2: m.t + ph, stroke: '#545457', 'stroke-dasharray': '4 4' }, svg);
        el('text', { x: x + 5, y: m.t + 12, fill: C.muted, 'font-size': 11 }, svg, cfg.vline.label.toUpperCase());
      }

      // series: 2px lines, ≥8px markers with a surface ring, direct label at the end
      series.forEach((s) => {
        if (!s.pts.length) return;
        const d = s.pts.map((p, i) => (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1)).join(' ');
        const path = el('path', { d, fill: 'none', stroke: s.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg);
        if (s.dash) path.setAttribute('stroke-dasharray', s.dash);
        s.pts.forEach((p) => {
          if (s.marker === 'square') el('rect', { x: X(p[0]) - 4, y: Y(p[1]) - 4, width: 8, height: 8, fill: s.color, stroke: '#000', 'stroke-width': 2 }, svg);
          else el('circle', { cx: X(p[0]), cy: Y(p[1]), r: 4, fill: s.color, stroke: '#000', 'stroke-width': 2 }, svg);
        });
        if (cfg.endLabels !== false) {
          const last = s.pts[s.pts.length - 1];
          el('text', { x: X(last[0]) + 9, y: Y(last[1]) + 4, fill: C.text, 'font-size': 11, 'font-weight': 700, 'letter-spacing': '0.1em' }, svg, (s.short || s.name).toUpperCase());
        }
      });

      // hover: crosshair snapped to the nearest x, one tooltip listing every series
      const cross = el('line', { y1: m.t, y2: m.t + ph, stroke: 'rgba(240,240,250,0.5)', 'stroke-width': 1, visibility: 'hidden' }, svg);
      const hit = el('rect', { x: m.l - 10, y: m.t, width: pw + 20, height: ph, fill: 'transparent', style: 'cursor:crosshair' }, svg);
      const allX = [...new Set(xs)].sort((a, b) => a - b);
      const show = (clientX) => {
        const r = svg.getBoundingClientRect(); const px = (clientX - r.left) / r.width * Wd;
        let best = allX[0], bd = Infinity;
        for (const v of allX) { const dd = Math.abs(X(v) - px); if (dd < bd) { bd = dd; best = v; } }
        cross.setAttribute('x1', X(best)); cross.setAttribute('x2', X(best)); cross.setAttribute('visibility', 'visible');
        tip.innerHTML = '';
        const h = document.createElement('div'); h.className = 'h'; h.textContent = cfg.xlabel.replace(/ \(.*/, '') + ' = ' + cfg.fmtxTip(best); tip.appendChild(h);
        series.forEach((s) => {
          const p = s.pts.find((q) => q[0] === best); if (!p) return;
          const row = document.createElement('div'); row.className = 'r';
          const k = document.createElement('span'); k.className = 'k'; k.style.borderTopColor = s.color; if (s.dash) k.style.borderTopStyle = 'dashed';
          const b = document.createElement('b'); b.textContent = cfg.fmtyTip(p[1]);
          const n = document.createElement('span'); n.style.color = C.muted; n.textContent = s.name;
          row.append(k, b, n); tip.appendChild(row);
        });
        tip.style.display = 'block';
        const hr = host.getBoundingClientRect();
        const tx = (X(best) / Wd) * r.width + (r.left - hr.left);
        tip.style.left = Math.min(Math.max(8, tx + 14), hr.width - tip.offsetWidth - 8) + 'px';
        tip.style.top = (r.top - hr.top + 24) + 'px';
      };
      hit.addEventListener('pointermove', (e) => show(e.clientX));
      hit.addEventListener('pointerleave', () => { tip.style.display = 'none'; cross.setAttribute('visibility', 'hidden'); });

      // table view
      tbl.innerHTML = '';
      const thead = tbl.createTHead().insertRow();
      [cfg.xlabel.replace(/ \(.*/, ''), ...series.map((s) => s.name)].forEach((t) => { const th = document.createElement('th'); th.textContent = t; thead.appendChild(th); });
      const tb = tbl.createTBody();
      allX.forEach((v) => {
        const r = tb.insertRow(); r.insertCell().textContent = cfg.fmtxTip(v);
        series.forEach((s) => { const p = s.pts.find((q) => q[0] === v); r.insertCell().textContent = p ? cfg.fmtyTip(p[1]) : '—'; });
      });
    }

    legend.innerHTML = '';
    if (cfg.series && cfg.series.length > 1) cfg.series.forEach((s) => {
      const d = document.createElement('span'); const i = document.createElement('i'); i.style.borderTopColor = s.color; if (s.dash) i.className = 'dash';
      d.appendChild(i); d.appendChild(document.createTextNode(s.name)); legend.appendChild(d);
    });
    return { set(s) { series = s; render(); }, status(t) { status.textContent = t; } };
  }

  /* ════════════════════════════════════════════════════════════════════
   *  C. Benchmark: brute force vs Barnes-Hut, measured live in the visitor's browser
   * ════════════════════════════════════════════════════════════════════ */
  const benchHost = $('benchChart');
  let benchRunning = false;
  function slope(pts) { // least-squares slope of log10(y) vs log10(x)
    const p = pts.filter((q) => q[0] >= 1000);
    if (p.length < 2) return NaN;
    const lx = p.map((q) => Math.log10(q[0])), ly = p.map((q) => Math.log10(q[1]));
    const mx = lx.reduce((a, b) => a + b) / lx.length, my = ly.reduce((a, b) => a + b) / ly.length;
    let num = 0, den = 0; lx.forEach((v, i) => { num += (v - mx) * (ly[i] - my); den += (v - mx) ** 2; });
    return num / den;
  }
  function timeIt(fn, reps) { let best = Infinity; for (let i = 0; i < reps; i++) { const t = performance.now(); fn(); best = Math.min(best, performance.now() - t); } return best; }
  const tick = () => new Promise((r) => setTimeout(r, 15));

  if (benchHost) {
    const chart = makeChart(benchHost, {
      title: 'Force computation time', aria: 'Time to compute all forces versus number of bodies, brute force against Barnes-Hut, both on log axes',
      series: [{ name: 'Brute force (all pairs)', color: C.soft, dash: '6 5' }, { name: 'Barnes-Hut (θ = 0.7)', color: C.white }],
      xlog: true, ylog: true, xmin: 250, xmax: 64000, xlabel: 'Number of bodies (N)', ylabel: 'Time per force evaluation',
      xticks: [250, 500, 1000, 2000, 4000, 8000, 16000, 32000, 64000], fmtx: fmtInt, fmtxTip: (v) => v.toLocaleString('en-US'),
      fmty: fmtTime, fmtyTip: fmtTime, rightPad: 130,
    });
    async function runBench() {
      if (benchRunning) return; benchRunning = true;
      const restore = window.__sim ? window.__sim.pause() : () => {};
      $('benchRun').disabled = true;
      const Ns = [250, 500, 1000, 2000, 4000, 8000, 16000, 32000, 64000];
      const brute = { name: 'Brute force (all pairs)', short: 'brute force', color: C.soft, dash: '6 5', marker: 'square', pts: [] };
      const bh = { name: 'Barnes-Hut (θ = 0.7)', short: 'Barnes-Hut', color: C.white, pts: [] };
      let lastBrute = 0;
      const warm = NB.presets.galaxy(500, { seed: 1 }); // warm up the JIT so the first points are honest
      { const ax = new Float64Array(500), ay = new Float64Array(500); NB.bruteForceAccel(Float64Array.from(warm.x), Float64Array.from(warm.y), Float64Array.from(warm.m), 500, 1, 0.05, ax, ay); }
      for (const N of Ns) {
        chart.status(`Measuring N = ${N.toLocaleString('en-US')} …`);
        await tick();
        const g = NB.presets.galaxy(N, { seed: 1 });
        const x = Float64Array.from(g.x), y = Float64Array.from(g.y), mm = Float64Array.from(g.m);
        const ax = new Float64Array(N), ay = new Float64Array(N);
        const tree = new NB.Quadtree(N * 3);
        bh.pts.push([N, timeIt(() => { tree.build(x, y, mm, N); NB.barnesHutAccel(tree, x, y, N, 1, 0.7, 0.05, ax, ay); }, N < 8000 ? 5 : 2)]);
        const predicted = lastBrute * 4;
        if (N <= 16000 && (lastBrute === 0 || predicted < 2500)) {
          lastBrute = timeIt(() => NB.bruteForceAccel(x, y, mm, N, 1, 0.05, ax, ay), N <= 2000 ? 3 : 1);
          brute.pts.push([N, lastBrute]);
        }
        chart.set([brute, bh]);
      }
      const both = brute.pts[brute.pts.length - 1], bhAt = bh.pts.find((p) => p[0] === both[0]);
      const sb = slope(brute.pts), sh = slope(bh.pts);
      $('benchSpeed').textContent = (both[1] / bhAt[1]).toFixed(0) + '×';
      $('benchSpeedLab').textContent = `faster at N = ${both[0].toLocaleString('en-US')} (${fmtTime(both[1])} vs ${fmtTime(bhAt[1])})`;
      $('benchSlopeB').textContent = sb.toFixed(2); $('benchSlopeH').textContent = sh.toFixed(2);
      $('benchStats').style.display = 'flex';
      chart.status('Measured just now, in your browser, on your machine. Hover the chart for exact values.');
      $('benchRun').disabled = false; benchRunning = false; restore();
    }
    $('benchRun').addEventListener('click', runBench);
    let started = false;
    new IntersectionObserver((en) => { if (en[0].isIntersecting && !started) { started = true; setTimeout(runBench, 300); } }, { threshold: 0.25 }).observe(benchHost);
  }

  /* ════════════════════════════════════════════════════════════════════
   *  D. Accuracy vs θ
   * ════════════════════════════════════════════════════════════════════ */
  const errHost = $('errChart'), workHost = $('workChart');
  if (errHost && workHost) {
    const base = { xlog: false, xmin: 0, xmax: 1.5, xlabel: 'Opening angle θ', xticks: [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5], fmtx: (v) => v.toFixed(2).replace(/\.?0+$/, '') || '0', fmtxTip: (v) => v.toFixed(2), ylog: true, endLabels: false, vline: { x: 0.7, label: 'default 0.7' }, height: 300 };
    const errChart = makeChart(errHost, Object.assign({}, base, { title: 'Error vs θ', aria: 'Mean relative force error versus opening angle theta, log scale', ylabel: 'Mean force error', fmty: (v) => (v >= 1 ? v.toFixed(0) : v >= 0.1 ? v.toFixed(1) : v >= 0.01 ? v.toFixed(2) : v.toFixed(3)) + ' %', fmtyTip: (v) => v.toFixed(3) + ' %' }));
    const workChart = makeChart(workHost, Object.assign({}, base, { title: 'Work vs θ', aria: 'Force terms per body versus opening angle theta, log scale', ylabel: 'Force terms per body', fmty: (v) => String(v), fmtyTip: (v) => v.toFixed(0) + ' terms' }));
    let done = false;
    async function runAcc() {
      if (done) return; done = true;
      const N = 2000, g = NB.presets.galaxy(N, { seed: 2 });
      const x = Float64Array.from(g.x), y = Float64Array.from(g.y), mm = Float64Array.from(g.m);
      const ex = new Float64Array(N), ey = new Float64Array(N), bx = new Float64Array(N), by = new Float64Array(N);
      NB.bruteForceAccel(x, y, mm, N, 1, 0.05, ex, ey);
      const tree = new NB.Quadtree(N * 3).build(x, y, mm, N);
      const e = { name: 'Mean error', color: C.white, pts: [] }, w = { name: 'Terms per body', color: C.white, pts: [] };
      for (const th of [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0, 1.25, 1.5]) {
        const work = NB.barnesHutAccel(tree, x, y, N, 1, th, 0.05, bx, by);
        let s = 0; for (let i = 0; i < N; i++) s += Math.hypot(bx[i] - ex[i], by[i] - ey[i]) / Math.hypot(ex[i], ey[i]);
        e.pts.push([th, 100 * s / N]); w.pts.push([th, work / N]);
        await tick();
      }
      errChart.set([e]); workChart.set([w]);
      errChart.status('Galaxy of 2,000 bodies, compared with the exact all-pairs answer.');
    }
    new IntersectionObserver((en) => { if (en[0].isIntersecting) runAcc(); }, { threshold: 0.2 }).observe(errHost);
  }
})();
