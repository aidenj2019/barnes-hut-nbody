// Dependency-free tests. Run with:  node test/test.js
'use strict';
const assert = require('assert');
const NB = require('../src/nbody.js');

let passed = 0;
function test(name, fn) {
  const t0 = Date.now();
  try { fn(); passed++; console.log(`  ok   ${name}  (${Date.now() - t0} ms)`); }
  catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); process.exitCode = 1; }
}

function randomBodies(n, seed) {
  const r = NB.mulberry32(seed);
  const b = { x: [], y: [], vx: [], vy: [], m: [] };
  for (let i = 0; i < n; i++) {
    b.x.push(r() * 4 - 2); b.y.push(r() * 4 - 2); b.vx.push(0); b.vy.push(0); b.m.push(0.5 + r());
  }
  return b;
}

function relErrors(sim, theta) {
  const n = sim.n;
  const ex = new Float64Array(n), ey = new Float64Array(n);
  const bx = new Float64Array(n), by = new Float64Array(n);
  NB.bruteForceAccel(sim.x, sim.y, sim.m, n, sim.G, sim.eps, ex, ey);
  sim.tree.build(sim.x, sim.y, sim.m, n);
  const work = NB.barnesHutAccel(sim.tree, sim.x, sim.y, n, sim.G, theta, sim.eps, bx, by);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += Math.hypot(bx[i] - ex[i], by[i] - ey[i]) / Math.hypot(ex[i], ey[i]);
  }
  return { meanRel: sum / n, work };
}

console.log('Barnes-Hut tests');

test('tree: root mass and center of mass equal the global values', () => {
  const sim = new NB.Simulation();
  sim.setBodies(randomBodies(500, 1));
  const t = sim.tree;
  let M = 0, mx = 0, my = 0;
  for (let i = 0; i < sim.n; i++) { M += sim.m[i]; mx += sim.m[i] * sim.x[i]; my += sim.m[i] * sim.y[i]; }
  assert.ok(Math.abs(t.mass[0] - M) < 1e-9);
  assert.ok(Math.abs(t.comx[0] - mx / M) < 1e-9);
  assert.ok(Math.abs(t.comy[0] - my / M) < 1e-9);
  assert.strictEqual(t.n[0], 500);
});

test('tree: every internal cell equals the sum of its children; every body sits in exactly one leaf inside its square', () => {
  const sim = new NB.Simulation();
  sim.setBodies(NB.presets.galaxy(800, { seed: 3 }));
  const t = sim.tree;
  const seen = new Uint8Array(sim.n);
  for (let node = 0; node < t.count; node++) {
    if (t.n[node] === 0) continue;
    if (t.body[node] >= 0) { // leaf
      const i = t.body[node];
      seen[i]++;
      assert.ok(Math.abs(sim.x[i] - t.cx[node]) <= t.half[node] + 1e-12, 'x inside leaf');
      assert.ok(Math.abs(sim.y[i] - t.cy[node]) <= t.half[node] + 1e-12, 'y inside leaf');
    } else {
      let m = 0, n = 0, mx = 0, my = 0;
      for (let q = 0; q < 4; q++) {
        const c = t.child[node * 4 + q];
        if (c === -1) continue;
        m += t.mass[c]; n += t.n[c]; mx += t.mass[c] * t.comx[c]; my += t.mass[c] * t.comy[c];
      }
      assert.ok(Math.abs(m - t.mass[node]) < 1e-12 * Math.max(1, m), 'mass adds up');
      assert.strictEqual(n, t.n[node]);
      assert.ok(Math.abs(mx / m - t.comx[node]) < 1e-9 && Math.abs(my / m - t.comy[node]) < 1e-9, 'COM adds up');
    }
  }
  for (let i = 0; i < sim.n; i++) assert.strictEqual(seen[i], 1, `body ${i} in exactly one leaf`);
});

test('tree: bodies at the exact same point do not cause infinite subdivision', () => {
  const sim = new NB.Simulation({ eps: 0.1 });
  const b = { x: [], y: [], vx: [], vy: [], m: [] };
  for (let i = 0; i < 50; i++) { b.x.push(1); b.y.push(1); b.vx.push(0); b.vy.push(0); b.m.push(1); }
  b.x.push(-1); b.y.push(-1); b.vx.push(0); b.vy.push(0); b.m.push(1);
  sim.setBodies(b);
  assert.strictEqual(sim.tree.n[0], 51);
  assert.ok(sim.tree.count < 500);
  assert.ok(Number.isFinite(sim.ax[0]));
});

