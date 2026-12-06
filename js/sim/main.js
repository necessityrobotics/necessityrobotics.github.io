// LOW 0 simulator: the page. The test robot drives in a real recorded 3-D place, with rigid-body physics.
// Files: world.js (the place as a floor + obstacles), physics.js (Rapier world, the robot, objects),
// brain.js (simulated depth camera, planner, driving program), this file (drawing, views, tools, the mission).
import * as THREE from 'three';
import { Stage } from '../viewer/scene.js';
import { SplatLayer } from '../viewer/layers.js';
import { asset } from '../config.js';
import { getJSON } from '../v4/common.js';
import { loadWorld } from './world.js';
import { Physics, R, PARTS, SPEC, CAMERA_LOCAL, ROBOT_HALF_W } from './physics.js';
import { DepthCamera, Planner, Driver, MotorMix, CLS } from './brain.js';
import { buildLow0, setPropEnv, cardboardBox, woodCrate, football, trafficCone, walker, rbox } from './look.js';

const $ = s => document.querySelector(s);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const DEG = Math.PI / 180;
const H = 1 / 240;                                     // physics step, seconds
// the home (robot run 8) is left out: its map is too rough for the robot to drive in
const PLACES = ['robot_run2', 'robot_run5', 'robot_run4', 'oak_164105', 'oak_161834', 'oak_164424', 'oak_164002', 'oak_161206', 'oak_143315'];
const SHORT = { robot_run2: 'Office · robot run 2', robot_run5: 'Office · robot run 5', robot_run4: 'Office · robot run 4',
  oak_161834: 'Street · a ride', oak_164424: 'Lane under trees · a ride', oak_164002: 'Long straight road · a ride',
  oak_164105: 'Office · a walk', oak_161206: 'Park path · a walk', oak_143315: 'Building site · a walk' };
const FLOOR = { robot_run2: 0.9, robot_run4: 0.9, robot_run5: 0.9, oak_164105: 0.9, oak_161834: 0.8, oak_164424: 0.8, oak_164002: 0.8, oak_161206: 0.7, oak_143315: 0.7 };
// long routes: the sim uses one stretch of the path (metres), from where the website's view starts; a whole
// kilometre would make the grid too coarse for a 24 cm robot
const STRETCH = { oak_161834: 120, oak_164424: 120, oak_164002: 120 };
// walks indoors: the floor is level, so its long waves are depth error and the floor model takes them out
const LEVEL_FLOOR = new Set(['oak_164105']);
const TOUCH = matchMedia('(hover: none), (pointer: coarse)').matches;
const qs = new URLSearchParams(location.search);
// test runs yield through a message port: a hidden page slows setTimeout to once a second or less, a port is not slowed
const yieldPort = new MessageChannel();
const yieldNow = () => new Promise(r => { yieldPort.port1.onmessage = () => r(); yieldPort.port2.postMessage(0); });

const S = {                                            // everything the page knows
  stats: { dist: 0, falls: 0, maxTilt: 0, fellThrough: 0, lp: null },
  t: 0, acc: 0, timeScale: 1, paused: false, view: 'tpp', tool: 'look',
  cable: true, cmdMsg: { cmd: { v: 0, w: 0 }, t: 0 }, target: [0, 0], ramp: 2.5, nextCtl: 0,
  bumps: 0, lastBump: -9, fallen: false, tipT: 0, keys: new Set(), grab: null, personA: null, wallA: null,
  mission: null, best: {}, sensing: true, obstMap: false,
};
let stage, world, phys, cam, planner, driver, mix, robotVis, place;

// ------------------------------------------------------------------ boot
boot().catch(e => { console.error(e); fail(e.message || String(e)); });

async function boot() {
  const [places, ground] = await Promise.all([getJSON('data/places.json'), getJSON('js/place/ground.json').catch(() => ({}))]);
  const byId = Object.fromEntries(places.places.map(p => [p.id, p]));
  const id = PLACES.includes(qs.get('map')) ? qs.get('map') : PLACES[0];
  place = byId[id] || { id, name: id, travel: 'drive' };
  fillPlaces(byId, id);
  $('#sm-name').textContent = place.name;
  try { S.best = JSON.parse(localStorage.getItem('low0sim-best') || '{}'); } catch (e) { S.best = {}; }

  step('Starting the physics engine');
  const rapierReady = R.init();
  const canvas = $('#sm-canvas');
  stage = new Stage(canvas, { clear: 0x0b0a09, maxDpr: 1.5, maxPixels: 3.2e6, antialias: !TOUCH });
  if (!stage.spark) throw new Error('This browser cannot draw the 3-D place (no WebGL2).');
  stage.camera.near = 0.02; stage.camera.far = 400;
  const fit = () => { const w = innerWidth, h = innerHeight; stage.resize(w, h); stage.camera.aspect = w / h; setFov(); };
  addEventListener('resize', fit); fit();

  // a long road: the whole route. The grid is a window of STRETCH metres of the route; it slides on with the robot
  // (slideCheck). ?full=0 keeps the robot on one stretch (the points of that stretch only; tests).
  const full = qs.get('full') !== '0' && !!STRETCH[place.id];
  const pointFile = full ? 'sim_points_full' : STRETCH[place.id] ? 'sim_points' : 'points';
  S.ground = ground;
  const at = full && qs.has('at') ? +qs.get('at') : place.start_at_m;   // ?at=<metres>: where on the route to start (tests)
  world = await loadWorld({ ...place, start_at_m: at, levelFloor: LEVEL_FLOOR.has(place.id), stretch: STRETCH[place.id], pointFile, slide: full }, ground, step);
  stage.world.quaternion.copy(world.q); stage.world.updateMatrixWorld(true);
  await rapierReady;
  phys = new Physics(world);
  phys.rw.step();                                         // the scene queries (rays) need one step first
  const st = phys.selfTest();
  if (!st.tested || st.ok / st.tested < 0.9) console.warn('[sim] height field check', st);
  window.__sim = { S, get world() { return world; }, get phys() { return phys; }, get driver() { return driver; }, get cam() { return cam; }, get planner() { return planner; }, selfTest: st, boxes: phys.nBoxes,
    /** tests: run the simulation `sec` simulated seconds as fast as the CPU allows (no drawing) */
    async run(sec) { const end = S.t + sec, t0 = performance.now(); while (S.t < end) { for (let i = 0; i < 240 && S.t < end; i++) simStep(); await yieldNow(); } return +((performance.now() - t0) / 1000).toFixed(1); },
    standUp() { const me = robotState(); spawnAtStart([me.x, me.z, me.h]); },
    setMode, startMission, addObject, addWall, addPerson, spawnAtStart, robotState, onClickAt: null,
    stats: () => ({ ...S.stats, lp: undefined, bumps: S.bumps, stuck: driver.stuckN || 0, t: +S.t.toFixed(1), mission: S.mission && (S.mission.total - S.mission.left.length) }) };

  cam = new DepthCamera(phys, world);
  planner = new Planner(world);
  driver = new Driver(world, planner);
  driver.onReach = () => missionReach();
  driver.onGiveUp = reason => missionSkip(reason);
  driver.onFlags = () => drawFlags();
  mix = new MotorMix();
  phys.onBump = onBump;

  buildScene();
  spawnAtStart();
  // the header's height, for the narrow layout (the mission bar sits under it)
  { const top = document.querySelector('.sm-top'); const set = () => document.documentElement.style.setProperty('--top-h', top.offsetHeight + 'px'); set(); new ResizeObserver(set).observe(top); }

  step('Loading the 3-D place');
  const splats = new SplatLayer(stage);
  splats.setOn(true);
  await splats.load('lite', asset(id, 'splats_lite.spz'));
  splats.show('lite', { dur: 0 });
  if (!TOUCH && qs.get('hq') !== '0') splats.load('standard', asset(id, 'splats.spz')).then(() => splats.show('standard', { drop: ['lite'] })).catch(() => {});

  wireUI();
  stage.hooks.add(frame);
  $('#sm-load').hidden = true;
  document.body.dataset.state = 'live';
  setMode('roam');
  stage.invalidate();
}
function step(t) { const el = $('#sm-load-t'); if (el) el.textContent = t + '…'; }
function fail(msg) { $('#sm-load').hidden = false; $('#sm-load-t').textContent = 'The simulator could not start: ' + msg; document.body.dataset.state = 'failed'; }

function fillPlaces(byId, id) {
  const sel = $('#sm-place');
  for (const p of PLACES) {
    if (!byId[p]) continue;
    const o = document.createElement('option');
    o.value = p; o.textContent = SHORT[p] || byId[p].name;
    if (p === id) o.selected = true;
    sel.append(o);
  }
  sel.addEventListener('change', () => { const u = new URL(location.href); u.searchParams.set('map', sel.value); location.href = u.href; });
}

