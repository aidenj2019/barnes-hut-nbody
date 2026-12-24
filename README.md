# Barnes–Hut N-body gravity simulator

A 2D gravity simulator written in plain JavaScript (no dependencies) that uses a **Barnes–Hut quadtree** to compute the pull between thousands of bodies in roughly *N log N* time instead of *N²*.

**Live demo + the math explained, interactively: https://aidenj2019.github.io/barnes-hut-nbody/**

The page has the running simulation (spiral galaxy, galaxy collision, cold collapse, figure-eight), an interactive quadtree builder, a benchmark that runs in your browser, and an accuracy-vs-θ study.

## How it works in 30 seconds

1. **Newton:** every body pulls on every other body. Done naively that is N(N−1)/2 pair calculations per step.
2. **Lumps:** a distant crowd of bodies pulls almost exactly like a single body of the crowd's total mass sitting at its center of mass.
3. **Quadtree:** recursively cut the space into four squares until each square has at most one body. Every square stores its total mass and center of mass.
4. **Opening criterion:** for a target body, walk the tree from the root. If a cell's width `s` divided by its distance `d` from the target is below θ (`s/d < θ`), use the whole cell as one lump; otherwise look at its four children. θ = 0 is exact, θ ≈ 0.5–1 is typical.
5. **Leapfrog integrator:** advance velocities and positions with kick–drift–kick, which conserves energy well over long runs.
6. **Softening:** `a = G m r / (|r|² + ε²)^(3/2)` keeps close encounters from blowing up.

## Run it

```bash
git clone https://github.com/aidenj2019/barnes-hut-nbody
cd barnes-hut-nbody
python3 -m http.server 8000     # then open http://localhost:8000
node test/test.js               # run the tests (Node 16+)
```

## Use the simulator as a library

```js
const NB = require('./src/nbody.js');          // or <script src="src/nbody.js"> → window.NBody
const sim = new NB.Simulation({ theta: 0.7, eps: 0.05, dt: 0.005 });
sim.setBodies(NB.presets.galaxy(5000));
for (let i = 0; i < 1000; i++) sim.step();
console.log(sim.totalEnergy(), sim.lastInteractions / sim.n, 'force terms per body');
```

## Layout

| Path | What |
|---|---|
| `src/nbody.js` | `Quadtree`, `barnesHutAccel`, `bruteForceAccel`, `Simulation` (leapfrog, energy), scenario generators |
| `index.html`, `assets/` | The GitHub Pages site: canvas UI, teaching demos, charts, explanations |
| `test/test.js` | Dependency-free tests (tree invariants, θ = 0 equals brute force, error vs θ, scaling, energy conservation) |

## Measured results (from the test suite)

| θ | mean force error | force terms per body (N = 1,500) |
|---|---|---|
| 1.2 | ~3 % | ~45 |
| 0.7 | ~1 % | ~95 |
| 0.3 | ~0.1 % | ~300 |
| 0.1 | ~0.007 % | ~850 |

Brute force needs N − 1 terms per body. The work per body grows only logarithmically with N (about 95 → 128 terms going from 2,000 to 16,000 bodies at θ = 0.7).

## Limitations

2D only (a 3D version uses an octree), fixed time step, no collisions or mergers, monopole-only approximation (no quadrupole terms), single-threaded, tree rebuilt from scratch every step.

## Reference

J. Barnes and P. Hut, *A hierarchical O(N log N) force-calculation algorithm*, Nature 324, 446–449 (1986).

MIT licensed.
