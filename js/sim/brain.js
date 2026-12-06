// LOW 0 simulator: the robot's side. A simulated depth camera, and a simple driving program written for this page.
//
// The camera: rays through a pinhole model of the OAK-D Lite depth view (73 x 58 degrees), cast into the same physics
// world the robot drives in, from where the camera sits on the robot (it tips with the robot). Like the real robot's
// depth model (nrs-edge, 48 ms a frame on the laptop GPU), a frame is ready 48 ms after it was taken, and a new frame
// is taken every 48 ms. Each point is sorted the way the robot's screen shows it: free floor, or an obstacle.
// The driving program is OURS FOR THIS PAGE, not the robot's own code. It keeps the one rule we know from the runs:
// stop when something is closer than the stop distance (0.50 m on the real robot).
import * as THREE from 'three';
import { CAMERA_LOCAL, ROBOT_HALF_W, ROBOT_BACK, SPEC } from './physics.js';

/** the laptop base's back corners are 0.27 m from the point LOW 0 turns about: the room a turn on the spot needs */
const SWEEP = Math.hypot(ROBOT_HALF_W, ROBOT_BACK);
// the outline the turn checks use: the laptop's edge (x +-0.18, z -0.135 .. ROBOT_BACK), a point every 6 cm or less.
// Seven corner points left gaps of 17 cm, where a map cell could touch the edge between two points (park path,
// 2026-12-06: contact with 5 cm of room "measured")
const FOOT = (() => {
  const x0 = -0.18, x1 = 0.18, z0 = -0.135, z1 = ROBOT_BACK, out = [];
  const nx = Math.ceil((x1 - x0) / 0.06), nz = Math.ceil((z1 - z0) / 0.06);
  for (let i = 0; i <= nx; i++) { const x = x0 + (x1 - x0) * i / nx; out.push([x, z0], [x, z1]); }
  for (let j = 1; j < nz; j++) { const z = z0 + (z1 - z0) * j / nz; out.push([x0, z], [x1, z]); }
  return out;
})();
import { BAND_TOP } from './world.js';

const DEG = Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const wrap = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
export const CLS = { NONE: 0, FLOOR: 1, OBST: 2, HIGH: 3, BLIND: 4 };

export class DepthCamera {
  constructor(phys, world, { cols = 41, rows = 13, hfov = 73, vfov = 58, min = 0.35, max = 8, latency = 0.048, period = 0.048 } = {}) {
    Object.assign(this, { phys, W: world, cols, rows, hfov: hfov * DEG, vfov: vfov * DEG, min, max, latency, period });
    this.queue = [];
    this.last = null;          // the newest frame the robot has (already 48 ms old when it arrives)
    this.nextAt = 0;
    this.covered = false;
    this.dirs = [];
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const a = Math.tan(this.hfov / 2) * (2 * i / (cols - 1) - 1), b = Math.tan(this.vfov / 2) * (1 - 2 * j / (rows - 1));
      this.dirs.push(new THREE.Vector3(a, b, -1));       // camera frame: x right, y up, -z ahead; depth = 1 along -z
    }
    this._q = new THREE.Quaternion(); this._p = new THREE.Vector3(); this._d = new THREE.Vector3(); this._u = new THREE.Vector3();
  }
  /** Called every physics step with the simulated time. Returns a newly arrived frame, or null. */
  tick(t, chassis) {
    if (t >= this.nextAt) { this.nextAt = t + this.period; this.queue.push(this._take(t, chassis)); }
    let got = null;
    while (this.queue.length && this.queue[0].t + this.latency <= t) got = this.queue.shift();
    if (got) this.last = got;
    return got;
  }
  _take(t, chassis) {
    const r = chassis.rotation(), p = chassis.translation();
    const q = this._q.set(r.x, r.y, r.z, r.w);
    const o = this._p.copy(CAMERA_LOCAL).applyQuaternion(q).add(p);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q); fwd.y = 0; fwd.normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const up = this._u.set(0, 1, 0).applyQuaternion(q);
    const n = this.dirs.length, cls = new Uint8Array(n), depth = new Float32Array(n), pts = [];
    const org = { x: o.x, y: o.y, z: o.z };
    for (let k = 0; k < n; k++) {
      if (this.covered) { cls[k] = CLS.BLIND; continue; }
      const dc = this.dirs[k], len = dc.length();
      const d = this._d.copy(dc).divideScalar(len).applyQuaternion(q);
      const hit = this.phys.ray(org, { x: d.x, y: d.y, z: d.z }, this.max * len);
      if (!hit) continue;
      const z = hit.t / len;                              // depth along the optical axis, as a depth camera reports it
      if (z > this.max) continue;
      // closer than the camera can measure: no depth there. The program counts it as an obstacle at that spot.
      const near = z < this.min;
      depth[k] = Math.max(z, this.min);
      const h = hit.y - this.W.floorAt(hit.x, hit.z);
      // a drop: the ground ahead falls away below the plane the robot stands on (more than 5 cm, plus 6 cm per metre
      // for a gentle change of slope). A depth camera sees this; the program treats it as an obstacle.
      const ex = hit.x - p.x, ey = hit.y - p.y, ez = hit.z - p.z, dist = Math.hypot(ex, ez);
      const below = ex * up.x + ey * up.y + ez * up.z;
      if (!near && dist < 1.5 && below < -(0.05 + 0.06 * dist)) {
        cls[k] = CLS.OBST;
        pts.push({ a: ex * fwd.x + ez * fwd.z, l: -(ex * right.x + ez * right.z), x: hit.x, z: hit.z, h: below, drop: true });
        continue;
      }
      if ((h > 0.04 && h < BAND_TOP) || (near && h > 0.02)) {
        cls[k] = CLS.OBST;
        const dx = hit.x - p.x, dz = hit.z - p.z;
        pts.push({ a: dx * fwd.x + dz * fwd.z, l: -(dx * right.x + dz * right.z), x: hit.x, z: hit.z, h });
      } else cls[k] = h >= BAND_TOP ? CLS.HIGH : CLS.FLOOR;
    }
    let blind = 0; for (let k = 0; k < n; k++) if (cls[k] === CLS.BLIND) blind++;
    return { t, cls, depth, pts, blind: blind / n, org: { x: o.x, y: o.y, z: o.z }, pose: { x: p.x, z: p.z, fwd, right } };
  }
}

