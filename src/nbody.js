/*!
 * nbody.js — a 2D N-body gravity simulator accelerated with a Barnes-Hut quadtree.
 *
 * No dependencies. Works in the browser (window.NBody) and in Node (require).
 *
 * Layout of this file:
 *   1. Quadtree       – builds the tree and stores each cell's total mass + center of mass
 *   2. Force routines – Barnes-Hut traversal (fast) and brute force (exact, for checking)
 *   3. Simulation     – holds the bodies and advances time with the leapfrog integrator
 *   4. Presets        – ready-made starting conditions (galaxy, collision, ...)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NBody = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Two bodies at (almost) the same spot would need infinitely many subdivisions.
  // Past this depth we stop splitting and let one leaf hold several bodies.
  const MAX_DEPTH = 48;

  // Body slot values used in Quadtree.body[]
  const EMPTY_OR_INTERNAL = -1; // cell has no single body (empty, or it has children)
  const MULTI = -2; //             leaf holding several coincident bodies

  // ───────────────────────────────────────────────────────────────────────────
  // 1. QUADTREE
  //
  // A "cell" is a square. Every cell is either:
  //   • empty                 (n = 0)
  //   • a leaf with 1 body    (body >= 0)
  //   • an internal cell      (has up to 4 children: the 4 quadrants)
  // For every non-empty cell we store its total mass and center of mass (COM),
  // which is the single "lump" we later use to stand in for all bodies inside.
  //
  // Nodes live in flat typed arrays (struct-of-arrays) instead of objects: it is
  // much faster and produces no garbage while the simulation runs.
  // Quadrant numbering:   2 | 3      (bit 0 = right half, bit 1 = top half)
  //                       --+--
  //                       0 | 1
  // ───────────────────────────────────────────────────────────────────────────
  class Quadtree {
    constructor(capacity) {
      this._alloc(capacity || 1024);
      this.count = 0; // number of nodes in use; node 0 is the root
    }

    _alloc(cap) {
      this.cap = cap;
      this.cx = new Float64Array(cap); //   square's center x
      this.cy = new Float64Array(cap); //   square's center y
      this.half = new Float64Array(cap); // half the square's side length
      this.mass = new Float64Array(cap); // total mass inside
      this.comx = new Float64Array(cap); // center of mass x
      this.comy = new Float64Array(cap); // center of mass y
      this.n = new Int32Array(cap); //      how many bodies inside
      this.body = new Int32Array(cap); //   index of the body if single-body leaf
      this.depth = new Uint8Array(cap);
      this.child = new Int32Array(cap * 4).fill(-1); // 4 child node indices or -1
    }

    _grow() {
      const old = {
        cx: this.cx, cy: this.cy, half: this.half, mass: this.mass, comx: this.comx,
        comy: this.comy, n: this.n, body: this.body, depth: this.depth, child: this.child,
      };
      const oldCap = this.cap;
      this._alloc(oldCap * 2);
      for (const k of Object.keys(old)) {
        if (k === 'child') this.child.set(old.child);
        else this[k].set(old[k]);
      }
    }

    _newNode(cx, cy, half, depth) {
      if (this.count === this.cap) this._grow();
      const id = this.count++;
      this.cx[id] = cx; this.cy[id] = cy; this.half[id] = half;
      this.mass[id] = 0; this.comx[id] = 0; this.comy[id] = 0;
      this.n[id] = 0; this.body[id] = EMPTY_OR_INTERNAL; this.depth[id] = depth;
      const c = id * 4;
      this.child[c] = this.child[c + 1] = this.child[c + 2] = this.child[c + 3] = -1;
      return id;
    }

    _newChild(parent, q) {
      const h = this.half[parent] * 0.5;
      const cx = this.cx[parent] + ((q & 1) ? h : -h);
      const cy = this.cy[parent] + ((q & 2) ? h : -h);
      const id = this._newNode(cx, cy, h, this.depth[parent] + 1);
      this.child[parent * 4 + q] = id;
      return id;
    }

    /**
     * Build the tree for `count` bodies given by coordinate arrays x, y and masses m.
     * Cost: O(N log N) for reasonably spread-out bodies.
     */
    build(x, y, m, count, bounds) {
      this.count = 0;
      this.x = x; this.y = y; this.m = m; this.numBodies = count;
      if (bounds) { // optional fixed root square {cx, cy, half}, handy for teaching demos
        this._newNode(bounds.cx, bounds.cy, bounds.half, 0);
        for (let i = 0; i < count; i++) this._insert(i);
        return this;
      }
      if (count === 0) { this._newNode(0, 0, 1, 0); return this; }

      // The root square must contain every body: use the bounding box, made square.
      let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
      for (let i = 0; i < count; i++) {
        if (x[i] < minx) minx = x[i];
        if (x[i] > maxx) maxx = x[i];
        if (y[i] < miny) miny = y[i];
        if (y[i] > maxy) maxy = y[i];
      }
      let half = 0.5 * Math.max(maxx - minx, maxy - miny);
      if (!(half > 0)) half = 1;
      half *= 1.000001; // keep bodies on the max edge strictly inside
      this._newNode(0.5 * (minx + maxx), 0.5 * (miny + maxy), half, 0);

      for (let i = 0; i < count; i++) this._insert(i);
      return this;
    }

    /**
     * Insert body i. Walk down from the root. On the way we fold the body into
     * each cell's running total mass / center of mass, so no second pass is needed.
     */
    _insert(i) {
      const x = this.x[i], y = this.y[i], m = this.m[i];
      let node = 0;
      for (;;) {
        // Empty cell: the body simply lives here.
        if (this.n[node] === 0) {
          this.body[node] = i; this.n[node] = 1;
          this.mass[node] = m; this.comx[node] = x; this.comy[node] = y;
          return;
        }

        if (this.body[node] !== EMPTY_OR_INTERNAL) {
          // Occupied leaf.
          if (this.depth[node] >= MAX_DEPTH) {
            // Practically the same point: keep them together in this leaf.
            const mt = this.mass[node] + m;
            this.comx[node] = (this.comx[node] * this.mass[node] + x * m) / mt;
            this.comy[node] = (this.comy[node] * this.mass[node] + y * m) / mt;
            this.mass[node] = mt; this.n[node]++; this.body[node] = MULTI;
            return;
          }
          // Otherwise split it: push the resident body one level down into its quadrant.
          const e = this.body[node];
          this.body[node] = EMPTY_OR_INTERNAL;
          const qe = ((this.x[e] >= this.cx[node]) ? 1 : 0) | ((this.y[e] >= this.cy[node]) ? 2 : 0);
          const ce = this._newChild(node, qe);
          this.body[ce] = e; this.n[ce] = 1;
          this.mass[ce] = this.m[e]; this.comx[ce] = this.x[e]; this.comy[ce] = this.y[e];
        }

        // Internal cell: add this body to its totals (mass-weighted average of positions)...
        const mt = this.mass[node] + m;
        this.comx[node] = (this.comx[node] * this.mass[node] + x * m) / mt;
        this.comy[node] = (this.comy[node] * this.mass[node] + y * m) / mt;
        this.mass[node] = mt; this.n[node]++;

        // ...then descend into the quadrant that contains it.
        const q = ((x >= this.cx[node]) ? 1 : 0) | ((y >= this.cy[node]) ? 2 : 0);
        let c = this.child[node * 4 + q];
        if (c === -1) c = this._newChild(node, q);
        node = c;
      }
    }

    /**
     * For a target point (px, py), list which cells Barnes-Hut would use.
     * Used by the visualisations. Returns arrays:
     *   cells  – node indices that contribute a force
     *   kinds  – 0 = a single body (exact), 1 = a whole cell treated as one lump
     * `opened` (optional array) receives cells that were examined and split open.
     * `exclude` is the body index to skip (the target itself), or -1.
     */
    interactions(px, py, theta, exclude, cells, kinds, opened) {
      cells.length = 0; kinds.length = 0; if (opened) opened.length = 0;
      if (this.count === 0 || this.n[0] === 0) return;
      const th2 = theta * theta;
      const stack = [0];
      while (stack.length) {
        const node = stack.pop();
        const b = this.body[node];
        if (b === exclude && b >= 0) continue;
        const dx = this.comx[node] - px, dy = this.comy[node] - py;
        const d2 = dx * dx + dy * dy;
        if (b !== EMPTY_OR_INTERNAL) { cells.push(node); kinds.push(0); continue; }
        const s = 2 * this.half[node];
        if (s * s < th2 * d2) { cells.push(node); kinds.push(1); continue; }
        if (opened) opened.push(node);
        for (let q = 0; q < 4; q++) {
          const c = this.child[node * 4 + q];
          if (c !== -1) stack.push(c);
        }
      }
    }
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 2. FORCES
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Barnes-Hut accelerations for all bodies.
   *
   * For each body we walk the tree from the root. At each cell:
   *   • single body  → add its pull exactly
   *   • far cell     → if  (cell width s) / (distance d to its COM) < theta,
   *                    add the pull of the whole cell as one lump at its COM
   *   • near cell    → "open" it: look at its 4 children instead
   * theta = 0 never approximates (exact, but slow); larger theta = faster, rougher.
   *
   * Gravity is softened:  a = G m r / (|r|² + ε²)^(3/2)   (see the web page, §7)
   * Returns the total number of body-cell interactions (a measure of work done).
   */
  function barnesHutAccel(tree, x, y, count, G, theta, eps, ax, ay) {
    const eps2 = eps * eps;
    const th2 = theta * theta;
    const { comx, comy, mass, half, body, child } = tree;
    const stack = new Int32Array(4 * MAX_DEPTH + 16);
    let interactions = 0;

    for (let i = 0; i < count; i++) {
      const xi = x[i], yi = y[i];
      let fx = 0, fy = 0;
      let sp = 0;
      stack[sp++] = 0;
      while (sp > 0) {
        const node = stack[--sp];
        const b = body[node];
        if (b === i) continue; // don't pull on yourself
        const dx = comx[node] - xi, dy = comy[node] - yi;
        const d2 = dx * dx + dy * dy;
        let use = false;
        if (b !== EMPTY_OR_INTERNAL) {
          use = true; // leaf: exact
        } else {
          const s = 2 * half[node];
          if (s * s < th2 * d2) use = true; // far enough: s/d < theta, squared to avoid sqrt
        }
        if (use) {
          const r2 = d2 + eps2;
          const f = G * mass[node] / (r2 * Math.sqrt(r2));
          fx += f * dx; fy += f * dy;
          interactions++;
        } else {
          const c = node * 4;
          let k;
          if ((k = child[c]) !== -1) stack[sp++] = k;
          if ((k = child[c + 1]) !== -1) stack[sp++] = k;
          if ((k = child[c + 2]) !== -1) stack[sp++] = k;
          if ((k = child[c + 3]) !== -1) stack[sp++] = k;
        }
      }
      ax[i] = fx; ay[i] = fy;
    }
    return interactions;
  }

  /** Exact O(N²) accelerations: every body against every other body. The ground truth. */
  function bruteForceAccel(x, y, m, count, G, eps, ax, ay) {
    const eps2 = eps * eps;
    for (let i = 0; i < count; i++) { ax[i] = 0; ay[i] = 0; }
    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        const dx = x[j] - x[i], dy = y[j] - y[i];
        const r2 = dx * dx + dy * dy + eps2;
        const inv = G / (r2 * Math.sqrt(r2));
        // Newton's third law: the pair pulls equally and oppositely. Compute once, apply twice.
        ax[i] += inv * m[j] * dx; ay[i] += inv * m[j] * dy;
        ax[j] -= inv * m[i] * dx; ay[j] -= inv * m[i] * dy;
      }
    }
    return count * (count - 1) / 2;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 3. SIMULATION
  // ───────────────────────────────────────────────────────────────────────────
  class Simulation {
    constructor(opts) {
      opts = opts || {};
      this.G = opts.G !== undefined ? opts.G : 1;
      this.eps = opts.eps !== undefined ? opts.eps : 0.05; // softening length
      this.theta = opts.theta !== undefined ? opts.theta : 0.7; // Barnes-Hut accuracy knob
      this.dt = opts.dt !== undefined ? opts.dt : 0.005;
      this.useBruteForce = false;
      this.time = 0;
      this.lastInteractions = 0;
      this.tree = new Quadtree(1024);
      this.setBodies({ x: [], y: [], vx: [], vy: [], m: [] });
    }

    setBodies(b) {
      const n = b.x.length;
      this.n = n;
      this.x = Float64Array.from(b.x); this.y = Float64Array.from(b.y);
      this.vx = Float64Array.from(b.vx); this.vy = Float64Array.from(b.vy);
      this.m = Float64Array.from(b.m);
      this.ax = new Float64Array(n); this.ay = new Float64Array(n);
      this.time = 0;
      this.computeAccelerations();
    }

    /** Fill this.ax / this.ay with the current gravitational accelerations. */
    computeAccelerations() {
      if (this.n === 0) { this.lastInteractions = 0; return; }
      if (this.useBruteForce) {
        this.lastInteractions = bruteForceAccel(this.x, this.y, this.m, this.n, this.G, this.eps, this.ax, this.ay);
      } else {
        this.tree.build(this.x, this.y, this.m, this.n);
        this.lastInteractions = barnesHutAccel(this.tree, this.x, this.y, this.n, this.G, this.theta, this.eps, this.ax, this.ay);
      }
    }

    /**
     * Advance by one time step dt using the leapfrog ("kick-drift-kick") integrator:
     *   v ← v + a·dt/2        half kick
     *   x ← x + v·dt          drift
     *   recompute a at new x
     *   v ← v + a·dt/2        half kick
     * Second-order accurate and "symplectic": energy wobbles but does not drift away.
     */
    step() {
      const { n, dt, x, y, vx, vy, ax, ay } = this;
      const h = 0.5 * dt;
      for (let i = 0; i < n; i++) { vx[i] += ax[i] * h; vy[i] += ay[i] * h; }
      for (let i = 0; i < n; i++) { x[i] += vx[i] * dt; y[i] += vy[i] * dt; }
      this.computeAccelerations();
      for (let i = 0; i < n; i++) { vx[i] += ax[i] * h; vy[i] += ay[i] * h; }
      this.time += dt;
    }

    kineticEnergy() {
      let k = 0;
      for (let i = 0; i < this.n; i++) k += 0.5 * this.m[i] * (this.vx[i] * this.vx[i] + this.vy[i] * this.vy[i]);
      return k;
    }

    /** Exact softened potential energy, O(N²): U = -Σ_{i<j} G m_i m_j / sqrt(r² + ε²). */
    potentialEnergy() {
      const { n, x, y, m, G } = this;
      const eps2 = this.eps * this.eps;
      let u = 0;
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          const dx = x[j] - x[i], dy = y[j] - y[i];
          u -= G * m[i] * m[j] / Math.sqrt(dx * dx + dy * dy + eps2);
        }
      }
      return u;
    }

    totalEnergy() { return this.kineticEnergy() + this.potentialEnergy(); }

    momentum() {
      let px = 0, py = 0;
      for (let i = 0; i < this.n; i++) { px += this.m[i] * this.vx[i]; py += this.m[i] * this.vy[i]; }
      return [px, py];
    }
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 4. PRESETS  (G = 1 everywhere, so units are "natural": mass, length, time are unitless)
  // ───────────────────────────────────────────────────────────────────────────

  /** Small, fast, seedable random number generator so presets are reproducible. */
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function gauss(rand) { // Box–Muller
    return Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
  }

  /**
   * A spinning disk galaxy: one heavy "black hole" at the middle plus n-1 light stars.
   * Each star is given the speed of a circular orbit around everything inside its radius:
   *     v = sqrt( G · M(<r) · r² / (r² + ε²)^(3/2) )
   * so the disk starts out roughly balanced (gravity = needed centripetal force).
   */
  function galaxy(n, opts) {
    opts = opts || {};
    const rand = opts.rand || mulberry32(opts.seed || 1);
    const eps = opts.eps !== undefined ? opts.eps : 0.05;
    const cm = opts.centralMass !== undefined ? opts.centralMass : 1.0;
    const diskMass = opts.diskMass !== undefined ? opts.diskMass : 0.5;
    const scale = opts.scale !== undefined ? opts.scale : 0.38;
    const spin = opts.spin !== undefined ? opts.spin : 1; // +1 counter-clockwise, -1 clockwise
    const ns = Math.max(0, n - 1);
    const ms = ns > 0 ? diskMass / ns : 0;

    // radii from an exponential profile (more stars near the middle)
    const radii = [];
    while (radii.length < ns) {
      const r = -scale * Math.log(1 - rand() * 0.97);
      if (r >= 0.09) radii.push(r); // reject stars too close to the center (they would pile up in a ring)
    }
    const order = radii.map((r, i) => i).sort((a, b) => radii[a] - radii[b]);
    const enclosed = new Float64Array(ns); // mass inside each star's radius
    order.forEach((idx, rank) => { enclosed[idx] = cm + ms * rank; });

    const b = { x: [0], y: [0], vx: [0], vy: [0], m: [cm] };
    for (let i = 0; i < ns; i++) {
      const r = radii[i], phi = 2 * Math.PI * rand();
      const vc = Math.sqrt(enclosed[i] * r * r / Math.pow(r * r + eps * eps, 1.5)); // G = 1
      const v = vc * (1 + 0.03 * gauss(rand)); // 3% random scatter
      b.x.push(r * Math.cos(phi)); b.y.push(r * Math.sin(phi));
      b.vx.push(-spin * v * Math.sin(phi)); b.vy.push(spin * v * Math.cos(phi));
      b.m.push(ms);
    }
    return b;
  }

  /** Two galaxies on a fly-by course. */
  function collision(n, opts) {
    opts = opts || {};
    const half = Math.floor(n / 2);
    const g1 = galaxy(half, { seed: 11, scale: 0.35, eps: opts.eps });
    const g2 = galaxy(n - half, { seed: 29, scale: 0.35, spin: -1, eps: opts.eps });
    const out = { x: [], y: [], vx: [], vy: [], m: [] };
    const place = (g, ox, oy, ovx, ovy) => {
      for (let i = 0; i < g.x.length; i++) {
        out.x.push(g.x[i] + ox); out.y.push(g.y[i] + oy);
        out.vx.push(g.vx[i] + ovx); out.vy.push(g.vy[i] + ovy); out.m.push(g.m[i]);
      }
    };
    place(g1, -1.6, -0.45, 0.42, 0.04);
    place(g2, 1.6, 0.45, -0.42, -0.04);
    return out;
  }

  /** A cold, uniform disk of equal masses with no initial motion: it falls inward and bounces. */
  function coldCollapse(n, opts) {
    opts = opts || {};
    const rand = mulberry32((opts && opts.seed) || 7);
    const R = 1.4, M = 1.0;
    const b = { x: [], y: [], vx: [], vy: [], m: [] };
    for (let i = 0; i < n; i++) {
      const r = R * Math.sqrt(rand()), phi = 2 * Math.PI * rand();
      b.x.push(r * Math.cos(phi)); b.y.push(r * Math.sin(phi));
      // a touch of rotation so it does not collapse to a single point
      const v = 0.18 * r;
      b.vx.push(-v * Math.sin(phi)); b.vy.push(v * Math.cos(phi));
      b.m.push(M / n);
    }
    return b;
  }

  /** Three equal masses chasing each other along a figure "8" (Chenciner–Montgomery orbit). */
  function figureEight() {
    const x1 = -0.97000436, y1 = 0.24308753, v3x = -0.93240737, v3y = -0.86473146;
    return {
      x: [x1, -x1, 0], y: [y1, -y1, 0],
      vx: [-v3x / 2, -v3x / 2, v3x], vy: [-v3y / 2, -v3y / 2, v3y],
      m: [1, 1, 1],
    };
  }

  return {
    Quadtree, Simulation, barnesHutAccel, bruteForceAccel,
    presets: { galaxy, collision, coldCollapse, figureEight },
    mulberry32, MAX_DEPTH,
  };
});