// ------------------------------------------------------------------ scene: lights, the robot, overlays
const mat = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.75, metalness: 0.05, ...o });
function buildScene() {
  const sc = stage.scene;
  sc.add(new THREE.HemisphereLight(0xf4efe6, 0x3a342c, 1.3));
  // the key light casts a soft shadow of the robot (and its wheels) onto the floor; it moves with the robot
  const R0 = stage.renderer; R0.shadowMap.enabled = true; R0.shadowMap.type = THREE.PCFShadowMap;
  const sun = new THREE.DirectionalLight(0xfff4e6, 1.8); sun.castShadow = true; sun.shadow.mapSize.set(512, 512); sun.shadow.radius = 6; sun.shadow.blurSamples = 12;
  Object.assign(sun.shadow.camera, { left: -0.55, right: 0.55, top: 0.55, bottom: -0.55, near: 0.2, far: 5 }); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.003;
  sc.add(sun, sun.target); S.sun = sun;
  S.catcher = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.4), new THREE.ShadowMaterial({ opacity: 0.34, depthWrite: false }));
  S.catcher.receiveShadow = true; S.catcher.renderOrder = 3; sc.add(S.catcher);

  // LOW 0, detailed after the photos of the real robot (look.js), to the sizes of its physics parts
  const look = buildLow0(stage.renderer);
  robotVis = look.group; S.look = look; setPropEnv(look.env);
  sc.add(robotVis);
  robotVis.userData.wheels = look.wheels;
  for (const w of look.wheels) sc.add(w);
  robotVis.userData.shadow = blob(0.42, 0.34);
  // overlays: the planned path, flags, the camera's obstacle points, the stop line, the obstacle map
  S.planLine = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xa7bb98, depthTest: false, transparent: true }));
  S.planLine.renderOrder = 10; sc.add(S.planLine);
  S.flags = new THREE.Group(); sc.add(S.flags);
  S.seen = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ color: 0xd0705a, size: 6, sizeAttenuation: false, depthTest: false, transparent: true }));
  S.seen.renderOrder = 11; sc.add(S.seen);
  const arc = []; for (let a = -36; a <= 36; a += 3) arc.push(new THREE.Vector3());
  S.stopLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(arc), new THREE.LineBasicMaterial({ color: 0xe8e0cf, transparent: true, opacity: 0.8, depthTest: false }));
  S.stopLine.renderOrder = 11; sc.add(S.stopLine);
  const op = [];
  for (let c = 0; c < world.NX * world.NZ; c++) if (world.top[c] > 0 && !world.wall[c]) op.push(world.x0 + (c % world.NX) * world.cell, world.floor[c] + world.top[c], world.z0 + ((c / world.NX) | 0) * world.cell);
  S.obst = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(op, 3)),
    new THREE.PointsMaterial({ color: 0xb9a6dc, size: 3, sizeAttenuation: false, transparent: true, opacity: 0.85 }));
  S.obst.visible = false; sc.add(S.obst);
  S.preview = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: 0xe8e0cf, depthTest: false }));
  S.preview.visible = false; sc.add(S.preview);
  S.markers = new THREE.Group(); sc.add(S.markers);
}
function blob(w, d) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  gr.addColorStop(0, 'rgba(0,0,0,0.55)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.renderOrder = 2; stage.scene.add(m);
  return m;
}

function spawnAtStart(at) {
  S.cmdSm = { v: 0, w: 0 };
  const P = world.path;
  let x, z, h;
  if (at) {
    [x, z, h] = at;
    // stand it up clear of the map's obstacles: the nearest spot within 1.5 m with 0.3 m of room
    const D = planner._field([...phys.objects], 1e9, null), c0 = world.cellAt(x, z);
    if (c0 < 0 || D[c0] < 0.3) {
      const k = Math.ceil(1.5 / world.cell); let bd = Infinity;
      for (let dz = -k; dz <= k; dz++) for (let dx = -k; dx <= k; dx++) {
        const px = x + dx * world.cell, pz = z + dz * world.cell, c = world.cellAt(px, pz), d2 = dx * dx + dz * dz;
        if (c >= 0 && D[c] >= 0.3 && d2 < bd && d2 <= k * k) { bd = d2; at = [px, pz]; }
      }
      if (bd < Infinity) [x, z] = at;
    }
  } else {
    // the recording's first position with room around it (0.45 m) and free floor 0.6 m ahead, where the floor is
    // where the camera's height says (within 20 cm of its usual height): a map that drifts in height can lay the end
    // of a walk over its start, and then the floor under the start belongs to the end
    const D = planner._field([], 1e9, null), hs = [];
    for (let i = 0; i < P.n; i += 3) { const c = world.cellAt(P.X[i], P.Z[i]); if (c >= 0) hs.push(P.Y[i] - world.floor[c]); }
    hs.sort((a, b) => a - b);
    const hMed = hs[hs.length >> 1] ?? 0;
    let best = -1, bestD = -1;
    for (let i = 0; i < P.n; i += 3) {
      const c = world.cellAt(P.X[i], P.Z[i]);
      if (c < 0 || Math.abs(P.Y[i] - world.floor[c] - hMed) > 0.2) continue;
      const ax = P.X[i] - Math.sin(P.H[i]) * 0.6, az = P.Z[i] - Math.cos(P.H[i]) * 0.6, ca = world.cellAt(ax, az);
      const d = Math.min(D[c], ca >= 0 ? D[ca] + 0.15 : 0);
      if (d >= 0.45) { best = i; break; }
      if (d > bestD) { bestD = d; best = i; }
    }
    best = Math.max(0, best);
    x = P.X[best]; z = P.Z[best]; h = P.H[best];
  }
  phys.spawnRobot(x, z, h);
  phys.setPayload(+($('#sm-payload')?.value || 0));
  S.fallen = false; S.tipT = 0; S.target = [0, 0]; phys.duty = [0, 0];
  S.camYaw = 0; S.camPitch = 0.32; S.camDist = world.isRobot ? 1.1 : 1.6;
  S.top = { az: h, el: 1.0, dist: world.isRobot ? 4 : 9, pan: new THREE.Vector3() };
  S.camInit = false;
}

// ------------------------------------------------------------------ the loop
const _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _f = new THREE.Vector3();
function robotState() {
  const ch = phys.robot.chassis, r = ch.rotation(), p = ch.translation(), lv = ch.linvel(), av = ch.angvel();
  _q.set(r.x, r.y, r.z, r.w);
  const fwd = _f.set(0, 0, -1).applyQuaternion(_q);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(_q);
  const h = Math.atan2(-fwd.x, -fwd.z);
  const fl = Math.hypot(fwd.x, fwd.z) || 1;
  return { x: p.x, y: p.y, z: p.z, h, v: (lv.x * fwd.x + lv.z * fwd.z) / fl, w: av.y, up, q: _q.clone(), pitch: Math.asin(clamp(fwd.y, -1, 1)), speed: Math.hypot(lv.x, lv.z) };
}

function frame(dt) {
  if (!phys?.robot) return true;
  if (!S.paused) {
    S.acc = Math.min(S.acc + dt * S.timeScale * (S.fx ? S.fx.scale : 1), 0.1);
    let n = 0;
    while (S.acc >= H && n++ < 30) { S.acc -= H; simStep(); }
  }
  draw(dt);
  return true;                                           // a simulator runs continuously while open
}

function simStep() {
  S.t += H;
  { const p = phys.robot.chassis.translation(), st = S.stats;
    if (st.lp) { const d = Math.hypot(p.x - st.lp.x, p.z - st.lp.z); if (d < 0.5) st.dist += d; }
    st.lp = { x: p.x, z: p.z };
    const r0 = phys.robot.chassis.rotation(); st.maxTilt = Math.max(st.maxTilt, Math.acos(Math.min(1, 1 - 2 * (r0.x * r0.x + r0.z * r0.z))) / DEG);
    if (p.y < world.floorAt(p.x, p.z) - 0.5) st.fellThrough++; }
  const f = cam.tick(S.t, phys.robot.chassis);
  if (f) { planner.see(f, S.t); S.newFrame = f; }
  // the laptop's program: 20 commands a second, over the cable to the motor board
  if (S.t >= S.nextCtl) {
    S.nextCtl = S.t + 0.05;
    const me = robotState();
    if (driver.mode === 'manual') driver.manual = manualCmd();
    const raw = driver.update(0.05, S.t, cam.last, me, [...phys.objects]);
    // the program changes speed gently (0.8 m/s² and 4 rad/s² at most): LOW 0 is tall and short, a hard start lifts its front
    const sm = S.cmdSm || (S.cmdSm = { v: 0, w: 0 }), lim = driver.mode === 'manual' ? 1.6 : 0.8;
    sm.v += clamp(raw.v - sm.v, -lim * 0.05, lim * 0.05); sm.w += clamp(raw.w - sm.w, -0.2, 0.2);
    const cmd = { v: sm.v, w: sm.w };
    if (S.cable) S.cmdMsg = { cmd, t: S.t };
    // the motor board: duty from the newest command; its watchdog stops the motors 0.5 s after the last command
    S.target = S.t - S.cmdMsg.t > 0.5 ? [0, 0] : mix.duty(S.cmdMsg.cmd, me, 0.05, phys.motor);
    S.watchdog = S.t - S.cmdMsg.t > 0.5;
    if (S.fallen) S.target = [0, 0];                 // this page's program stops the motors once the robot lies over
  }
  // soft start: the duty moves towards the target at a limited rate
  for (let i = 0; i < 2; i++) { const d = S.target[i] - phys.duty[i], m = S.ramp * H; phys.duty[i] += clamp(d, -m, m); }
  if (S.grab) grabForce();
  phys.step();
  if (window.__rec) { const c = phys.robot.chassis, av = c.angvel(), r0 = c.rotation(); const up = 1 - 2 * (r0.x * r0.x + r0.z * r0.z);
    const w = Math.hypot(av.x, av.y, av.z); if (up < 0.95 || w > 4) window.__rec.push([+S.t.toFixed(3), +up.toFixed(3), +w.toFixed(2), driver.state, driver.mode, phys.duty.map(d => +d.toFixed(2)), driver.status.slice(0, 30)]); if (window.__rec.length > 400) window.__rec.shift(); }
  // a fall: the robot's up axis more than 32 degrees from vertical for 1.5 s (it then rests on the laptop's edge or its side)
  const r = phys.robot.chassis.rotation();
  const upY = 1 - 2 * (r.x * r.x + r.z * r.z);
  if (upY < Math.cos(32 * DEG)) { S.tipT += H; if (S.tipT > 1.5 && !S.fallen) { S.fallen = true; S.stats.falls++; missionEvent('fall'); } }
  else { S.tipT = 0; if (S.fallen && upY > 0.95) S.fallen = false; }
  missionCheck();
  slideCheck();
}