// ------------------------------------------------------------------ the planner (A* on the place's grid)
export class Planner {
  constructor(world) {
    this.W = world;
    const N = world.NX * world.NZ;
    this.sensed = new Float32Array(N).fill(-1e9);       // when the camera last saw an obstacle in this cell (seconds)
    this.stuck = new Float32Array(N).fill(-1e9);        // when the robot got stuck facing this cell (kept 2 minutes)
    this.dist = new Float32Array(N);
  }
  see(frame, t) {
    const W = this.W;
    for (const p of frame.pts) { const c = W.cellAt(p.x, p.z); if (c >= 0) this.sensed[c] = t; }
  }
  /** blocked cells: the map's obstacles and fence, objects the visitor placed, and what the camera saw lately */
  _field(objects, t, ignoreNear) {
    const W = this.W, NX = W.NX, NZ = W.NZ, D = this.dist, INF = 1e9;
    for (let c = 0; c < NX * NZ; c++) D[c] = W.top[c] > 0 || W.wall[c] || (W.far[c] && !this.farOpen) || W.drop[c] || t - this.sensed[c] < 12 || t - this.stuck[c] < 120 ? 0 : INF;
    for (const o of objects) {
      if (o.segment) {                                    // a wall: every cell along it
        const [ax, az, bx, bz] = o.segment, L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L / (W.cell * 0.5)));
        for (let i = 0; i <= n; i++) { const c = W.cellAt(ax + (bx - ax) * i / n, az + (bz - az) * i / n); if (c >= 0) D[c] = 0; }
        continue;
      }
      if (!o.footprint) continue;
      const f = o.footprint();
      if (!f) continue;
      const [ax, az, bx, bz] = f;
      for (let iz = Math.max(0, Math.floor((az - W.z0) / W.cell)); iz <= Math.min(NZ - 1, Math.ceil((bz - W.z0) / W.cell)); iz++)
        for (let ix = Math.max(0, Math.floor((ax - W.x0) / W.cell)); ix <= Math.min(NX - 1, Math.ceil((bx - W.x0) / W.cell)); ix++) D[iz * NX + ix] = 0;
    }
    if (ignoreNear) {                                     // the robot's own spot is never blocked (it is standing there)
      // what the camera saw and the stuck marks near it are cleared; the map's hazards (a steep slope, a drop, the edge)
      // stay, else re-plan after re-plan the robot creeps through a thin band of them 0.3 m at a time (a fall on the
      // street, 2026-12-06). Only when it already stands on one is its own footprint cleared, so it can plan out.
      const [x, z, rr] = ignoreNear, c0 = W.cellAt(x, z);
      if (c0 >= 0) {
        const ix0 = c0 % NX, iz0 = (c0 / NX) | 0, haz = e => W.wall[e] || W.far[e] || W.drop[e], onHaz = haz(c0);
        const k = Math.ceil(rr / W.cell), kf = Math.ceil(0.2 / W.cell);
        for (let dz = -k; dz <= k; dz++) for (let dx = -k; dx <= k; dx++) {
          const ix = ix0 + dx, iz = iz0 + dz;
          if (ix < 0 || iz < 0 || ix >= NX || iz >= NZ || dx * dx + dz * dz > k * k) continue;
          const e = iz * NX + ix;
          if (W.wall[e]) continue;
          if (haz(e) && !(onHaz && dx * dx + dz * dz <= kf * kf)) continue;
          D[e] = INF;
        }
      }
    }
    // chamfer distance (metres) from the nearest blocked cell, two passes
    const a = W.cell, b = W.cell * Math.SQRT2;
    for (let iz = 0; iz < NZ; iz++) for (let ix = 0; ix < NX; ix++) {
      const c = iz * NX + ix; let v = D[c];
      if (ix > 0) v = Math.min(v, D[c - 1] + a);
      if (iz > 0) { v = Math.min(v, D[c - NX] + a); if (ix > 0) v = Math.min(v, D[c - NX - 1] + b); if (ix < NX - 1) v = Math.min(v, D[c - NX + 1] + b); }
      D[c] = v;
    }
    for (let iz = NZ - 1; iz >= 0; iz--) for (let ix = NX - 1; ix >= 0; ix--) {
      const c = iz * NX + ix; let v = D[c];
      if (ix < NX - 1) v = Math.min(v, D[c + 1] + a);
      if (iz < NZ - 1) { v = Math.min(v, D[c + NX] + a); if (ix < NX - 1) v = Math.min(v, D[c + NX + 1] + b); if (ix > 0) v = Math.min(v, D[c + NX - 1] + b); }
      D[c] = v;
    }
    return D;
  }
  /** A path from (sx, sz) to (gx, gz) as [[x, z], ...], or null. clearance = the robot's half width + a margin. */
  plan(sx, sz, gx, gz, objects, t, clearance = SWEEP + 0.03) {
    const W = this.W, NX = W.NX, NZ = W.NZ, N = NX * NZ;
    let s = W.cellAt(sx, sz), g = W.cellAt(gx, gz);
    if (s < 0 || g < 0) return null;
    // the robot stands past the edge of what the recording saw (a back-out or a turn took it there): the edge is then
    // open but dear (10 x), so the way out is the shortest way back onto seen floor
    this.farOpen = !!W.far[s];
    const D = this._field(objects, t, [sx, sz, clearance + 0.05]);
    const farCost = this.farOpen ? 10 : 0;
    this.farOpen = false;
    g = this._nearestFree(g, D, clearance);
    if (g < 0) return null;
    const G = new Float32Array(N).fill(Infinity), P = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
    const gix = g % NX, giz = (g / NX) | 0;
    const hfun = c => { const dx = Math.abs(c % NX - gix), dz = Math.abs(((c / NX) | 0) - giz); return W.cell * (Math.max(dx, dz) + 0.4142 * Math.min(dx, dz)); };
    const heap = new MinHeap();
    G[s] = 0; heap.push(s, hfun(s));
    const steps = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
    let n = 0, found = false;
    while (heap.size && n++ < 2e6) {
      const c = heap.pop();
      if (closed[c]) continue;
      if (c === g) { found = true; break; }
      closed[c] = 1;
      const ix = c % NX, iz = (c / NX) | 0;
      for (const [dx, dz, w] of steps) {
        const jx = ix + dx, jz = iz + dz;
        if (jx < 0 || jz < 0 || jx >= NX || jz >= NZ) continue;
        const e = jz * NX + jx;
        // near the start the robot may move through tight cells (it is standing there already), never through a blocked one
        if (closed[e] || (D[e] < clearance && !(D[e] > 0 && Math.hypot(W.x0 + jx * W.cell - sx, W.z0 + jz * W.cell - sz) < clearance + 0.12))) continue;
        const cost = W.cell * w * (1 + 5 * Math.max(0, 0.55 - D[e]) + (W.known[e] ? 0 : W.unknownCost ?? 0.6) + (W.far[e] ? farCost : 0));
        const ng = G[c] + cost;
        if (ng < G[e]) { G[e] = ng; P[e] = c; heap.push(e, ng + hfun(e)); }
      }
    }
    if (!found) return null;
    const cells = [];
    for (let c = g; c >= 0; c = P[c]) cells.push(c);
    cells.reverse();
    const pts = cells.map(c => [W.x0 + (c % NX) * W.cell, W.z0 + ((c / NX) | 0) * W.cell]);
    return farCost ? pts : this._shortcut(pts, D, clearance);   // a way back from past the edge keeps its cells
  }
  _nearestFree(g, D, clr) {
    const W = this.W, NX = W.NX, NZ = W.NZ, gx = g % NX, gz = (g / NX) | 0;
    for (let r = 0; r < 40; r++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
      const x = gx + dx, z = gz + dz;
      if (x < 0 || z < 0 || x >= NX || z >= NZ) continue;
      if (D[z * NX + x] >= clr) return z * NX + x;
    }
    return -1;
  }
  _shortcut(pts, D, clr) {
    if (pts.length < 3) return pts;
    const W = this.W, out = [pts[0]];
    const free = (a, b) => {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(L / (W.cell * 0.5));
      for (let i = 1; i < n; i++) { const c = W.cellAt(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n); if (c < 0 || D[c] < clr + 0.05) return false; }
      return true;
    };
    let i = 0;
    while (i < pts.length - 1) {
      let j = pts.length - 1;
      while (j > i + 1 && !free(pts[i], pts[j])) j--;
      out.push(pts[j]); i = j;
    }
    return out;
  }
}

