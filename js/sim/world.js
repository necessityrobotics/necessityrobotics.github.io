// LOW 0 simulator: the world. One recorded place becomes a physical floor.
//
// Inputs (the same files the 3-D places use): traj.json (the camera's path and the gravity "up" of the map),
// points.json + points.bin (the measured 3-D points of the place, map frame, metres).
// Output: a 2.5-D elevation grid in the WORLD frame (the map turned so that gravity "up" = +Y, as the splats are drawn):
//   floor[c]  the floor height of cell c (metres, world Y)
//   top[c]    0 = free floor, else the height of an obstacle above the floor (metres)
//   known[c]  1 = the recording saw this cell (floor or obstacle), 0 = never seen
//   wall[c]   1 = far outside what the recording saw: the edge of the place (a physical fence in the simulator)
// This is what a mobile robot's elevation map holds. The grid becomes one Rapier height field (physics.js).
import * as THREE from 'three';
import { asset } from '../config.js';
import { mapBytes, mapJSON } from '../viewer/assets.js';

const UP = new THREE.Vector3(0, 1, 0);
export const BAND_TOP = 0.45;        // obstacles: points between 3.5 cm and 45 cm above the floor (LOW 0 is 0.39 m tall)
const BAND_LOW = 0.035;
const ROBOT_CLEAR = 0.40;              // LOW 0 is 0.39 m tall: an underside this high lets it pass

/** id -> { camH (camera height above the floor, metres), cell (grid size, metres) } */
const CAM_H = { robot: 0.205, walk: 1.3, ride: 1.45, drive: 1.16 };

// the files of a place are fetched once: a long route rebuilds its window from them as the robot drives on
const FILES = new Map();
const once = (url, get) => FILES.get(url) || FILES.set(url, get(url).catch(e => { FILES.delete(url); throw e; })).get(url);