// ------------------------------------------------------------------ a long road: the window slides on with the robot
const SLIDE_EDGE = 30;          // metres of route left between the robot and the end of its window
function slideCheck() {
  if (!world.place.slide || !world.span || S.sliding || S.t < (S.slideAt || 0)) return;
  S.slideAt = S.t + 1;
  const p = phys.robot.chassis.translation(), P = world.path;
  let bi = 0, bd = Infinity;
  for (let i = 0; i < P.n; i++) { const d = (P.X[i] - p.x) ** 2 + (P.Z[i] - p.z) ** 2; if (d < bd) { bd = d; bi = i; } }
  const s = P.S[bi], [a, b, len] = world.span, L = world.place.stretch;
  if (!((s - a < SLIDE_EDGE && a > 1) || (b - s < SLIDE_EDGE && b < len - 1))) return;
  const start = Math.max(0, Math.min(len - L, s - L / 2));
  if (Math.abs(start - a) < 5) return;
  S.sliding = true;
  const t0 = performance.now();
  loadWorld({ ...world.place, start_at_m: start }, S.ground)
    .then(nw => { applyWorld(nw); S.slides = (S.slides || 0) + 1; S.slideMs = Math.round(performance.now() - t0); })
    .catch(e => console.warn('[sim] the next part of the route did not load', e))
    .finally(() => { S.sliding = false; });
}
function applyWorld(nw) {
  // the two windows smooth the floor over different neighbours: if the new floor is higher under the robot, lift it
  const rb = phys.robot, p = rb.chassis.translation();
  // under the robot, the new window must not raise a box where the old one had none: a new box inside a wheel or the
  // chassis would throw the robot out in one step
  { const k = Math.ceil(0.3 / nw.cell);
    for (let dz = -k; dz <= k; dz++) for (let dx = -k; dx <= k; dx++) {
      const x = p.x + dx * nw.cell, z = p.z + dz * nw.cell, c = nw.cellAt(x, z), o = world.cellAt(x, z);
      if (c < 0 || nw.top[c] < 0.035) continue;
      // no new box, and no box taller than the old one (cells are resampled: the cell size can change between windows)
      if (!(o >= 0 && world.top[o] >= 0.035)) nw.top[c] = o >= 0 ? Math.min(world.top[o], 0.03) : 0;
      else nw.top[c] = Math.min(nw.top[c], world.top[o]);
    } }
  // the two windows smooth the floor over different neighbours: move the robot with the floor under its wheels, UP or
  // DOWN, by the most it rises under any wheel. A 1-2 cm drop let the wheels spin free in the air; on landing the full
  // motor torque lifted the front (long road, 2026-12-06: a slide at 0.45 m/s flipped the robot backwards)
  const surf = (W, x, z) => { const c = W.cellAt(x, z); return c < 0 ? 0 : W.floor[c] + (W.top[c] < 0.035 ? W.top[c] : 0); };
  let dy = -Infinity;
  for (const b of rb.wheels.map(w => w.body)) { const t = b.translation(); dy = Math.max(dy, surf(nw, t.x, t.z) - surf(world, t.x, t.z)); }
  if (Math.abs(dy) > 0.002) for (const b of [rb.chassis, ...rb.wheels.map(w => w.body)]) { const t = b.translation(); b.setTranslation({ x: t.x, y: t.y + dy + 0.001, z: t.z }, true); }
  // where the robot stands, the floor is known: a new window's grid (shifted cells, other neighbours) must not put
  // the edge fence under it or right beside it
  { const k = Math.ceil(0.6 / nw.cell);
    for (let dz = -k; dz <= k; dz++) for (let dx = -k; dx <= k; dx++) {
      if (dx * dx + dz * dz > k * k) continue;
      const c = nw.cellAt(p.x + dx * nw.cell, p.z + dz * nw.cell);
      if (c >= 0 && (nw.wall[c] || nw.far[c])) { nw.wall[c] = 0; nw.far[c] = 0; nw.known[c] = 1; S.slideFreed = (S.slideFreed || 0) + 1; }
    } }
  (S.slideLog ||= []).push([+S.t.toFixed(0), +p.x.toFixed(1), +p.z.toFixed(1), +dy.toFixed(3)]);
  phys.setWorld(nw);
  world = nw;
  cam.W = nw;
  planner = new Planner(nw);
  driver.W = nw; driver.planner = planner; driver.mapD = null; driver.path = null;
  for (const o of [...phys.objects]) { const q = o.body.translation(); if (nw.cellAt(q.x, q.z) < 0) removeObject(o); }
  const M = S.mission;
  if (M) {
    for (const m of [...M.left]) if (nw.cellAt(m.x, m.z) < 0) { M.left.splice(M.left.indexOf(m), 1); S.markers.remove(m.mesh); M.skipped = (M.skipped || 0) + 1; }
    if (!M.left.length) finishMission(); else if (M.who === 'robot') driver.setGoals([[M.left[0].x, M.left[0].z]]);
  } else if (driver.goals?.length) {
    // flags outside the new window cannot be planned to: drop them (else "No free way to the flag" for ever)
    const keep = driver.goals.filter(g => nw.cellAt(g[0], g[1]) >= 0);
    if (keep.length < driver.goals.length) {
      driver.goals = keep; driver.goalI = 0; driver.path = null;
      if (!keep.length) { driver.gaveUp = true; driver.gaveUpWhy = 'outside'; }
      drawFlags();
    }
  }
  mapBase = null;
  const op = [];
  for (let c = 0; c < nw.NX * nw.NZ; c++) if (nw.top[c] > 0 && !nw.wall[c]) op.push(nw.x0 + (c % nw.NX) * nw.cell, nw.floor[c] + nw.top[c], nw.z0 + ((c / nw.NX) | 0) * nw.cell);
  S.obst.geometry.dispose();
  S.obst.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(op, 3));
}

function manualCmd() {
  const k = S.keys, j = S.joy || { x: 0, y: 0 };
  let v = (k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0) + j.y;
  let w = (k.has('a') || k.has('arrowleft') ? 1 : 0) - (k.has('d') || k.has('arrowright') ? 1 : 0) - j.x;
  v = clamp(v, -1, 1); w = clamp(w, -1, 1);
  const vmax = phys.motor.w0 * SPEC.wheelR.v * 0.95;
  return { v: v * vmax * (S.keys.has('shift') ? 1 : 0.65), w: w * 2.6 };
}

function onBump(force, other) {
  if (S.t - S.lastBump < 0.5) return;
  // a chassis scrape on the floor (under 40 N, robot upright) is not a bump; the log keeps it, so tests can see it
  if (other?.handle === phys.ground.handle && !S.fallen && Math.abs(robotState().pitch) < 20 * DEG && force < 40) {
    const m = robotState(); S.lastBump = S.t; S.scrapes = (S.scrapes || 0) + 1;
    (S.bumpLog ||= []).push([+S.t.toFixed(1), +m.x.toFixed(2), +m.z.toFixed(2), 'scrape', Math.round(force), driver.mode]); if (S.bumpLog.length > 60) S.bumpLog.shift();
    return;
  }
  S.lastBump = S.t; S.bumps++;
  { const m = robotState(); (S.bumpLog ||= []).push([+S.t.toFixed(1), +m.x.toFixed(2), +m.z.toFixed(2), other?.handle === phys.ground.handle ? 'ground' : other?.parent?.()?.handle === phys.obstBody?.handle ? 'map' : other ? 'thing' : '?', Math.round(force), driver.mode]); if (S.bumpLog.length > 60) S.bumpLog.shift(); }
  missionEvent('bump');
  const el = $('#sm-bump'); el.textContent = `Bump · ${force.toFixed(0)} N`; el.classList.remove('on'); void el.offsetWidth; el.classList.add('on');
}