class MinHeap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(k, v) {
    const K = this.k, V = this.v; let i = K.length; K.push(k); V.push(v);
    while (i > 0) { const p = (i - 1) >> 1; if (V[p] <= v) break; K[i] = K[p]; V[i] = V[p]; i = p; }
    K[i] = k; V[i] = v;
  }
  pop() {
    const K = this.k, V = this.v, top = K[0], lk = K.pop(), lv = V.pop();
    if (K.length) {
      let i = 0; const n = K.length;
      for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && V[c + 1] < V[c]) c++; if (V[c] >= lv) break; K[i] = K[c]; V[i] = V[c]; i = c; }
      K[i] = lk; V[i] = lv;
    }
    return top;
  }
}

// ------------------------------------------------------------------ the driving program
/**
 * modes: 'manual' (the visitor drives), 'roam' (drive about and keep away from things), 'goto' (drive to a flag),
 * 'patrol' (flags in turn). Output: { v (m/s forward), w (rad/s, + = left) } at 20 Hz; status text for the page.
 */
export class Driver {
  constructor(world, planner) {
    this.W = world; this.planner = planner;
    this.mode = 'roam';
    this.stop = 0.50;            // metres from the camera (the real robot's setting)
    this.vmax = 0.45;
    this.state = 'go'; this.turnDir = 1; this.turnT = 0; this.wander = 0; this.blockedT = 0; this.waitT = 0;
    this.goals = []; this.goalI = 0; this.path = null; this.status = '';
    this.manual = { v: 0, w: 0 };
    this.front = Infinity;
  }
  setMode(m) { this.mode = m; this.state = 'go'; this.path = null; this.blockedT = 0; this.unstick = 0; this.backT = 0; this.flipT = 0; this.goalStuck = 0; this.goalBlocked = 0; this.blockedAt = null; if (m !== 'goto' && m !== 'patrol' && m !== 'mission') this.goals = []; }
  setGoals(list) { this.gaveUp = false; this.goals = list; this.goalI = 0; this.path = null; this.state = 'go'; this.goalStuck = 0; this.goalBlocked = 0; this.blockedAt = null; }
  /** a flag it cannot reach: patrol goes on to the next flag, a mission skips the light, go-to stops */
  _giveUp(reason = 'stuck') {
    this.path = null; this.goalStuck = 0; this.goalBlocked = 0; this.blockedAt = null; this.gaveUpWhy = reason;
    if (this.mode === 'mission') { this.onGiveUp?.(reason); return; }
    if (this.mode === 'patrol' && this.goals.length > 1) { this.goalI = (this.goalI + 1) % this.goals.length; return; }
    this.goals = []; this.gaveUp = true;
    this.onFlags?.();                                // the flag it gave up on leaves the view
  }