test('theta = 0 reproduces brute force exactly', () => {
  const sim = new NB.Simulation({ eps: 0.02 });
  sim.setBodies(randomBodies(400, 5));
  const { meanRel } = relErrors(sim, 0);
  assert.ok(meanRel < 1e-12, `mean relative error ${meanRel}`);
});

test('error shrinks as theta shrinks; theta=0.5 is within ~1%', () => {
  const sim = new NB.Simulation({ eps: 0.02 });
  sim.setBodies(NB.presets.galaxy(1500, { seed: 2 }));
  const thetas = [1.2, 0.9, 0.7, 0.5, 0.3, 0.1];
  const errs = thetas.map(t => relErrors(sim, t));
  console.log('       theta → mean rel. error, interactions/body: ' +
    thetas.map((t, i) => `${t}: ${(errs[i].meanRel * 100).toFixed(3)}%, ${(errs[i].work / sim.n).toFixed(0)}`).join(' | '));
  for (let i = 1; i < errs.length; i++) assert.ok(errs[i].meanRel < errs[i - 1].meanRel, 'monotone');
  assert.ok(errs[3].meanRel < 0.01);
});

test('does far less work than N² pairs, and scales like N log N', () => {
  const work = {};
  for (const n of [2000, 4000, 8000, 16000]) {
    const sim = new NB.Simulation({ theta: 0.7 });
    sim.setBodies(NB.presets.galaxy(n, { seed: 4 }));
    work[n] = sim.lastInteractions / n; // interactions per body
  }
  console.log('       interactions per body: ' + Object.entries(work).map(([n, w]) => `N=${n}: ${w.toFixed(0)}`).join(' | '));
  assert.ok(work[16000] < 16000 / 20, 'far fewer than N per body');
  // doubling N should add a roughly constant amount per body (log growth), far from doubling it (N growth)
  assert.ok(work[16000] / work[2000] < 2.5, `ratio ${work[16000] / work[2000]}`);
});

test('brute force conserves momentum to machine precision (Newton\'s 3rd law)', () => {
  const sim = new NB.Simulation({ useBrute: true });
  sim.useBruteForce = true;
  sim.setBodies(randomBodies(300, 9));
  let fx = 0, fy = 0;
  for (let i = 0; i < sim.n; i++) { fx += sim.m[i] * sim.ax[i]; fy += sim.m[i] * sim.ay[i]; }
  assert.ok(Math.abs(fx) < 1e-10 && Math.abs(fy) < 1e-10, `net force ${fx}, ${fy}`);
});

test('leapfrog + exact forces: figure-eight orbit returns to its start after one period and conserves energy', () => {
  const sim = new NB.Simulation({ eps: 0, theta: 0, dt: 0.0005 });
  sim.setBodies(NB.presets.figureEight());
  const e0 = sim.totalEnergy();
  const x0 = Array.from(sim.x), y0 = Array.from(sim.y);
  const period = 6.32591398;
  const steps = Math.round(period / sim.dt);
  let maxDrift = 0;
  for (let s = 0; s < steps; s++) {
    sim.step();
    if (s % 500 === 0) maxDrift = Math.max(maxDrift, Math.abs((sim.totalEnergy() - e0) / e0));
  }
  let err = 0;
  for (let i = 0; i < 3; i++) err = Math.max(err, Math.hypot(sim.x[i] - x0[i], sim.y[i] - y0[i]));
  console.log(`       max relative energy error ${maxDrift.toExponential(2)}, position error after 1 period ${err.toExponential(2)}`);
  assert.ok(maxDrift < 1e-5);
  assert.ok(err < 1e-2);
});

test('galaxy: Barnes-Hut conserves total energy to within 1% over 300 steps', () => {
  const sim = new NB.Simulation({ eps: 0.05, theta: 0.7, dt: 0.005 });
  sim.setBodies(NB.presets.galaxy(600, { seed: 8 }));
  const e0 = sim.totalEnergy();
  for (let s = 0; s < 300; s++) sim.step();
  const drift = Math.abs((sim.totalEnergy() - e0) / e0);
  console.log(`       relative energy drift ${(drift * 100).toFixed(4)} %`);
  assert.ok(drift < 0.01);
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