// ------------------------------------------------------------------ drawing
function draw(dt) {
  const rb = phys.robot, me = robotState();
  robotVis.position.set(me.x, me.y, me.z); robotVis.quaternion.copy(me.q);
  rb.wheels.forEach((w, i) => { const p = w.body.translation(), r = w.body.rotation(); const m = robotVis.userData.wheels[i]; m.position.set(p.x, p.y, p.z); m.quaternion.set(r.x, r.y, r.z, r.w); });
  const fy = world.floorAt(me.x, me.z);
  const sh = robotVis.userData.shadow; sh.position.set(me.x, fy + 0.004, me.z); sh.rotation.z = me.h; sh.material.opacity = clamp(1 - (me.y - fy) * 3, 0, 1);
  S.sun.position.set(me.x + 0.9, me.y + 3, me.z + 0.6); S.sun.target.position.set(me.x, me.y, me.z);
  { const e = 0.25, gx = (world.floorAt(me.x + e, me.z) - world.floorAt(me.x - e, me.z)) / (2 * e), gz = (world.floorAt(me.x, me.z + e) - world.floorAt(me.x, me.z - e)) / (2 * e);
    S.catcher.position.set(me.x, fy + 0.003, me.z); S.catcher.quaternion.setFromUnitVectors(_zAxis, _v.set(-gx, 1, -gz).normalize()); }
  tipFx(dt, me);
  for (const o of phys.objects) {
    if (!o.mesh) continue;
    const p = o.body.translation(), r = o.body.rotation();
    o.mesh.position.set(p.x, p.y, p.z); o.mesh.quaternion.set(r.x, r.y, r.z, r.w);
    if (o.shadow) { const f = world.floorAt(p.x, p.z); o.shadow.position.set(p.x, f + 0.004, p.z); o.shadow.material.opacity = clamp(1 - (p.y - f - o.rest) * 2, 0, 1); }
  }
  // what the camera sees, in the place: obstacle points and the stop line
  const f = cam.last;
  if (f && S.newFrame) {
    S.newFrame = null;
    const a = []; for (const p of f.pts) a.push(p.x, world.floorAt(p.x, p.z) + p.h, p.z);
    S.seen.geometry.setAttribute('position', new THREE.Float32BufferAttribute(a, 3));
    S.seen.geometry.computeBoundingSphere();
    drawDepth(f);
  }
  S.scrT = (S.scrT || 0) + dt;
  if (S.scrT > 0.12) { S.scrT = 0; S.look.drawScreen(cam.last, S.fallen ? 'STOPPED' : (driver.mode === 'manual' ? 'MANUAL' : 'ROAMING') + ' · ' + (isFinite(driver.front) ? 'nearest ' + driver.front.toFixed(2) + ' m' : 'clear'), cam.cols, cam.rows, driver.stop); }
  // the planned path on the floor
  if (S.planOf !== driver.path) {
    S.planOf = driver.path;
    const pts = (driver.path || []).map(p => new THREE.Vector3(p[0], world.floorAt(p[0], p[1]) + 0.02, p[1]));
    S.planLine.geometry.dispose(); S.planLine.geometry = new THREE.BufferGeometry().setFromPoints(pts);
  }
  S.seen.visible = S.stopLine.visible = S.sensing && S.view !== 'fpp';
  {
    const pos = S.stopLine.geometry.attributes.position, d = driver.stop + 0.09;
    let i = 0;
    for (let a = -36; a <= 36; a += 3, i++) {
      const th = me.h + a * DEG, x = me.x - Math.sin(th) * d, z = me.z - Math.cos(th) * d;
      pos.setXYZ(i, x, world.floorAt(x, z) + 0.015, z);
    }
    pos.needsUpdate = true;
  }
  for (const m of S.markers.children) m.rotation.y += dt * 1.5;
  placeCamera(dt, me);
  S.hudT = (S.hudT || 0) + dt;
  if (S.hudT > 0.1) { S.hudT = 0; hud(me); drawMap(me); }
}

// LOW 0 tips over: the picture slows down and turns grey as it goes; once it lies over (the fall rule in simStep),
// the "Tipped over" card asks for a new start. It ends by itself if the robot rights itself or is stood up.
const _zAxis = new THREE.Vector3(0, 0, 1);
function tipFx(dt, me) {
  const up = me.up.y, root = document.documentElement.style;
  if (!S.fx) {
    if (!(up < Math.cos(40 * DEG) || S.fallen)) return;
    S.fx = { k: 0, t: 0, scale: 1, shown: false, tilt: 0, okT: 0, who: null }; document.body.classList.add('is-tip');
  }
  const F = S.fx;
  // it came back onto its wheels, or someone stood it up: clear at once under 25 degrees, or after 1 s under the fall rule's 32
  F.okT = !S.fallen && up > Math.cos(32 * DEG) ? F.okT + dt : 0;
  if (!S.fallen && (up > Math.cos(25 * DEG) || F.okT > 1)) {
    root.setProperty('--tip', '0'); document.body.classList.remove('is-tip');
    const card = $('#sm-tipped'); if (!card.hidden) { card.hidden = true; $('#sm-canvas').focus({ preventScroll: true }); }
    S.fx = null; return;
  }
  F.t += dt; F.tilt = Math.max(F.tilt, Math.acos(clamp(up, -1, 1)) / DEG);
  F.k = Math.min(1, F.k + dt / 1.4); root.setProperty('--tip', F.k.toFixed(3));
  // slow motion for the first second, then back to full speed (the fall rule counts 1.5 s of simulated time)
  if (!F.shown) F.scale = F.t < 1 ? 0.3 : Math.min(1, 0.3 + (F.t - 1) * 0.7);
  if (S.fallen && !F.shown) {
    F.shown = true; F.scale = 1;
    const M = S.mission;
    $('#sm-tipped-s').textContent = [`tilt ${F.tilt.toFixed(0)}°`, `${S.stats.dist.toFixed(1)} m driven`, `${S.bumps} bump${S.bumps === 1 ? '' : 's'}`,
      M ? `mission: ${M.total - M.left.length} of ${M.total} lights` : null].filter(Boolean).join(' · ');
    $('#sm-tipped-p').textContent = M ? 'LOW 0 leaned too far and could not stand up again. The mission has ended.' : 'LOW 0 leaned too far and could not stand up again. The real robot also fell over once, in run 3.';
    $('#sm-tip-again').textContent = M ? 'Start the mission again' : 'Start again';
    if (M) { F.who = M.who; endMission(true); }
    $('#sm-tipped').hidden = false; setTimeout(() => $('#sm-tip-again').focus({ preventScroll: true }), 400);
  }
}
function tipAgain() {
  const who = S.fx?.who;
  spawnAtStart();
  if (who) startMission(who); else setMode(driver.mode === 'mission' ? 'roam' : driver.mode);
}
function setFov() {
  if (!stage) return;
  const a = stage.camera.aspect;
  // the camera view: the depth camera's 73 degrees across; the other views: a calm 55 degrees up and down
  stage.camera.fov = S.view === 'fpp' ? 2 * Math.atan(Math.tan(36.5 * DEG) / a) / DEG : (a < 1 ? 70 : 55);
  stage.camera.updateProjectionMatrix();
}
function placeCamera(dt, me) {
  const c = stage.camera, k = 1 - Math.exp(-dt * 7);
  if (S.view === 'fpp') {
    c.position.copy(CAMERA_LOCAL).applyQuaternion(me.q).add(_v.set(me.x, me.y, me.z));
    const look = new THREE.Quaternion().setFromEuler(new THREE.Euler(S.fpPitch || 0, S.fpYaw || 0, 0, 'YXZ'));
    c.quaternion.copy(me.q).multiply(look);
  } else if (S.view === 'tpp') {
    const yaw = me.h + S.camYaw, d = S.camDist, el = S.camPitch;
    const want = new THREE.Vector3(me.x + Math.sin(yaw) * d * Math.cos(el), me.y + 0.18 + d * Math.sin(el), me.z + Math.cos(yaw) * d * Math.cos(el));
    const fl = world.surfaceAt(want.x, want.z) + 0.08; if (want.y < fl) want.y = fl;
    if (!S.camInit) { c.position.copy(want); S.camInit = true; } else c.position.lerp(want, k);
    c.lookAt(me.x, me.y + 0.2, me.z);
  } else {
    const T = S.top, tgt = _v.set(me.x, me.y, me.z).add(T.pan);
    c.position.set(tgt.x + Math.sin(T.az) * T.dist * Math.cos(T.el), tgt.y + T.dist * Math.sin(T.el), tgt.z + Math.cos(T.az) * T.dist * Math.cos(T.el));
    c.lookAt(tgt);
  }
}

function hud(me) {
  const rb = phys.robot, r = rb.chassis.rotation();
  const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w), 'YXZ');
  const set = (id, v) => { const el = document.getElementById(id); if (el && el.textContent !== v) el.textContent = v; };
  set('t-speed', me.v.toFixed(2) + ' m/s');
  set('t-turn', (me.w / DEG).toFixed(0) + ' °/s');
  set('t-duty', `${(phys.duty[0] * 100).toFixed(0)} / ${(phys.duty[1] * 100).toFixed(0)} %`);
  set('t-torque', (phys.torqueNow || 0).toFixed(2) + ' N m');
  set('t-tilt', `${(e.x / DEG).toFixed(1)}° / ${(e.z / DEG).toFixed(1)}°`);
  set('t-front', isFinite(driver.front) ? driver.front.toFixed(2) + ' m' : 'clear');
  set('t-mass', phys.mass().toFixed(2) + ' kg');
  set('t-bumps', String(S.bumps));
  set('t-time', S.t.toFixed(1) + ' s');
  const fps = stage.fps(); set('t-fps', fps ? fps.toFixed(0) : '–');
  let st = driver.status;
  if (!S.cable) st = S.watchdog ? 'Cable pulled: no commands for 0.5 s, the motor board stopped the motors.' : 'Cable pulled: the motor board keeps the last command until its 0.5 s watchdog runs out.';
  if (S.fallen) st = 'LOW 0 fell over. Press “Stand it up”.';
  set('sm-status-t', st);
  $('#sm-upright').hidden = !S.fallen;
  if (S.mission) missionHud();
}