  /** clearance ahead (metres from the camera) inside the robot's own width, turned by angle th (+ = left) */
  _clear(pts, th, half = ROBOT_HALF_W + 0.04) {
    const c = Math.cos(th), s = Math.sin(th);
    let m = Infinity;
    for (const p of pts) {
      const a = p.a * c + p.l * s, l = -p.a * s + p.l * c;
      if (a > 0 && Math.abs(l) < half) m = Math.min(m, a - 0.09);
    }
    return m;
  }

  /** the map's own obstacles as a distance field (metres), made once: the robot drives in a place it has mapped */
  _mapD() { return this.mapD || (this.mapD = Float32Array.from(this.planner._field([], 1e9, null))); }
  /** the map's obstacles the LAPTOP can meet (10 cm and up, and the fence), as a distance field (metres), made once.
   *  The laptop's underside is 12.5 cm up: it passes over a 7 cm ledge, and with that ledge counted the outline check
   *  read "touching" all the time and judged nothing (building site, 2026-12-06: two tip-overs at one block) */
  _mapDHigh() {
    if (this.mapDH && this.mapDHW === this.W) return this.mapDH;
    const W = this.W, NX = W.NX, NZ = W.NZ, D = new Float32Array(NX * NZ), a = W.cell, b = W.cell * Math.SQRT2;
    for (let c = 0; c < NX * NZ; c++) D[c] = W.top[c] >= 0.10 || W.wall[c] ? 0 : 1e9;
    for (let iz = 0; iz < NZ; iz++) for (let ix = 0; ix < NX; ix++) {
      const c = iz * NX + ix; let v = D[c];
      if (ix > 0) v = Math.min(v, D[c - 1] + a);
      if (iz > 0) { v = Math.min(v, D[c - NX] + a); if (ix > 0) v = Math.min(v, D[c - NX - 1] + b); if (ix < NX - 1) v = Math.min(v, D[c - NX + 1] + b); }
      D[c] = v;
    }
    for (let iz = NZ - 1; iz >= 0; iz--) for (let ix = NX - 1; ix >= 0; ix--) {
      const c = iz * NX + ix; let v = D[c];
      if (ix < NX - 1) v = Math.min(v, D[c + 1] + a);
      if (iz < NZ - 1) { v = Math.min(v, D[c + NX] + a); if (ix < NX - 1) v = Math.min(v, D[c + NX + 1] + b); if (ix > 0) v = Math.min(v, D[c + NX - 1] + b); }
      D[c] = v;
    }
    this.mapDHW = W;
    return (this.mapDH = D);
  }
  /** how far the robot's centre can go in direction th (+ = left) before the map, or a spot where it got stuck,
   *  comes too close. Things above the camera's view (a table edge, a shelf) are in the map but not in the image. */
  _mapClear(th) {
    const me = this.me, W = this.W, D = this._mapD(), thr = SWEEP + 0.02;       // stop where it can still turn
    if (!me) return Infinity;
    const h = me.h + th, dx = -Math.sin(h), dz = -Math.cos(h), c0 = W.cellAt(me.x, me.z), d0 = c0 >= 0 ? D[c0] : 0;
    const bumps = this.bumpPts || [];
    for (let s = 0.05; s <= 1.6; s += 0.05) {
      const x = me.x + dx * s, z = me.z + dz * s, c = W.cellAt(x, z);
      if (c < 0) return s - 0.05;
      const d = D[c];
      if (d < thr && d < d0 - 0.03) return s - 0.05;
      for (const b of bumps) if (Math.hypot(x - b.x, z - b.z) < 0.24) return s - 0.05;
    }
    return Infinity;
  }
  /** the map's room around the robot's outline (laptop corners included), turned by dh and moved dv forward */
  _fp(dh, dv) {
    const me = this.me, D = this._mapDHigh(), W = this.W;
    if (!me) return 1;
    const h = me.h + dh, cx = me.x - Math.sin(me.h) * dv, cz = me.z - Math.cos(me.h) * dv;
    const rx = Math.cos(h), rz = -Math.sin(h), bx = Math.sin(h), bz = Math.cos(h);
    let m = Infinity;
    for (const [x, z] of FOOT) { const c = W.cellAt(cx + rx * x + bx * z, cz + rz * x + bz * z); m = Math.min(m, c < 0 ? 0 : D[c]); }
    // D runs between cell centres: an obstacle's box reaches half a cell nearer, and the outline point can sit half a
    // cell from its own cell's centre. Half a cell only read 5 cm of room at a laptop corner that touched (park, 10 cm cells)
    return m - W.cell;
  }
  /** camera and map together */
  _both(pts, th) { return Math.min(this._clear(pts, th), this._mapClear(th)); }