export async function loadWorld(place, ground, onStep = () => {}) {
  const id = place.id;
  onStep('Loading the path of the recording');
  // a long route has a denser point file for its stretch (tools/make_sim_points.py: splat centres + measured points)
  const pf = place.pointFile || 'points';
  let [traj, meta] = await Promise.all([once(asset(id, 'traj.json'), mapJSON), once(asset(id, pf + '.json'), mapJSON)]);
  onStep('Loading the measured points');
  const bytes = await once(asset(id, pf + '.bin'), u => mapBytes(u, { keep: true }));
  onStep('Building the floor and the obstacles');

  const up = new THREE.Vector3(...(traj.notes?.gravity?.up_map || traj.up || [0, -1, 0])).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(up, UP);
  const R = new THREE.Matrix4().makeRotationFromQuaternion(q).elements;   // column-major 4x4

  // a long route: keep one stretch of its path (place.stretch metres from place.start_at_m); the grid follows the path.
  // span = where the stretch lies along the whole route (metres); pathS = the route distance of each kept path point
  let span = null, pathS = null;
  if (place.stretch) {
    const P = traj.ours.p, m = P.length, d = new Float64Array(m);
    for (let i = 1; i < m; i++) d[i] = d[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1], P[i][2] - P[i - 1][2]);
    const a = Math.min(place.start_at_m || 0, Math.max(0, d[m - 1] - place.stretch));
    let i0 = 0; while (i0 < m - 1 && d[i0] < a) i0++;
    let i1 = i0; while (i1 < m - 1 && d[i1] < d[i0] + place.stretch) i1++;
    traj = { ...traj, ours: { ...traj.ours, t: traj.ours.t.slice(i0, i1 + 1), p: P.slice(i0, i1 + 1), q: traj.ours.q.slice(i0, i1 + 1) } };
    span = [d[i0], d[i1], d[m - 1]];
    pathS = d.slice(i0, i1 + 1);
  }
  // the path, world frame
  const n = traj.ours.t.length, TX = new Float32Array(n), TY = new Float32Array(n), TZ = new Float32Array(n), TH = new Float32Array(n);
  const v = new THREE.Vector3(), qq = new THREE.Quaternion(), f = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    v.fromArray(traj.ours.p[i]).applyQuaternion(q);
    TX[i] = v.x; TY[i] = v.y; TZ[i] = v.z;
    qq.fromArray(traj.ours.q[i]).normalize();
    f.set(0, 0, 1).applyQuaternion(qq).applyQuaternion(q);              // optical axis (OpenCV +z), world frame
    TH[i] = Math.atan2(-f.x, -f.z);                                        // heading: 0 = looking along -Z
  }
  const isRobot = /^robot_run/.test(id);
  const camH = ground?.places?.[id]?.cam_h || (isRobot ? CAM_H.robot : CAM_H[place.travel] || 1.3);

  // the points, world frame (de-quantised: p = lo + q / 65535 * (hi - lo))
  const N = meta.count, lo = meta.bbox_min, hi = meta.bbox_max, s = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
  const qpos = new Uint16Array(bytes.buffer, bytes.byteOffset, N * 3);
  const PX = new Float32Array(N), PY = new Float32Array(N), PZ = new Float32Array(N);
  for (let i = 0, k = 0; i < N; i++, k += 3) {
    const x = lo[0] + qpos[k] / 65535 * s[0], y = lo[1] + qpos[k + 1] / 65535 * s[1], z = lo[2] + qpos[k + 2] / 65535 * s[2];
    PX[i] = R[0] * x + R[4] * y + R[8] * z;
    PY[i] = R[1] * x + R[5] * y + R[9] * z;
    PZ[i] = R[2] * x + R[6] * y + R[10] * z;
  }

  // the grid: around the path (the part of the place the recording saw well), cell 5 cm indoors, coarser outdoors
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < n; i++) { x0 = Math.min(x0, TX[i]); x1 = Math.max(x1, TX[i]); z0 = Math.min(z0, TZ[i]); z1 = Math.max(z1, TZ[i]); }
  const margin = isRobot ? 4 : 9;
  x0 -= margin; x1 += margin; z0 -= margin; z1 += margin;
  let cell = isRobot ? 0.05 : 0.08;
  while (((x1 - x0) / cell) * ((z1 - z0) / cell) > 900000) cell *= 1.25;
  const NX = Math.ceil((x1 - x0) / cell) + 1, NZ = Math.ceil((z1 - z0) / cell) + 1, NC = NX * NZ;
  const ci = (x, z) => {
    const ix = Math.round((x - x0) / cell), iz = Math.round((z - z0) / cell);
    return ix < 0 || iz < 0 || ix >= NX || iz >= NZ ? -1 : iz * NX + ix;
  };

  // 1. a first floor guess: the camera's height below the path, spread to every cell from the nearest path cell (BFS)
  const guess = new Float32Array(NC).fill(NaN), seen = new Uint8Array(NC), queue = new Int32Array(NC);
  let qh = 0, qt = 0;
  const pathCell = new Uint8Array(NC);
  for (let i = 0; i < n; i++) {
    const c = ci(TX[i], TZ[i]);
    if (c < 0) continue;
    const g = TY[i] - camH;
    if (!seen[c]) { seen[c] = 1; guess[c] = g; queue[qt++] = c; pathCell[c] = 1; } else guess[c] = 0.5 * (guess[c] + g);
  }
  while (qh < qt) {
    const c = queue[qh++], ix = c % NX, iz = (c / NX) | 0;
    if (ix > 0 && !seen[c - 1]) { seen[c - 1] = 1; guess[c - 1] = guess[c]; queue[qt++] = c - 1; }
    if (ix < NX - 1 && !seen[c + 1]) { seen[c + 1] = 1; guess[c + 1] = guess[c]; queue[qt++] = c + 1; }
    if (iz > 0 && !seen[c - NX]) { seen[c - NX] = 1; guess[c - NX] = guess[c]; queue[qt++] = c - NX; }
    if (iz < NZ - 1 && !seen[c + NX]) { seen[c + NX] = 1; guess[c + NX] = guess[c]; queue[qt++] = c + NX; }
  }

  // 2. the floor itself: the mean height of the points near the guess, then again in a narrow band around that mean
  const sum = new Float32Array(NC), cnt = new Uint16Array(NC);
  for (let i = 0; i < N; i++) {
    const c = ci(PX[i], PZ[i]);
    if (c < 0) continue;
    const h = PY[i] - guess[c];
    if (h > -0.35 && h < 0.12) { sum[c] += PY[i]; if (cnt[c] < 65535) cnt[c]++; }
  }
  const m1 = new Float32Array(NC);
  for (let c = 0; c < NC; c++) m1[c] = cnt[c] ? sum[c] / cnt[c] : guess[c];
  sum.fill(0); cnt.fill(0);
  for (let i = 0; i < N; i++) {
    const c = ci(PX[i], PZ[i]);
    if (c < 0) continue;
    const h = PY[i] - m1[c];
    if (h > -0.06 && h < 0.05) { sum[c] += PY[i]; if (cnt[c] < 65535) cnt[c]++; }
  }
  const floorCnt = cnt.slice();
  const raw = new Float32Array(NC);
  for (let c = 0; c < NC; c++) raw[c] = cnt[c] >= 2 ? sum[c] / cnt[c] : NaN;
  // a ride's road is thinly sampled: a cell with fewer than 2 points takes the mean of its 30 cm neighbourhood (2 points
  // or more). Else a dip (a drain, a lower road edge) has no floor of its own and takes the higher road's floor.
  if (place.travel === 'ride') {
    const k = Math.max(1, Math.round(0.15 / cell));
    for (let iz = 0; iz < NZ; iz++) for (let ix = 0; ix < NX; ix++) {
      const c = iz * NX + ix;
      if (cnt[c] >= 2) continue;
      let a = 0, w = 0;
      for (let dz = -k; dz <= k; dz++) for (let dx = -k; dx <= k; dx++) {
        const jx = ix + dx, jz = iz + dz;
        if (jx < 0 || jz < 0 || jx >= NX || jz >= NZ) continue;
        const e = jz * NX + jx; a += sum[e]; w += cnt[e];
      }
      if (w >= 2) { raw[c] = a / w; floorCnt[c] = Math.max(floorCnt[c], 1); }   // weight 1 in the smoothing below
    }
  }
  // smooth the measured floor (stereo depth is a few cm noisy): mean of the measured cells within 2 cells.
  // Every floor mean here leaves out the cells more than STEP above or below the cell itself: a real step (a kerb,
  // a terrace edge, or the map's drift in height where a walk comes back to its start) stays a step, not a slope.
  //  A hand-held camera 1.4 m up sees the floor +-10 cm, so a walk map keeps only steps over 30 cm.
  const STEP = isRobot ? 0.15 : 0.3;
  const floor = new Float32Array(NC);
  for (let iz = 0; iz < NZ; iz++) for (let ix = 0; ix < NX; ix++) {
    let a = 0, w = 0;
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
      const jx = ix + dx, jz = iz + dz;
      if (jx < 0 || jz < 0 || jx >= NX || jz >= NZ) continue;
      const r = raw[jz * NX + jx], r0 = raw[iz * NX + ix];
      if (r === r && !(Math.abs(r - r0) > STEP)) { const k = floorCnt[jz * NX + jx]; a += r * k; w += k; }
    }
    const c = iz * NX + ix;
    floor[c] = w ? a / w : NaN;
  }
  // cells the floor was not measured in take the nearest measured floor (BFS), else the path guess
  {
    seen.fill(0); qh = qt = 0;
    for (let c = 0; c < NC; c++) if (floor[c] === floor[c]) { seen[c] = 1; queue[qt++] = c; }
    if (!qt) for (let c = 0; c < NC; c++) floor[c] = guess[c];
    while (qh < qt) {
      const c = queue[qh++], ix = c % NX, iz = (c / NX) | 0;
      const nb = [ix > 0 ? c - 1 : -1, ix < NX - 1 ? c + 1 : -1, iz > 0 ? c - NX : -1, iz < NZ - 1 ? c + NX : -1];
      for (const d of nb) if (d >= 0 && !seen[d]) { seen[d] = 1; floor[d] = floor[c]; queue[qt++] = d; }
    }
  }
  // the copy above leaves seams (steps of 1-3 cm) where two filled regions meet; real floors have none.
  // Smooth the filled cells only, three box means of 0.45 m, measured cells kept as they are.
  {
    const meas = new Uint8Array(NC);
    for (let c = 0; c < NC; c++) meas[c] = floorCnt[c] >= 2 ? 1 : 0;
    const k = Math.max(2, Math.round(0.225 / cell));
    const k2 = Math.max(1, Math.round(0.15 / cell)), tmp = new Float32Array(NC);
    // passes 0-2: the filled cells only; then every cell, a 0.3 m mean, at least twice (stereo depth makes 1-3 cm
    // steps between neighbouring measured cells too; a real floor has none, and LOW 0 tips on a 2 cm ledge). A noisy
    // map (a hand-held camera 1.4 m up) gets more passes, until 95 % of the slopes between cells are under 4 degrees.
    const roughness = () => {
      const d = [];
      for (let iz = 0; iz < NZ - 1; iz += 2) for (let ix = 0; ix < NX - 1; ix += 2) {
        const c = iz * NX + ix; if (!meas[c]) continue;
        if (meas[c + 1]) d.push(Math.abs(floor[c + 1] - floor[c]));
        if (meas[c + NX]) d.push(Math.abs(floor[c + NX] - floor[c]));
      }
      if (d.length < 50) return 0;
      d.sort((a, b) => a - b); return d[Math.floor(d.length * 0.95)];
    };
    const flat = Math.tan(4 * Math.PI / 180) * cell, tmp2 = new Float32Array(NC);
    // one mean along x then along z (2k+1 cells each), the cells past STEP left out
    const line = (src, dst, kk, stride, len, count, keep) => {
      for (let a = 0; a < count; a++) {
        const base = stride === 1 ? a * NX : a;
        for (let i = 0; i < len; i++) {
          const c = base + i * stride, v = src[c];
          if (keep && keep[c]) { dst[c] = v; continue; }
          let s = 0, w = 0;
          for (let j = Math.max(0, i - kk), e = Math.min(len - 1, i + kk); j <= e; j++) { const u = src[base + j * stride]; if (Math.abs(u - v) <= STEP) { s += u; w++; } }
          dst[c] = w ? s / w : v;
        }
      }
    };
    // lone blobs first: a cell with fewer than 7 of the 24 cells around it (5 x 5) within STEP of it is a stray depth
    // blob of up to 2 x 2 cells, not a step (a cell on a real step has its own side's 9 or more), so it takes the
    // median of the 24
    const despike = () => {
      const nb = new Float32Array(24);
      tmp.set(floor);
      for (let iz = 2; iz < NZ - 2; iz++) for (let ix = 2; ix < NX - 2; ix++) {
        const c = iz * NX + ix, v = floor[c]; let k = 0, near = 0;
        for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
          if (!dx && !dz) continue;
          const u = floor[c + dz * NX + dx]; nb[k++] = u; if (Math.abs(u - v) <= STEP) near++;
        }
        if (near < 7) { nb.sort(); tmp[c] = 0.5 * (nb[11] + nb[12]); }
      }
      floor.set(tmp);
    };
    despike(); despike();
    for (let pass = 0; pass < 24; pass++) {
      if (pass >= 5 && roughness() <= flat) break;
      const kk = pass < 3 ? k : k2, keep = pass < 3 ? meas : null;
      line(floor, tmp2, kk, 1, NX, NZ, keep);
      line(tmp2, tmp, kk, NX, NZ, NX, keep);
      floor.set(tmp);
    }
    // an indoor walk map also has long waves (+-7 cm over a metre: the depth error of a camera 1.4 m up grows with
    // range), which lean a level floor 5-10 degrees under a 24 cm robot. Four wider means (0.8 m) take them out.
    // Outdoors the ground itself rolls, and these means would turn its mounds into low obstacles, so not there.
    if (!isRobot && place.levelFloor) {
      const kl = Math.max(2, Math.round(0.4 / cell));
      for (let pass = 0; pass < 4; pass++) { line(floor, tmp2, kl, 1, NX, NZ, null); line(tmp2, tmp, kl, NX, NZ, NX, null); floor.set(tmp); }
    }
    despike();
  }

  // 2b. LOW 0's own recordings: its camera rode 20.5 cm above the floor all the way, so the path itself says where
  //     the floor is. The measured floor is off by a few cm (stereo noise, low clutter in the band, the map's slow
  //     drift in height); measure that error on the path, spread it to the whole grid and take it out.
  if (isRobot) {
    const hRef = camH, slack = 0;
    const corr = new Float32Array(NC), ccnt = new Uint16Array(NC), kk = Math.max(1, Math.round(0.15 / cell));
    for (let i = 0; i < n; i++) {
      const c0 = ci(TX[i], TZ[i]); if (c0 < 0) continue;
      const ix0 = c0 % NX, iz0 = (c0 / NX) | 0, want = TY[i] - hRef;
      for (let dz = -kk; dz <= kk; dz++) for (let dx = -kk; dx <= kk; dx++) {
        const ix = ix0 + dx, iz = iz0 + dz; if (ix < 0 || iz < 0 || ix >= NX || iz >= NZ || dx * dx + dz * dz > kk * kk) continue;
        const c = iz * NX + ix, r = want - floor[c];
        corr[c] += Math.sign(r) * Math.max(0, Math.abs(r) - slack); if (ccnt[c] < 65535) ccnt[c]++;
      }
    }
    seen.fill(0); qh = qt = 0;
    for (let c = 0; c < NC; c++) if (ccnt[c]) { corr[c] /= ccnt[c]; seen[c] = 1; queue[qt++] = c; }
    while (qh < qt) {
      const c = queue[qh++], ix = c % NX, iz = (c / NX) | 0;
      for (const d of [ix > 0 ? c - 1 : -1, ix < NX - 1 ? c + 1 : -1, iz > 0 ? c - NX : -1, iz < NZ - 1 ? c + NX : -1])
        if (d >= 0 && !seen[d]) { seen[d] = 1; corr[d] = corr[c]; queue[qt++] = d; }
    }
    // smooth the correction (0.8 m box, twice), path cells included: the floor bends gently, never in steps
    const k3 = Math.max(2, Math.round(0.4 / cell)), I = new Float64Array((NX + 1) * (NZ + 1)), tmp = new Float32Array(NC);
    for (let pass = 0; pass < 2; pass++) {
      for (let iz = 0; iz < NZ; iz++) { let row = 0;
        for (let ix = 0; ix < NX; ix++) { row += corr[iz * NX + ix]; I[(iz + 1) * (NX + 1) + ix + 1] = I[iz * (NX + 1) + ix + 1] + row; } }
      for (let iz = 0; iz < NZ; iz++) for (let ix = 0; ix < NX; ix++) {
        const ax = Math.max(0, ix - k3), bx = Math.min(NX, ix + k3 + 1), az = Math.max(0, iz - k3), bz = Math.min(NZ, iz + k3 + 1);
        tmp[iz * NX + ix] = (I[bz * (NX + 1) + bx] - I[az * (NX + 1) + bx] - I[bz * (NX + 1) + ax] + I[az * (NX + 1) + ax]) / ((bx - ax) * (bz - az));
      }
      corr.set(tmp);
    }
    for (let c = 0; c < NC; c++) floor[c] += corr[c];
  }

  // 3. obstacles: points from 3.5 cm to 45 cm above the floor. A cell counts when it holds enough of them: the bar
  //    follows the point density (a tenth of a typical floor cell), so stray depth points do not make walls.
  //    Each cell also keeps its points in 5 cm layers, for its underside: a chair seat or a shelf 30 cm up is not a
  //    block down to the floor, and LOW 0 (39 cm) drives under anything higher than 40 cm.
  //    Depth noise scatters floor points above AND below the floor alike; a real object only rises above it. So each
  //    layer counts its points above the floor less the points as far below it (a hand-held camera 1.4 m up sees
  //    the floor ±10 cm; LOW 0's camera, 20 cm up, sees it within a few cm).
  const NB = Math.ceil(BAND_TOP / 0.05), otop = new Float32Array(NC), layer = new Uint16Array(NC * NB), below = new Uint16Array(NC * NB);
  for (let i = 0; i < N; i++) {
    const c = ci(PX[i], PZ[i]);
    if (c < 0) continue;
    const h = PY[i] - floor[c];
    if (h > BAND_LOW && h < BAND_TOP) {
      if (h > otop[c]) otop[c] = h;
      const b = c * NB + Math.min(NB - 1, (h / 0.05) | 0); if (layer[b] < 65535) layer[b]++;
    } else if (h < -BAND_LOW && h > -BAND_TOP) {
      const b = c * NB + Math.min(NB - 1, (-h / 0.05) | 0); if (below[b] < 65535) below[b]++;
    }
  }
  const ocnt = new Uint16Array(NC);
  for (let c = 0; c < NC; c++) {
    let t = 0, hiL = -1;
    for (let b = 0; b < NB; b++) { const e = Math.max(0, layer[c * NB + b] - below[c * NB + b]); layer[c * NB + b] = e; t += e; if (e > 0) hiL = b; }
    ocnt[c] = Math.min(65535, t);
    if (hiL >= 0) otop[c] = Math.min(otop[c], (hiL + 1) * 0.05);    // the top: the highest layer that is more than noise
  }
  const fc = []; for (let c = 0; c < NC; c++) if (floorCnt[c] >= 2) fc.push(floorCnt[c]);
  fc.sort((a, b) => a - b);
  const typical = fc.length ? fc[fc.length >> 1] : 20;
  const thr = Math.max(3, Math.round(0.12 * typical));
  const occ0 = new Uint8Array(NC), bot = new Float32Array(NC), lthr = Math.max(2, Math.round(thr / 4));
  for (let c = 0; c < NC; c++) {
    occ0[c] = ocnt[c] >= thr ? 1 : 0;
    if (!occ0[c]) continue;
    let b = 0; while (b < NB && layer[c * NB + b] < lthr) b++;
    bot[c] = b * 0.05;                                   // 0 = from the floor up
    if (bot[c] >= ROBOT_CLEAR) occ0[c] = 0;              // high enough to drive under
  }
  // where LOW 0 really drove, its whole outline (the laptop, 0.36 m wide, from 0.135 m ahead of its centre to 0.20 m
  // behind; the centre is 9 cm behind the camera) took the space: nothing stood there that it would have hit.
  // (Low things tucked under the laptop's sides are cleared with it: the map's depth noise is larger than they are.)
  const body = new Uint8Array(NC);
  if (isRobot) {
    const step = cell * 0.5;
    for (let i = 0; i < n; i++) {
      const h = TH[i], fx = -Math.sin(h), fz = -Math.cos(h), rx = Math.cos(h), rz = -Math.sin(h);
      const cx = TX[i] - fx * 0.09, cz = TZ[i] - fz * 0.09;
      for (let a = -0.135; a <= 0.20 + 1e-6; a += step) for (let l = -0.18; l <= 0.18 + 1e-6; l += step) {
        const c = ci(cx - fx * a + rx * l, cz - fz * a + rz * l);      // a: metres behind the centre, l: to the right
        if (c >= 0) body[c] = 1;
      }
    }
    for (let c = 0; c < NC; c++) if (body[c]) occ0[c] = 0;
  } else if (place.travel === 'walk' || place.travel === 'ride') {
    // a walk: the person carrying the camera walked here, so a strip about half a metre wide (their body, from
    // 0.5 m behind the camera to 0.1 m ahead of it) was clear floor.
    // a ride: the two-wheeler and its rider took a strip about 0.7 m wide, from 0.9 m ahead of the camera (the front
    // wheel) to 0.6 m behind it (the back wheel)
    const step = cell * 0.5, ride = place.travel === 'ride';
    const a0 = ride ? -0.9 : -0.1, a1 = ride ? 0.6 : 0.5, hw = ride ? 0.35 : 0.25;
    for (let i = 0; i < n; i++) {
      const h = TH[i], fx = -Math.sin(h), fz = -Math.cos(h), rx = Math.cos(h), rz = -Math.sin(h);
      for (let a = a0; a <= a1 + 1e-6; a += step) for (let l = -hw; l <= hw + 1e-6; l += step) {
        const c = ci(TX[i] - fx * a + rx * l, TZ[i] - fz * a + rz * l);
        if (c >= 0) body[c] = 1;
      }
    }
    for (let c = 0; c < NC; c++) if (body[c]) occ0[c] = 0;
  }
  // remove lone cells (a speck of noise has no occupied neighbour), never the robot's own path
  const top = new Float32Array(NC);
  for (let iz = 0; iz < NZ; iz++) for (let ix = 0; ix < NX; ix++) {
    const c = iz * NX + ix;
    if (!occ0[c] || pathCell[c]) continue;
    let nb = 0;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue;
      const jx = ix + dx, jz = iz + dz;
      if (jx >= 0 && jz >= 0 && jx < NX && jz < NZ && occ0[jz * NX + jx]) nb++;
    }
    if (nb >= 1) top[c] = otop[c] < 0.06 ? otop[c] : Math.max(0.05, otop[c]);
    // low things (under 6 cm) count only where the points are dense: a few cm of depth noise is not a threshold
    if (top[c] > 0 && otop[c] < 0.06 && ocnt[c] < 3 * thr) top[c] = 0;
  }
  // an underside under 10 cm is the depth band's own edge (it starts at 3.5 cm), not a gap: such a thing stands on
  // the floor. A slab left floating 5 cm up would trap the robot's body, and nothing in the sim fits under it.
  for (let c = 0; c < NC; c++) if (!top[c] || bot[c] < 0.10) bot[c] = 0;

  // 4. what the recording saw, and the edge of the place: cells more than 0.5 m from anything seen become a fence
  const known = new Uint8Array(NC);
  for (let c = 0; c < NC; c++) known[c] = floorCnt[c] >= 2 || top[c] > 0 || pathCell[c] || body[c] ? 1 : 0;
  // a ride's road is thinly sampled (under one point per 10 cm cell): there a cell is known when its 30 cm
  // neighbourhood holds 2 floor points. Else the edge fence closes in on the road wherever the sampling is thin.
  if (place.travel === 'ride') {
    const k = Math.max(1, Math.round(0.15 / cell)), I = new Uint32Array((NX + 1) * (NZ + 1));
    for (let iz = 0; iz < NZ; iz++) for (let ix = 0; ix < NX; ix++)
      I[(iz + 1) * (NX + 1) + ix + 1] = floorCnt[iz * NX + ix] + I[iz * (NX + 1) + ix + 1] + I[(iz + 1) * (NX + 1) + ix] - I[iz * (NX + 1) + ix];
    for (let iz = 0; iz < NZ; iz++) for (let ix = 0; ix < NX; ix++) {
      const a0 = Math.max(0, ix - k), a1 = Math.min(NX, ix + k + 1), b0 = Math.max(0, iz - k), b1 = Math.min(NZ, iz + k + 1);
      if (I[b1 * (NX + 1) + a1] - I[b0 * (NX + 1) + a1] - I[b1 * (NX + 1) + a0] + I[b0 * (NX + 1) + a0] >= 2) known[iz * NX + ix] = 1;
    }
  }
  const dist = new Uint16Array(NC).fill(65535);
  qh = qt = 0;
  for (let c = 0; c < NC; c++) if (known[c]) { dist[c] = 0; queue[qt++] = c; }
  while (qh < qt) {
    const c = queue[qh++], ix = c % NX, iz = (c / NX) | 0, d = dist[c] + 1;
    const nb = [ix > 0 ? c - 1 : -1, ix < NX - 1 ? c + 1 : -1, iz > 0 ? c - NX : -1, iz < NZ - 1 ? c + NX : -1];
    for (const e of nb) if (e >= 0 && dist[e] > d) { dist[e] = d; queue[qt++] = e; }
  }
  // the edge: more than 0.5 m from what the recording saw. The planner keeps off it (far). The physical fence (wall)
  // stands there too, except on a ride: there it stands 1.5 m out, so a thin tongue of unseen ground between two
  // seen parts of a road does not become a 60 cm wall that traps the robot (the street, 2026-12-06)
  const edgeCells = Math.ceil(0.5 / cell), wallCells = Math.ceil((place.travel === 'ride' ? 1.5 : 0.5) / cell);
  const wall = new Uint8Array(NC), far = new Uint8Array(NC);
  for (let iz = 0; iz < NZ; iz++) for (let ix = 0; ix < NX; ix++) {
    const c = iz * NX + ix, rim = ix === 0 || iz === 0 || ix === NX - 1 || iz === NZ - 1;
    if (dist[c] > edgeCells || rim) far[c] = 1;
    if (dist[c] > wallCells || rim) wall[c] = 1;
  }

  // 5. drops: a floor step between two cells of at least 5 cm (12 cm on a walk map), or steeper than 20 degrees
  //    where the cells are so large that 20 degrees is more. Gentler slopes are not marked. LOW 0 tips at 16-19
  //    degrees and on a 2 cm ledge, so the planner keeps it away from both sides of a drop; the physics keeps the
  //    step as it is, so a robot driven over it by hand falls.
  // a robot map's floor is sharp: a ledge of 3 cm (0.7 x the 4.25 cm wheel radius) already stops LOW 0 or tips it
  const drop = new Uint8Array(NC), dropH = Math.max(isRobot ? 0.03 : 0.12, Math.tan(20 * Math.PI / 180) * cell);
  for (let iz = 0; iz < NZ; iz++) for (let ix = 0; ix < NX; ix++) {
    const c = iz * NX + ix;
    if (ix < NX - 1 && Math.abs(floor[c + 1] - floor[c]) > dropH) drop[c] = drop[c + 1] = 1;
    if (iz < NZ - 1 && Math.abs(floor[c + NX] - floor[c]) > dropH) drop[c] = drop[c + NX] = 1;
  }
  // steep floor: steeper than 16 degrees over 30 cm. LOW 0 is tall (39 cm) on a short wheelbase (8.7 cm); on such a
  // slope a stop or a turn tips it (the building-site tests tipped it near 18-20 degrees). The planner keeps off it.
  let steepN = 0;
  { const k = Math.max(1, Math.round(0.15 / cell)), g2 = Math.tan(16 * Math.PI / 180) ** 2, d2 = (2 * k * cell) ** 2;
    for (let iz = k; iz < NZ - k; iz++) for (let ix = k; ix < NX - k; ix++) {
      const c = iz * NX + ix;
      if (drop[c] || wall[c] || top[c] > 0) continue;
      const gx = floor[c + k] - floor[c - k], gz = floor[c + k * NX] - floor[c - k * NX];
      if ((gx * gx + gz * gz) / d2 > g2) { drop[c] = 2; steepN++; }
    } }

  return {
    id, place, q, up, camH, isRobot, cell, NX, NZ, x0, z0, floor, top, bot, known, wall, far, drop, steepN, thr, typical,
    path: { n, X: TX, Y: TY, Z: TZ, H: TH, t: traj.ours.t, S: pathS },
    span,
    // the planner's extra cost per metre of unseen floor: a road ride keeps to the road it saw (its unseen pockets
    // lie beside fenced dips and kerbs)
    unknownCost: place.travel === 'ride' ? 3 : 0.6,
    points: { N, X: PX, Y: PY, Z: PZ },
    ci,
    /** cell index of a world point, or -1 */
    cellAt: ci,
    floorAt(x, z) { const c = ci(x, z); return c < 0 ? floor[0] : floor[c]; },
    /** the height of the world's surface at (x, z): floor + obstacle (the edge fence counts as 0.6 m) */
    surfaceAt(x, z) { const c = ci(x, z); if (c < 0) return floor[0] + 0.6; return floor[c] + (wall[c] ? 0.6 : top[c]); },
  };
}