// the robot's own picture: free floor and obstacles, as its screen shows them (simulated)
function drawDepth(f) {
  const cv = $('#sm-depth'), g = cv.getContext('2d'), Wd = cv.width, Hd = cv.height, cols = cam.cols, rows = cam.rows;
  const cw = Wd / cols, ch = Hd / rows;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const k = j * cols + i, c = f.cls[k], d = f.depth[k], s = d ? clamp(1.25 - d / 6, 0.35, 1) : 1;
    g.fillStyle = c === CLS.FLOOR ? `rgba(127,154,110,${s})` : c === CLS.OBST ? `rgba(200,101,79,${s})` : c === CLS.HIGH ? 'rgba(90,86,80,0.6)' : c === CLS.BLIND ? '#000' : '#14120f';
    g.fillRect(i * cw, j * ch, cw + 0.5, ch + 0.5);
  }
}

// the map: what the recording saw, the robot, its plan, flags and objects (follows the robot)
let mapBase = null;
function drawMap(me) {
  const cv = $('#sm-map'), g = cv.getContext('2d'), Wm = cv.width, Hm = cv.height;
  if (!mapBase) {
    mapBase = document.createElement('canvas'); mapBase.width = world.NX; mapBase.height = world.NZ;
    const bg = mapBase.getContext('2d'), img = bg.createImageData(world.NX, world.NZ);
    for (let c = 0; c < world.NX * world.NZ; c++) {
      const o = c * 4;
      const col = world.wall[c] ? [0, 0, 0, 0] : world.top[c] > 0 ? [205, 196, 182, 255] : world.drop[c] ? [140, 92, 70, 255] : world.known[c] ? [58, 54, 48, 255] : [26, 24, 21, 255];
      img.data.set(col, o);
    }
    bg.putImageData(img, 0, 0);
  }
  const span = world.isRobot ? 7 : 18, px = Wm / span;          // metres across the little map
  g.fillStyle = '#0b0a09'; g.fillRect(0, 0, Wm, Hm);
  g.save();
  g.translate(Wm / 2, Hm / 2); g.rotate(me.h); g.scale(px, px); g.translate(-me.x, -me.z);   // robot points up
  g.imageSmoothingEnabled = false;
  g.drawImage(mapBase, world.x0 - world.cell / 2, world.z0 - world.cell / 2, world.NX * world.cell, world.NZ * world.cell);
  g.lineWidth = 1.5 / px;
  if (driver.path) { g.strokeStyle = '#a7bb98'; g.beginPath(); driver.path.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.stroke(); }
  g.fillStyle = '#e8e0cf';
  driver.goals.forEach((p, i) => { g.beginPath(); g.arc(p[0], p[1], 0.08, 0, 7); g.fill(); });
  for (const o of phys.objects) {
    const p = o.body.translation();
    if (o.segment) { g.strokeStyle = '#e8e0cf'; g.lineWidth = 3 / px; g.beginPath(); g.moveTo(o.segment[0], o.segment[1]); g.lineTo(o.segment[2], o.segment[3]); g.stroke(); g.lineWidth = 1.5 / px; continue; }
    g.fillStyle = o.kind === 'person' ? '#b9a6dc' : '#c98d6f'; g.beginPath(); g.arc(p.x, p.z, o.rad || 0.1, 0, 7); g.fill();
  }
  if (S.mission) for (const m of S.mission.left) { g.strokeStyle = '#e8e0cf'; g.beginPath(); g.arc(m.x, m.z, 0.14, 0, 7); g.stroke(); }
  if (cam.last) { g.fillStyle = '#d0705a'; for (const p of cam.last.pts) g.fillRect(p.x - 0.02, p.z - 0.02, 0.04, 0.04); }
  g.restore();
  // the robot itself, to scale (laptop footprint 0.36 x 0.39 m) and the camera's view
  g.save(); g.translate(Wm / 2, Hm / 2);
  g.fillStyle = 'rgba(184,50,42,0.9)'; g.fillRect(-0.18 * px, -0.135 * px, 0.36 * px, 0.335 * px);
  g.strokeStyle = 'rgba(232,224,207,0.35)'; g.beginPath(); g.moveTo(0, 0); g.lineTo(-Math.tan(36.5 * DEG) * 3 * px, -3 * px); g.moveTo(0, 0); g.lineTo(Math.tan(36.5 * DEG) * 3 * px, -3 * px); g.stroke();
  g.restore();
}

// ------------------------------------------------------------------ objects the visitor adds
const KINDS = {
  box: { label: 'Cardboard box', kg: 0.4 },
  crate: { label: 'Heavy crate', kg: 15 },
  ball: { label: 'Football', kg: 0.43 },
  cone: { label: 'Cone', kg: 0.5 },
  cable: { label: 'Cable on the floor', kg: 0.15 },
  ramp: { label: 'Ramp, 8 cm', kg: 0 },
};
function addObject(kind, x, y, z, vel) {
  const fy = world.floorAt(x, z);
  let o, mesh, shadow = null, rest = 0;
  const dyn = (yy, ext = d => d) => ext(R.RigidBodyDesc.dynamic().setTranslation(x, yy, z).setRotation(yawQ(S.view === 'fpp' || S.view === 'tpp' ? robotState().h : 0)));
  if (kind === 'box' || kind === 'crate') {
    const s = kind === 'box' ? [0.30, 0.25, 0.30] : [0.40, 0.35, 0.40];
    o = phys.addBody(dyn(Math.max(y, fy) + s[1] / 2 + 0.02), [R.ColliderDesc.cuboid(s[0] / 2, s[1] / 2, s[2] / 2).setMass(KINDS[kind].kg).setFriction(kind === 'box' ? 0.45 : 0.6)]);
    mesh = kind === 'box' ? cardboardBox(s) : woodCrate(s);
    o.rad = Math.hypot(s[0], s[2]) / 2; rest = s[1] / 2; shadow = blob(s[0] * 1.5, s[2] * 1.5);
  } else if (kind === 'ball') {
    o = phys.addBody(dyn(Math.max(y, fy) + 0.13, d => d.setAngularDamping(0.25).setLinearDamping(0.05).setCcdEnabled(true)),
      [R.ColliderDesc.ball(0.11).setMass(0.43).setRestitution(0.65).setFriction(0.7)]);
    mesh = football(0.11);
    o.rad = 0.11; rest = 0.11; shadow = blob(0.3, 0.3);
  } else if (kind === 'cone') {
    o = phys.addBody(dyn(Math.max(y, fy) + 0.17), [R.ColliderDesc.cone(0.15, 0.11).setMass(0.5).setFriction(0.7)]);
    mesh = trafficCone();
    o.rad = 0.11; rest = 0.15; shadow = blob(0.3, 0.3);
  } else if (kind === 'cable') {
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
    o = phys.addBody(dyn(fy + 0.02), [R.ColliderDesc.cylinder(0.6, 0.011).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }).setMass(0.15).setFriction(0.8)]);
    const cg = new THREE.CylinderGeometry(0.011, 0.011, 1.2, 10); cg.rotateZ(Math.PI / 2);
    mesh = new THREE.Mesh(cg, mat('#222222'));
    o.rad = 0.02; o.flat = true; rest = 0.011;
  } else if (kind === 'ramp') {
    // a wedge, 60 cm long, 50 cm wide, rising to 8 cm, fixed to the floor, its slope facing the robot
    const L = 0.6, Wd = 0.5, Ht = 0.08;
    const v = new Float32Array([-Wd / 2, 0, L / 2, Wd / 2, 0, L / 2, -Wd / 2, 0, -L / 2, Wd / 2, 0, -L / 2, -Wd / 2, Ht, -L / 2, Wd / 2, Ht, -L / 2]);
    const h = robotState().h;
    o = phys.addBody(R.RigidBodyDesc.fixed().setTranslation(x, fy - 0.003, z).setRotation(yawQ(h + Math.PI)), [R.ColliderDesc.convexHull(v).setFriction(0.9)]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(v, 3));
    g.setIndex([0, 1, 5, 0, 5, 4, 2, 4, 5, 2, 5, 3, 0, 4, 2, 1, 3, 5, 0, 2, 3, 0, 3, 1]); g.computeVertexNormals();
    mesh = new THREE.Mesh(g, mat('#8a8f88', { side: THREE.DoubleSide }));
    o.rad = 0.38; o.ramp = true;
  }
  if (!o) return null;
  o.kind = kind; o.mesh = mesh; o.shadow = shadow; o.rest = rest;
  if (!o.ramp && !o.flat) o.footprint = () => { const p = o.body.translation(); return [p.x - o.rad, p.z - o.rad, p.x + o.rad, p.z + o.rad]; };
  if (o.ramp) o.footprint = () => { const p = o.body.translation(); return [p.x - o.rad, p.z - o.rad, p.x + o.rad, p.z + o.rad]; };
  if (vel) o.body.setLinvel(vel, true);
  stage.scene.add(mesh);
  return o;
}
const yawQ = h => { const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), h); return { x: q.x, y: q.y, z: q.z, w: q.w }; };

function addWall(a, b) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (L < 0.1) return;
  const cx = (a[0] + b[0]) / 2, cz = (a[1] + b[1]) / 2, fy = Math.max(world.floorAt(a[0], a[1]), world.floorAt(b[0], b[1]), world.floorAt(cx, cz));
  const h = Math.atan2(-(b[0] - a[0]), -(b[1] - a[1]));
  const o = phys.addBody(R.RigidBodyDesc.fixed().setTranslation(cx, fy + 0.25, cz).setRotation(yawQ(h)), [R.ColliderDesc.cuboid(0.025, 0.25, L / 2).setFriction(0.6)]);
  o.mesh = new THREE.Mesh(rbox(0.05, 0.5, L, 0.004), mat('#d9d3c4', { roughness: 0.9, envMap: S.look.env, envMapIntensity: 0.4 }));
  o.kind = 'wall'; o.segment = [a[0], a[1], b[0], b[1]];
  stage.scene.add(o.mesh);
}