  /** dt: seconds since the last call; frame: the newest camera frame; me: { x, z, h (heading), v, w } */
  update(dt, t, frame, me, objects) {
    const pts = frame ? frame.pts : [];
    const blind = frame ? frame.blind > 0.5 : true;
    this.me = me;
    if (this.bumpPts) this.bumpPts = this.bumpPts.filter(b => t - b.t < 120);
    const front = this.front = this._clear(pts, 0);
    if (this.mode === 'manual') {
      this.status = front < this.stop ? `You drive. Something ${front.toFixed(2)} m ahead.` : 'You drive.';
      return this.manual;
    }
    if (blind) { this.status = 'The camera sees nothing: stopped (safety rule of this program).'; return { v: 0, w: 0 }; }
    // stuck: the wheels are driven forward but the robot does not move (a low edge the camera cannot see, a wheel
    // hung up): back out and turn, and remember the spot as an obstacle for the planner
    if (this.unstick > 0) {
      this.unstick -= dt;
      const e = this.escape || -1;
      this.status = `Stuck: the wheels turn but the robot does not move. ${e < 0 ? 'Backing out' : 'Pulling forward'}.`;
      return this.unstick > 0.5 ? { v: 0.15 * e, w: 0 } : { v: 0.1 * e, w: 0.9 * this.turnDir };   // straight first, then turn
    }
    const L = this._lastCmd;
    if (L && (Math.abs(L.v) > 0.04 || Math.abs(L.w) > 0.4) && Math.abs(me.v) < 0.02 && Math.abs(me.w) < 0.12) this.stuckT = (this.stuckT || 0) + dt; else this.stuckT = 0;
    if (this.stuckT > 1.5) {
      this.stuckT = 0; this.unstick = 1.2; this.stuckN = (this.stuckN || 0) + 1; this.path = null;
      // which way out: the side of the map with more room for the whole outline, back or forward, then the turn
      const bk = this._fp(0, -0.15), fw = front > 0.3 ? this._fp(0, 0.15) : -1;
      this.escape = fw > bk ? 1 : -1;
      const tl = this._fp(0.35, 0), tr = this._fp(-0.35, 0);
      this.turnDir = Math.abs(tl - tr) < 0.01 ? (Math.random() < 0.5 ? 1 : -1) : tl > tr ? 1 : -1;
      const ax = me.x - Math.sin(me.h) * 0.25, az = me.z - Math.cos(me.h) * 0.25, c = this.W.cellAt(ax, az);
      if (c >= 0) this.planner.sensed[c] = t;
      for (const [ox, oz] of [[0, 0], [0.05, 0], [-0.05, 0], [0, 0.05], [0, -0.05]]) { const k = this.W.cellAt(ax + ox, az + oz); if (k >= 0) this.planner.stuck[k] = t; }
      // the same flag, stuck again and again: give it up (a program on the robot needs the same rule)
      if (this.mode !== 'roam' && this.goals.length) {
        this.goalStuck = (this.goalStuck || 0) + 1;
        if (this.goalStuck >= 4) { this.goalStuck = 0; this.unstick = 1.2; this._giveUp('stuck'); }
      }
      (this.bumpPts || (this.bumpPts = [])).push({ x: ax, z: az, t });            // and for roaming, for two minutes
      return { v: 0, w: 0 };
    }
    let c;
    if (this.backT > 0) {                               // making room to turn: straight back (or forward), slowly
      this.backT -= dt;
      if (this.backV > 0 && front < 0.2) this.backT = 0;    // forward only while the camera sees room
      this.status = `Too close to turn on the spot: ${this.backV < 0 ? 'backing out' : 'pulling forward'} first.`;
      c = { v: this.backV, w: 0 };
    } else {
      if (this.mode === 'roam') {
        c = this._roam(dt, pts, front); this.lastW = me.w;
        // roaming has no goal behind a narrow gap: do not drive on where the outline 0.2 m ahead would come within
        // 8 cm of the map and nearer than now. Turn here, while there is room (park path, 2026-12-06: 25 scrapes in
        // a gap the laptop could enter but not turn in)
        if (c.v > 0.03) {
          const now = this._fp(0, 0);
          if (this._fp(0, 0.2) < Math.min(0.08, now - 0.005)) c = { v: 0, w: (this.turnDir || 1) * Math.max(0.8, Math.abs(c.w)) };
        }
      }
      else {
        c = this._goto(dt, t, pts, front, me, objects);
        // the path keeps the robot's centre clear, not the laptop's corners. When the outline 0.3 s ahead would overlap
        // the map (and more than now), stop; after 0.5 s mark the spot ahead and plan again (building site,
        // 2026-12-06: the corner met a 23-45 cm block, the wheels climbed its face, the robot tipped at 47 degrees)
        const now = c.v > 0.03 ? this._fp(0, 0) : 1;
        if (c.v > 0.03 && this._fp(c.w * 0.3, c.v * 0.3) < Math.min(0, now - 0.005)) {
          this.mapBlockT = (this.mapBlockT || 0) + dt;
          if (this.mapBlockT > 0.5) {
            this.mapBlockT = 0; this.path = null;
            const ax = me.x - Math.sin(me.h) * 0.35, az = me.z - Math.cos(me.h) * 0.35;   // beyond the 0.27 m the planner keeps open round the robot
            for (const [ox, oz] of [[0, 0], [0.05, 0], [-0.05, 0], [0, 0.05], [0, -0.05]]) { const k = this.W.cellAt(ax + ox, az + oz); if (k >= 0) this.planner.sensed[k] = t; }
            // it counts as a block on the way, with the same rule as the camera's: 6 blocks with less than 0.5 m of
            // progress between them and the flag counts as one it cannot reach (else stop, plan, stop with no end)
            const goal = this.goals[this.goalI];
            if (goal) {
              const dGoal = Math.hypot(goal[0] - me.x, goal[1] - me.z);
              if (this.blockedAt == null || this.blockedAt - dGoal >= 0.5) this.goalBlocked = 0;
              this.blockedAt = dGoal;
              this.goalBlocked = (this.goalBlocked || 0) + 1;
              if (this.goalBlocked >= 6) { this._giveUp('blocked'); this._lastCmd = { v: 0, w: 0 }; return { v: 0, w: 0 }; }
            }
          }
          this.status = 'The laptop corner would touch the map here: planning again.';
          c = { v: 0, w: c.w };
        } else this.mapBlockT = 0;
      }
      // a turn on the spot swings the laptop's back corners round 0.27 m, where the camera cannot see. Check the
      // outline against the map first: turn the other way round, or make room, when the corners would hit.
      // An arc (driving and turning) swings them too: when the outline 0.4 s ahead comes within 4 cm of the map and
      // nearer than now, drive straight if that has room, or stop and let the turn check below decide
      // (office run 5, 2026-12-06: the laptop's back corner hit a 13-22 cm ledge in arcs at 0.1-0.15 m/s).
      if (Math.abs(c.v) >= 0.06 && Math.abs(c.w) > 0.3) {
        const now = this._fp(0, 0), ahead = this._fp(c.w * 0.4, c.v * 0.4);
        if (ahead < Math.min(0.04, now - 0.005)) c = this._fp(0, c.v * 0.4) >= Math.min(0.04, now) ? { v: c.v, w: 0 } : { v: 0, w: c.w };
      }
      if (Math.abs(c.v) < 0.06 && Math.abs(c.w) > 0.3) {
        const dir = Math.sign(c.w), now = this._fp(0, 0);
        if (this.flipT > t) c = { v: 0, w: this.flipDir * Math.abs(c.w) };
        else if (this._fp(dir * 0.3, 0) < Math.min(0.06, Math.max(0.01, now - 0.005))) {
          this.flips = (this.flips || []).filter(f => t - f < 6);
          if (this.flips.length < 2 && this._fp(-dir * 0.3, 0) >= Math.min(0.08, now)) { this.flips.push(t); this.flipT = t + 1.5; this.flipDir = -dir; this.turnDir = -dir; c = { v: 0, w: -c.w }; }
          else if (!(this.backCool > t)) {
            // no room to turn either way here: drive straight to where there is more (up to 0.3 m), then turn
            let best = now, bv = 0;
            for (const d of [0.1, 0.2, 0.3]) {
              const bk = this._fp(0, -d), fw = front > d + 0.15 ? this._fp(0, d) : -1;
              if (bk > best + 0.01) { best = bk; bv = -1; }
              if (fw > best + 0.01) { best = fw; bv = 1; }
            }
            if (bv) { this.backV = 0.1 * bv; this.backT = 2.5; this.backCool = t + 5; this.flips = []; c = { v: this.backV, w: 0 }; }
          }
        }
      }
    }
    this._lastCmd = c;
    return c;
  }

  _roam(dt, pts, camFront) {
    const front = Math.min(camFront, this._mapClear(0));
    this.wander = clamp(this.wander + (Math.random() - 0.5) * 1.2 * dt - this.wander * 0.15 * dt, -0.5, 0.5);
    if (this.state === 'back') {                         // boxed in: back out slowly, then look again
      this.turnT += dt;
      // the camera looks forward: the map must say there is room behind (office run 5, 2026-12-06: backed into an
      // 18 cm box with 2 cm of room)
      const now = this._fp(0, 0);
      if (this.turnT > 1.2 || this._fp(0, -0.05) < Math.min(0.03, now - 0.005)) { this.state = 'turn'; this.turnT = 0; this.turned = 0; }
      this.status = 'Boxed in: backing out.';
      return { v: -0.12, w: 0 };
    }
    if (this.state === 'turn') {
      this.turnT += dt; this.turned += Math.abs(this.lastW || 0) * dt;
      const open = this._both(pts, 0);
      // leave the turn when the way ahead is open; after a full look round, take any way past the stop distance
      if (this.turnT > 0.4 && (open > this.stop + 0.45 || (this.turned > 1.3 * Math.PI && open > this.stop + 0.05))) this.state = 'go';
      else if (this.turned > 2.6 * Math.PI) { this.state = 'back'; this.turnT = 0; }
      this.status = `Turning away: something ${isFinite(front) ? front.toFixed(2) + ' m' : ''} ahead.`;
      return { v: 0, w: 1.4 * this.turnDir };
    }
    if (front < this.stop) {
      let L = 0, Rr = 0;
      for (let k = 1; k <= 8; k++) { L += Math.min(4, this._both(pts, k * 4.5 * DEG)); Rr += Math.min(4, this._both(pts, -k * 4.5 * DEG)); }
      this.turnDir = L >= Rr ? 1 : -1; this.state = 'turn'; this.turnT = 0; this.turned = 0;
      this.status = `Stop: something ${front.toFixed(2)} m ahead (stop distance ${this.stop.toFixed(2)} m).`;
      return { v: 0, w: 0 };
    }
    let best = 0, bestS = -Infinity;
    for (let th = -34 * DEG; th <= 34 * DEG + 1e-6; th += 4 * DEG) {
      const s = Math.min(this._both(pts, th), 3.5) - 0.9 * Math.abs(th - this.wander);
      if (s > bestS) { bestS = s; best = th; }
    }
    const k = clamp((front - this.stop) / 0.9, 0.2, 1);
    this.status = 'Driving about. Keeping clear of what the camera sees and of the map.';
    return { v: this.vmax * k * Math.cos(best), w: clamp(2.2 * best, -1.6, 1.6) };
  }