function addPerson(a, b) {
  const fy = world.floorAt(a[0], a[1]);
  const o = phys.addBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(a[0], fy + 0.85, a[1]), [R.ColliderDesc.capsule(0.6, 0.18).setFriction(0.5)]);
  const g = walker();
  o.mesh = g; o.kind = 'person'; o.rad = 0.2; o.shadow = blob(0.5, 0.5); o.rest = 0.85;
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  let s = 0, dir = 1, pause = 0;
  o.step = h => {                                   // walks to and fro at 1.1 m/s, waits 1 s at each end
    if (pause > 0) { pause -= h; g.userData.walk(0, 0); return; }
    // a person waits while LOW 0 is in the way (within 0.6 m ahead, 0.45 m to either side of their line)
    { const p = o.body.translation(), r = phys.robot.chassis.translation(), ux = (b[0] - a[0]) * dir / (L || 1), uz = (b[1] - a[1]) * dir / (L || 1);
      const ahead = (r.x - p.x) * ux + (r.z - p.z) * uz, side = Math.abs(-(r.x - p.x) * uz + (r.z - p.z) * ux);
      if (ahead > 0 && ahead < 0.6 && side < 0.45) { o.waiting = true; g.userData.walk(0, 0); return; } o.waiting = false; }
    s += dir * 1.1 * h; o.phase = (o.phase || 0) + h * 1.1 / 0.38 * Math.PI;
    g.userData.walk(o.phase, 1);
    if (s > L) { s = L; dir = -1; pause = 1; } else if (s < 0) { s = 0; dir = 1; pause = 1; }
    const x = a[0] + (b[0] - a[0]) * s / (L || 1), z = a[1] + (b[1] - a[1]) * s / (L || 1);
    o.body.setNextKinematicTranslation({ x, y: world.floorAt(x, z) + 0.85, z });
    o.body.setNextKinematicRotation(yawQ(Math.atan2(-(b[0] - a[0]) * dir, -(b[1] - a[1]) * dir)));
  };
  o.footprint = () => { const p = o.body.translation(); return [p.x - 0.2, p.z - 0.2, p.x + 0.2, p.z + 0.2]; };
  stage.scene.add(g);
}

function removeObject(o) {
  phys.remove(o);
  o.mesh?.removeFromParent(); o.shadow?.removeFromParent();
  if (S.grab?.o === o) S.grab = null;
}
function clearObjects() { for (const o of [...phys.objects]) removeObject(o); }

// ------------------------------------------------------------------ pointer: pick, place, grab, push, throw
const ray = new THREE.Raycaster();
function pick(e) {
  const r = stage.canvas.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), stage.camera);
  const o = ray.ray.origin, d = ray.ray.direction;
  const hit = phys.ray({ x: o.x, y: o.y, z: o.z }, { x: d.x, y: d.y, z: d.z }, 300, true);
  if (!hit) return null;
  const h = hit.collider.handle;
  hit.robot = phys.robot.handles.has(h);
  for (const ob of phys.objects) if (ob.cols.some(c => c.handle === h)) hit.obj = ob;
  hit.dir = d.clone(); hit.from = o.clone();
  return hit;
}
function planeHit(e, y) {
  const r = stage.canvas.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), stage.camera);
  const p = new THREE.Vector3();
  return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), p) ? p : null;
}

function grabForce() {
  const g = S.grab, b = g.body, p = b.translation(), r = b.rotation();
  const q = new THREE.Quaternion(r.x, r.y, r.z, r.w), at = g.local.clone().applyQuaternion(q).add(_v.set(p.x, p.y, p.z));
  const lv = b.linvel(), av = b.angvel();
  const vel = new THREE.Vector3(lv.x, lv.y, lv.z).add(new THREE.Vector3(av.x, av.y, av.z).cross(at.clone().sub(new THREE.Vector3(p.x, p.y, p.z))));
  const m = g.mass, w = 9, k = m * w * w, c = 2 * m * w;
  const F = g.target.clone().sub(at).multiplyScalar(k).sub(vel.multiplyScalar(c));
  F.y += m * -phys.rw.gravity.y;                                     // the hand holds the weight
  const len = F.length(), max = m * 40 + 30; if (len > max) F.multiplyScalar(max / len);  // a hand is not infinitely strong
  b.resetForces(true);
  b.addForceAtPoint({ x: F.x, y: F.y, z: F.z }, { x: at.x, y: at.y, z: at.z }, true);
}

function wirePointer() {
  const cv = stage.canvas;
  let down = null;
  cv.addEventListener('contextmenu', e => e.preventDefault());
  cv.addEventListener('pointerdown', e => {
    cv.setPointerCapture(e.pointerId);
    down = { x: e.clientX, y: e.clientY, t: performance.now(), b: e.button, moved: false, lx: e.clientX, ly: e.clientY };
    if (S.tool === 'grab' && e.button === 0) {
      const h = pick(e);
      if (h && (h.robot || (h.obj && h.obj.body.isDynamic()))) {
        const body = h.robot ? phys.robot.chassis : h.obj.body, p = body.translation(), r = body.rotation();
        const local = new THREE.Vector3(h.x - p.x, h.y - p.y, h.z - p.z).applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w).invert());
        S.grab = { body, local, o: h.obj, robot: h.robot, mass: h.robot ? phys.mass() : body.mass(), y: h.y + 0.12, target: new THREE.Vector3(h.x, h.y + 0.12, h.z) };
        body.setAngularDamping(h.robot ? 3 : 1.5);
        document.body.classList.add('is-grab');
      }
    }
    if (S.tool === 'wall' && e.button === 0) { const h = pick(e); if (h) { S.wallA = [h.x, h.z, h.y]; S.preview.visible = true; } }
  });
  cv.addEventListener('pointermove', e => {
    if (!down) return;
    const dx = e.clientX - down.lx, dy = e.clientY - down.ly;
    down.lx = e.clientX; down.ly = e.clientY;
    if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) down.moved = true;
    if (S.grab) { const p = planeHit(e, S.grab.y); if (p) S.grab.target.copy(p); return; }
    if (S.wallA) { const h = pick(e); if (h) { const P = S.preview.geometry.attributes.position; P.setXYZ(0, S.wallA[0], S.wallA[2] + 0.02, S.wallA[1]); P.setXYZ(1, h.x, h.y + 0.02, h.z); P.needsUpdate = true; } return; }
    if (!down.moved) return;
    // drag: turn the view (right button or two fingers in the view from above: move it)
    if (S.view === 'top') {
      if (down.b === 2 || e.shiftKey) { const s = S.top.dist * 0.0016, c = Math.cos(S.top.az), sn = Math.sin(S.top.az); S.top.pan.x += (-dx * c - dy * sn) * s; S.top.pan.z += (dx * sn - dy * c) * s; }
      else { S.top.az -= dx * 0.006; S.top.el = clamp(S.top.el + dy * 0.005, 0.15, 1.5); }
    } else if (S.view === 'tpp') { S.camYaw -= dx * 0.006; S.camPitch = clamp(S.camPitch + dy * 0.004, 0.02, 1.4); }
    else { S.fpYaw = clamp((S.fpYaw || 0) - dx * 0.004, -1.2, 1.2); S.fpPitch = clamp((S.fpPitch || 0) - dy * 0.004, -0.8, 0.8); }
  });
  const up = e => {
    if (!down) return;
    const click = !down.moved && performance.now() - down.t < 600 && down.b === 0;
    down = null;
    if (S.grab) { S.grab.body.resetForces(true); S.grab.body.setAngularDamping(S.grab.robot ? 0.05 : S.grab.o?.kind === 'ball' ? 0.25 : 0); S.grab = null; document.body.classList.remove('is-grab'); return; }
    if (S.wallA) { const h = pick(e); if (h) addWall([S.wallA[0], S.wallA[1]], [h.x, h.z]); S.wallA = null; S.preview.visible = false; return; }
    if (click) onClick(e);
  };
  cv.addEventListener('pointerup', up);
  cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', e => {
    e.preventDefault();
    const k = Math.exp(e.deltaY * 0.0012);
    if (S.view === 'top') S.top.dist = clamp(S.top.dist * k, 0.8, 120); else if (S.view === 'tpp') S.camDist = clamp(S.camDist * k, 0.45, 8);
  }, { passive: false });
}