  _goto(dt, t, pts, front, me, objects) {   // eslint-disable-line
    if (!this.goals.length) { this.status = this.gaveUp ? (this.gaveUpWhy === 'outside' ? 'The flag is now outside the part of the map that is loaded. Click the floor for a new one.' : this.gaveUpWhy === 'blocked' ? 'Gave up: the way to that flag stayed blocked. Click the floor for a new one.' : 'Gave up: stuck four times on the way to that flag. Click the floor for a new one.') : this.mode === 'patrol' ? 'Click the floor to set patrol flags.' : 'Click the floor to set a flag.'; return { v: 0, w: 0 }; }
    const goal = this.goals[this.goalI];
    if (!this.path) {
      this.path = this.planner.plan(me.x, me.z, goal[0], goal[1], objects, t);
      this.pathI = 0;
      if (!this.path) this.path = this.planner.plan(me.x, me.z, goal[0], goal[1], objects, t, ROBOT_HALF_W + 0.04);   // a tighter try: no room to turn on the way
      if (!this.path) this.path = this.planner.plan(me.x, me.z, goal[0], goal[1], objects, t, ROBOT_HALF_W - 0.02);
      if (!this.path) {
        this.waitT += dt; this.status = 'No free way to the flag. Waiting.';
        if (this.waitT > 3) { this.waitT = 0; this.planner.sensed.fill(-1e9); }        // forget what it saw and try again
        return { v: 0, w: 0 };
      }
    }
    const P = this.path;
    // the point ahead on the path (pure pursuit, 0.35 m look-ahead)
    let near = this.pathI, nd = Infinity;
    for (let i = this.pathI; i < P.length; i++) { const d = Math.hypot(P[i][0] - me.x, P[i][1] - me.z); if (d < nd) { nd = d; near = i; } }
    this.pathI = near;
    const end = P[P.length - 1], dEnd = Math.hypot(end[0] - me.x, end[1] - me.z);
    if (dEnd < 0.15) {
      if (this.mode === 'patrol' && this.goals.length > 1) { this.goalI = (this.goalI + 1) % this.goals.length; this.path = null; this.goalStuck = 0; this.goalBlocked = 0; }
      else if (this.mode === 'mission') { this.path = null; this.goalStuck = 0; this.goalBlocked = 0; this.onReach?.(); }
      else { this.goals = []; this.path = null; }
      this.status = 'Reached the flag.';
      return { v: 0, w: 0 };
    }
    // pure pursuit: the robot's nearest point ON the path (not the next corner), then 0.6 m further along it. Aiming
    // at the next corner let a robot pushed sideways drive a parallel line, across what the path went round (a fall
    // into a dip on the street, 2026-12-06: 0.7 m off a 12 m straight).
    let tx = end[0], tz = end[1];
    {
      let bi = Math.max(0, near - 1), bu = 0, bd = Infinity;
      for (let i = Math.max(0, near - 1); i < Math.min(P.length - 1, near + 2); i++) {
        const a = P[i], b = P[i + 1], vx = b[0] - a[0], vz = b[1] - a[1], L2 = vx * vx + vz * vz;
        const u = L2 > 1e-9 ? clamp(((me.x - a[0]) * vx + (me.z - a[1]) * vz) / L2, 0, 1) : 0;
        const d = Math.hypot(a[0] + u * vx - me.x, a[1] + u * vz - me.z);
        if (d < bd) { bd = d; bi = i; bu = u; }
      }
      // the look-ahead shortens where the straight line to the aim point passes nearer the map than the robot's half
      // width + 3 cm: a 0.6 m chord cuts a tight corner by up to 0.2 m (office run 5: 6 bumps on one ledge, 2026-12-06)
      const D = this._mapD(), W = this.W;
      const chordOk = (x, z) => {
        for (let k = 1; k <= 6; k++) { const c = W.cellAt(me.x + (x - me.x) * k / 6, me.z + (z - me.z) * k / 6); if (c >= 0 && D[c] < ROBOT_HALF_W + 0.03) return false; }
        return true;
      };
      for (const look of [0.6, 0.45, 0.3, 0.2]) {
        let left = look, i = bi, u = bu; tx = end[0]; tz = end[1];
        while (i < P.length - 1) {
          const a = P[i], b = P[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]), rest = L * (1 - u);
          if (rest >= left) { const k = u + left / Math.max(L, 1e-9); tx = a[0] + k * (b[0] - a[0]); tz = a[1] + k * (b[1] - a[1]); break; }
          left -= rest; i++; u = 0;
        }
        if (chordOk(tx, tz)) break;
      }
      if (bi > this.pathI) this.pathI = bi;
    }
    const want = Math.atan2(-(tx - me.x), -(tz - me.z));
    const e = wrap(want - me.h);
    // the camera's rule first: something seen ON THE WAY (within the robot's half width of the next metre of the
    // path) closer than the stop distance, or anything at all 15 cm in front: stop; if it stays, plan round it
    let onWay = Infinity;
    for (const p of pts) {
      let along = 0, px = me.x, pz = me.z;
      for (let i = near; i < P.length && along < 1.2; i++) {
        const [qx, qz] = P[i], L = Math.hypot(qx - px, qz - pz);
        if (L > 1e-6) {
          const u = clamp(((p.x - px) * (qx - px) + (p.z - pz) * (qz - pz)) / (L * L), 0, 1);
          const d = Math.hypot(p.x - (px + u * (qx - px)), p.z - (pz + u * (qz - pz)));
          if (d < ROBOT_HALF_W + 0.02) { onWay = Math.min(onWay, along + u * L - 0.09); break; }
        }
        along += L; px = qx; pz = qz;
      }
    }
    if ((onWay < this.stop || front < 0.15) && Math.abs(e) < 70 * DEG) {
      front = Math.min(front, onWay);
      this.blockedT += dt;
      if (this.blockedT > 1.0) {
        this.blockedT = 0; this.path = null;
        // too close to turn on the spot without touching it: back away first, then plan again
        if (front < 0.25) { this.unstick = 0.9; this.escape = -1; this.turnDir = Math.sign(e) || 1; }
        // the planner leaves the robot's own spot open, so a block within reach can come back on every new path:
        // after 6 blocks on the way to one flag, it counts as a flag it cannot reach
        // (6 blocks with less than 0.5 m of progress between them: a person who crosses and goes on does not count)
        const dGoal = Math.hypot(goal[0] - me.x, goal[1] - me.z);
        if (this.blockedAt == null || this.blockedAt - dGoal >= 0.5) { this.goalBlocked = 0; }
        this.blockedAt = dGoal;
        this.goalBlocked = (this.goalBlocked || 0) + 1;
        if (this.goalBlocked >= 6) { this._giveUp('blocked'); return { v: 0, w: 0 }; }
      }
      this.status = `Stop: something ${front.toFixed(2)} m ahead. Planning a way round.`;
      return { v: 0, w: 0 };
    }
    this.blockedT = 0;
    this.status = this.mode === 'patrol' ? `Patrol: flag ${this.goalI + 1} of ${this.goals.length}, ${dEnd.toFixed(1)} m.` : `Driving to the flag, ${dEnd.toFixed(1)} m.`;
    if (Math.abs(e) > 50 * DEG) return { v: 0, w: 1.5 * Math.sign(e) };
    const k = clamp((front - this.stop) / 0.9, 0.25, 1);
    return { v: this.vmax * k * Math.max(0.15, Math.cos(e)) * clamp(dEnd / 0.5, 0.3, 1), w: clamp(2.4 * e, -1.6, 1.6) };
  }
}

/** Speeds -> left/right motor duty for skid steering (feed-forward + a little feedback on the measured motion). */
export class MotorMix {
  constructor() { this.iv = 0; this.iw = 0; }
  duty(cmd, meas, dt, motor) {
    const vw = motor.w0 * SPEC.wheelR.v;                  // wheel rim speed at full duty and no load, m/s
    const B = SPEC.track.v * 1.7;                         // skid steering needs more wheel speed difference than a cart
    const ev = cmd.v - meas.v, ew = cmd.w - meas.w;
    this.iv = clamp(this.iv + ev * dt, -0.3, 0.3); this.iw = clamp(this.iw + ew * dt, -1.5, 1.5);
    if (Math.abs(cmd.v) < 1e-3 && Math.abs(cmd.w) < 1e-3) { this.iv = 0; this.iw = 0; }
    const v = cmd.v + 0.6 * ev + 0.8 * this.iv, w = cmd.w + 0.8 * ew + 1.2 * this.iw;
    let l = (v - w * B / 2) / vw, r = (v + w * B / 2) / vw;
    // a turn on the spot must first break the tyres' sideways grip: a fixed extra duty difference while turning
    const kick = clamp(Math.abs(cmd.w) / 0.5, 0, 1) * 0.22 * Math.sign(cmd.w);
    l -= kick; r += kick;
    const s = Math.max(1, Math.abs(l), Math.abs(r));
    return [l / s, r / s];
  }
}