function onClick(e) {
  const h = pick(e);
  if (!h) return;
  const t = S.tool;
  if (KINDS[t]) { addObject(t, h.x, h.y, h.z); return; }
  if (t === 'push') {
    if (!h.robot && !h.obj) return;
    const body = h.robot ? phys.robot.chassis : h.obj.body;
    if (!body.isDynamic()) return;
    const d = h.dir.clone(); d.y = Math.max(d.y, 0); d.normalize();
    const J = h.robot ? 2.2 : Math.min(body.mass() * 2.0, 25);
    body.applyImpulseAtPoint({ x: d.x * J, y: d.y * J, z: d.z * J }, { x: h.x, y: h.y, z: h.z }, true);
    return;
  }
  if (t === 'throw') {
    const o = stage.camera.position, d = h.dir;
    const b = addObject('ball', o.x + d.x * 0.3, o.y + d.y * 0.3, o.z + d.z * 0.3, { x: d.x * 7, y: d.y * 7 + 1.0, z: d.z * 7 });
    if (b) b.body.setTranslation({ x: o.x + d.x * 0.3, y: o.y + d.y * 0.3, z: o.z + d.z * 0.3 }, true);
    return;
  }
  if (t === 'remove') { if (h.obj) removeObject(h.obj); return; }
  if (t === 'person') {
    if (!S.personA) { S.personA = [h.x, h.z]; flag(h.x, h.z, 0xb9a6dc, 'pa'); toast('Now click where the person walks to.'); }
    else { addPerson(S.personA, [h.x, h.z]); S.personA = null; removeFlag('pa'); }
    return;
  }
  // the look tool: in Go to / Patrol a click on the floor sets a flag
  if (h.robot || h.obj) return;
  if (driver.mode === 'goto') { driver.setGoals([[h.x, h.z]]); drawFlags(); }
  else if (driver.mode === 'patrol') { driver.goals.push([h.x, h.z]); driver.path = null; drawFlags(); }
  else if (driver.mode === 'roam' || driver.mode === 'manual') { setMode('goto'); driver.setGoals([[h.x, h.z]]); drawFlags(); }
}

function flag(x, z, color = 0xe8e0cf, key) {
  const g = new THREE.Group(), fy = world.floorAt(x, z);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.5, 6), mat('#cfc8b8')); pole.position.y = 0.25; g.add(pole);
  const cloth = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.09), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })); cloth.position.set(0.07, 0.45, 0); g.add(cloth);
  g.position.set(x, fy, z); g.userData.key = key;
  S.flags.add(g);
}
function removeFlag(key) { for (const c of [...S.flags.children]) if (c.userData.key === key) S.flags.remove(c); }
function drawFlags() { for (const c of [...S.flags.children]) if (!c.userData.key) S.flags.remove(c); for (const g of driver.goals) flag(g[0], g[1]); }

// ------------------------------------------------------------------ the mission: collect the lights
function lightMesh() {
  const g = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.012, 8, 40), new THREE.MeshBasicMaterial({ color: 0xe8e0cf }));
  ring.rotation.x = Math.PI / 2; g.add(ring);
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.2, 8, 1, true), new THREE.MeshBasicMaterial({ color: 0xe8e0cf, transparent: true, opacity: 0.35, depthWrite: false }));
  beam.position.y = 0.6; g.add(beam);
  return g;
}
function startMission(who) {
  endMission(true);
  const me = robotState();
  // five places the robot can reach, spread out: farthest-point picks among free floor cells it can drive to
  // the map and the placed objects only: what the camera saw in the last seconds (grass at a lane's edge) is not
  // where a light can stand, and the robot drives round it on the way
  const D = planner._field([...phys.objects], 1e9, [me.x, me.z, 0.3]);
  const W = world, NX = W.NX, NZ = W.NZ, s0 = W.cellAt(me.x, me.z);
  // the room the planner keeps; in a narrow lane (a path between long grass) the planner's tighter try, as it drives
  let free = [];
  for (const clr of [ROBOT_HALF_W + 0.12, ROBOT_HALF_W + 0.04]) {
    // start from every cell within 0.35 m of the robot (it may stand close to grass or a wall, in a cell with less room)
    const seen = new Uint8Array(NX * NZ), q = [s0], k = Math.ceil(0.35 / W.cell);
    seen[s0] = 1; free = [];
    for (let dz = -k; dz <= k; dz++) for (let dx = -k; dx <= k; dx++) {
      const e = s0 + dz * NX + dx;
      if (e >= 0 && e < NX * NZ && !seen[e] && Math.hypot(dx, dz) * W.cell <= 0.35 && D[e] >= clr) { seen[e] = 1; q.push(e); }
    }
    for (let h = 0; h < q.length; h++) {
      const c = q[h], ix = c % NX, iz = (c / NX) | 0;
      if (W.known[c] && D[c] >= clr + 0.05) free.push(c);              // a light stands with a margin more
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const jx = ix + dx, jz = iz + dz, e = jz * NX + jx;
        if (jx < 0 || jz < 0 || jx >= NX || jz >= NZ || seen[e] || D[e] < clr) continue;
        seen[e] = 1; q.push(e);
      }
    }
    if (free.length >= 20) break;
  }
  if (free.length < 20) { toast('There is too little free floor around LOW 0 here for the mission. Press "Back to start" (R), then start the mission again.'); return; }
  const picks = [], maxR = world.isRobot ? 6 : 12;
  const xy = c => [W.x0 + (c % NX) * W.cell, W.z0 + ((c / NX) | 0) * W.cell];
  const cand = free.filter(c => { const [x, z] = xy(c); return Math.hypot(x - me.x, z - me.z) < maxR; });
  let ref = [[me.x, me.z]];
  for (let k = 0; k < 5; k++) {
    let best = -1, bd = -1;
    for (let i = 0; i < cand.length; i += 3) {
      const [x, z] = xy(cand[i]); let d = Infinity;
      for (const r of ref) d = Math.min(d, Math.hypot(x - r[0], z - r[1]));
      if (d > bd) { bd = d; best = cand[i]; }
    }
    if (best < 0) break;
    const [x, z] = xy(best); ref.push([x, z]);
    const m = lightMesh(); m.position.set(x, W.floorAt(x, z) + 0.02, z); S.markers.add(m);
    picks.push({ x, z, mesh: m });
  }
  S.mission = { who, left: picks, total: picks.length, t0: S.t, bumps0: S.bumps, falls: 0, start: me };
  if (who === 'robot') { setMode('mission'); missionNext(); } else setMode('manual');
  $('#sm-mission').dataset.on = '1';
  toast(who === 'robot' ? 'LOW 0 drives the mission on its own.' : (TOUCH ? 'Drive to the five lights with the stick.' : 'Drive to the five lights. W A S D or the arrow keys.'));
}
function missionNext() {
  const M = S.mission; if (!M || M.who !== 'robot') return;
  const me = robotState();
  M.left.sort((a, b) => Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z));
  if (M.left.length) { driver.setGoals([[M.left[0].x, M.left[0].z]]); M.lightT0 = S.t; }
}
// the robot reached the end of its path: the light is collected there, or else it stands where LOW 0 cannot get to
function missionReach() {
  const M = S.mission, n = M?.left.length; missionCheck(0.45);       // the end of its path: the light counts within 0.45 m
  if (S.mission && S.mission.left.length === n) missionSkip();
}
function missionSkip(reason) {
  const M = S.mission; if (!M || !M.left.length) return;
  const m = M.left[0];
  M.left.shift(); S.markers.remove(m.mesh); M.skipped = (M.skipped || 0) + 1;
  toast(reason === 'time' ? 'LOW 0 did not reach this light in 60 s. It goes on to the next.' : 'LOW 0 cannot get to this light (too tight for it, or something in the way). It goes on to the next.', 3500);
  if (!M.left.length) return finishMission();
  missionNext();
}
function missionCheck(radius = 0.28) {
  const M = S.mission; if (!M) return;
  // LOW 0 gives one light 60 s at most (a way it keeps trying and never finds), then goes on to the next
  if (M.who === 'robot' && M.left.length && S.t - (M.lightT0 ?? M.t0) > 60) { missionSkip('time'); return; }
  const p = phys.robot.chassis.translation();
  for (const m of [...M.left]) {
    if (Math.hypot(m.x - p.x, m.z - p.z) < radius) {
      M.left.splice(M.left.indexOf(m), 1); S.markers.remove(m.mesh);
      if (!M.left.length) return finishMission();
      missionNext();
    }
  }
}
function missionEvent(k) { if (S.mission && k === 'fall') S.mission.falls++; }
function finishMission() {
  const M = S.mission, time = S.t - M.t0, bumps = S.bumps - M.bumps0, key = place.id + ':' + M.who;
  const prev = S.best[key];
  const better = !M.skipped && (!prev || time < prev);
  if (better) { S.best[key] = +time.toFixed(1); try { localStorage.setItem('low0sim-best', JSON.stringify(S.best)); } catch (e) { /* private mode */ } }
  const got = M.total - (M.skipped || 0);
  toast(`${M.who === 'robot' ? 'LOW 0' : 'You'}: ${got === M.total ? 'all ' + M.total : got + ' of ' + M.total} lights in ${time.toFixed(1)} s, ${bumps} bump${bumps === 1 ? '' : 's'}${M.falls ? `, ${M.falls} fall${M.falls > 1 ? 's' : ''}` : ''}.${better ? ' Best time.' : ''}`, 6000);
  endMission();
  if (driver.mode === 'mission') setMode('roam');
}
function endMission(silent) {
  for (const m of [...S.markers.children]) S.markers.remove(m);
  S.mission = null; $('#sm-mission').dataset.on = '0'; missionHud();
}
function missionHud() {
  const M = S.mission, el = $('#sm-mission-t');
  const best = who => S.best[place.id + ':' + who] != null ? S.best[place.id + ':' + who].toFixed(1) + ' s' : '–';
  el.textContent = M ? `${M.who === 'robot' ? 'LOW 0' : 'You'}: ${M.total - M.left.length} of ${M.total} lights · ${(S.t - M.t0).toFixed(1)} s · ${S.bumps - M.bumps0} bumps`
    : `Best times here: you ${best('you')}, LOW 0 ${best('robot')}`;
}

// ------------------------------------------------------------------ UI
function setMode(m) {
  // a mission ends when its driver changes: LOW 0's needs the mission mode, yours needs manual
  const M = S.mission;
  if (M && ((M.who === 'robot' && m !== 'mission') || (M.who === 'you' && m !== 'manual'))) endMission(true);
  driver.setMode(m);
  if (m === 'roam' || m === 'manual') { for (const c of [...S.flags.children]) if (!c.userData.key) S.flags.remove(c); }
  document.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === m || (m === 'mission' && b.dataset.mode === 'goto'))));
  document.body.dataset.mode = m;
  $('#sm-joy').hidden = !(TOUCH && m === 'manual');
}
function setTool(t) {
  S.tool = t; S.personA = null; removeFlag('pa');
  document.querySelectorAll('[data-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tool === t)));
  document.body.dataset.tool = t;
}
function setView(v) {
  S.view = v; setFov(); S.camInit = false;
  document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === v)));
  document.body.dataset.view = v;
}
let toastTimer = 0;
function toast(t, ms = 3500) { const el = $('#sm-toast'); el.textContent = t; el.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, ms); }

function wireUI() {
  // phones: the 3-D view fills the screen; the tools and the robot's view open from two buttons at the foot
  const PHONE = matchMedia('(max-width: 700px), (max-height: 500px), (max-width: 1100px) and (orientation: portrait), (max-width: 1100px) and (pointer: coarse)');
  if (PHONE.matches) $('#sm-dock').append($('.sm-honest'));
  const panel = (id, cls, other) => $(id).addEventListener('click', e => {
    const on = document.body.classList.toggle(cls); e.currentTarget.setAttribute('aria-expanded', String(on));
    if (on) { document.body.classList.remove(other); $(other === 'p-tools' ? '#sm-p-tools' : '#sm-p-know').setAttribute('aria-expanded', 'false'); }
  });
  panel('#sm-p-tools', 'p-tools', 'p-know'); panel('#sm-p-know', 'p-know', 'p-tools');
  // a choice in the tools closes them, so the floor is free to tap
  $('#sm-dock').addEventListener('click', e => { if (PHONE.matches && e.target.closest('button')) { document.body.classList.remove('p-tools'); $('#sm-p-tools').setAttribute('aria-expanded', 'false'); } });
  $('#sm-mission').addEventListener('click', e => { if (PHONE.matches && e.target.closest('button')) { document.body.classList.remove('p-tools'); $('#sm-p-tools').setAttribute('aria-expanded', 'false'); } });
  wirePointer();
  document.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));
  document.querySelectorAll('[data-tool]').forEach(b => b.addEventListener('click', () => setTool(b.dataset.tool)));
  document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => setView(b.dataset.view)));
  $('#sm-cable').addEventListener('click', e => {
    S.cable = !S.cable; e.currentTarget.setAttribute('aria-pressed', String(!S.cable));
    e.currentTarget.querySelector('span').textContent = S.cable ? 'Pull the cable' : 'Plug the cable in';
    toast(S.cable ? 'Cable plugged in. Commands reach the motor board again.' : 'Cable pulled. The motor board gets no commands; its watchdog stops the motors after 0.5 s.');
  });
  $('#sm-cover').addEventListener('click', e => {
    cam.covered = !cam.covered; e.currentTarget.setAttribute('aria-pressed', String(cam.covered));
    e.currentTarget.querySelector('span').textContent = cam.covered ? 'Uncover the camera' : 'Cover the camera';
  });
  $('#sm-slow').addEventListener('click', e => { S.timeScale = S.timeScale === 1 ? 0.25 : 1; e.currentTarget.setAttribute('aria-pressed', String(S.timeScale !== 1)); });
  $('#sm-pause').addEventListener('click', e => { S.paused = !S.paused; e.currentTarget.setAttribute('aria-pressed', String(S.paused)); e.currentTarget.querySelector('span').textContent = S.paused ? 'Resume' : 'Pause'; });
  $('#sm-reset').addEventListener('click', () => { endMission(true); spawnAtStart(); setMode(driver.mode === 'mission' ? 'roam' : driver.mode); });
  $('#sm-tip-again').addEventListener('click', tipAgain);
  $('#sm-tip-here').addEventListener('click', () => { const me = robotState(); spawnAtStart([me.x, me.z, me.h]); });
  $('#sm-upright').addEventListener('click', () => { const me = robotState(); spawnAtStart([me.x, me.z, me.h]); });
  $('#sm-clear').addEventListener('click', clearObjects);
  $('#sm-sensing').addEventListener('change', e => { S.sensing = e.target.checked; });
  $('#sm-obst').addEventListener('change', e => { S.obst.visible = e.target.checked; });
  $('#sm-m-you').addEventListener('click', () => startMission('you'));
  $('#sm-m-bot').addEventListener('click', () => startMission('robot'));
  $('#sm-m-end').addEventListener('click', () => { endMission(); if (driver.mode === 'mission') setMode('roam'); });
  // physics settings
  const num = (id, f) => { const el = $(id), out = $(id + '-v'); const go = () => { const v = +el.value; out.textContent = f(v); return v; }; el.addEventListener('input', () => apply(id, go())); go(); };
  const apply = (id, v) => {
    if (id === '#sm-floor') phys.setFloorMu(v);
    if (id === '#sm-grav') phys.setGravity(v);
    if (id === '#sm-payload') phys.setPayload(v);
    if (id === '#sm-stall') phys.motor.stall = v;
    if (id === '#sm-rpm') phys.motor.w0 = v * 2 * Math.PI / 60;
    if (id === '#sm-stop') driver.stop = v;
    if (id === '#sm-vmax') driver.vmax = v;
    if (id === '#sm-ramp') S.ramp = v;
  };
  // the floor of each place: the office runs are on carpet (photos), the home has tiles, outdoors is concrete or earth
  $('#sm-floor').value = FLOOR[place.id] ?? 0.6;
  num('#sm-floor', v => `μ ${v.toFixed(2)}`);
  num('#sm-grav', v => `${v.toFixed(2)} m/s²`);
  num('#sm-payload', v => `${v.toFixed(1)} kg`);
  num('#sm-stall', v => `${v.toFixed(2)} N m`);
  num('#sm-rpm', v => `${v.toFixed(0)} rpm (${(v * 2 * Math.PI / 60 * SPEC.wheelR.v).toFixed(2)} m/s)`);
  num('#sm-stop', v => `${v.toFixed(2)} m`);
  num('#sm-vmax', v => `${v.toFixed(2)} m/s`);
  num('#sm-ramp', v => v >= 20 ? 'off (instant)' : `${v.toFixed(1)} /s`);
  for (const id of ['#sm-floor', '#sm-grav', '#sm-payload', '#sm-stall', '#sm-rpm', '#sm-stop', '#sm-vmax', '#sm-ramp']) apply(id, +$(id).value);
  document.querySelectorAll('[data-floor]').forEach(b => b.addEventListener('click', () => { $('#sm-floor').value = b.dataset.floor; $('#sm-floor').dispatchEvent(new Event('input')); }));
  document.querySelectorAll('[data-grav]').forEach(b => b.addEventListener('click', () => { $('#sm-grav').value = b.dataset.grav; $('#sm-grav').dispatchEvent(new Event('input')); }));
  $('#sm-mass-note').textContent = `${phys.mass().toFixed(2)} kg in all (parts: ${PARTS.map(p => p[0]).join(', ')}, four wheels).`;

  addEventListener('keydown', e => {
    if (e.target?.closest?.('input, select, textarea')) return;
    const k = e.key.toLowerCase();
    if (!$('#sm-tipped').hidden) { if (k === 'escape') $('#sm-tip-here').click(); return; }   // the card is open: its buttons take Space and Enter
    if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
      e.preventDefault();
      if (driver.mode !== 'manual' && !(S.mission && S.mission.who === 'robot')) setMode('manual');
    }
    S.keys.add(k);
    if (k === 'v') setView({ tpp: 'fpp', fpp: 'top', top: 'tpp' }[S.view]);
    if (k === 'escape') setTool('look');
    if (k === 'r' && !e.ctrlKey) spawnAtStart();
    if (k === ' ') { e.preventDefault(); $('#sm-pause').click(); }
  });
  addEventListener('keyup', e => S.keys.delete(e.key.toLowerCase()));
  addEventListener('blur', () => S.keys.clear());
  // the touch stick (You drive, on phones and tablets)
  const joy = $('#sm-joy'), knob = joy.querySelector('i');
  let jid = null;
  const jmove = e => { const r = joy.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 2 - 1, y = (e.clientY - r.top) / r.height * 2 - 1, l = Math.max(1, Math.hypot(x, y)); S.joy = { x: x / l, y: -y / l }; knob.style.transform = `translate(${x / l * 34}px, ${y / l * 34}px)`; };
  joy.addEventListener('pointerdown', e => { jid = e.pointerId; joy.setPointerCapture(jid); jmove(e); });
  joy.addEventListener('pointermove', e => { if (e.pointerId === jid) jmove(e); });
  const jend = () => { jid = null; S.joy = null; knob.style.transform = ''; };
  joy.addEventListener('pointerup', jend); joy.addEventListener('pointercancel', jend);
  setTool('look'); setView(TOUCH ? 'tpp' : 'tpp');
  missionHud();
}
