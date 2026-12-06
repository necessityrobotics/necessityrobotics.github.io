// LOW 0 simulator: physics (Rapier 3-D rigid bodies, fixed step 1/240 s).
//
// The robot is built part by part from the CAD layout (cad/build_low0.py): every part is a collider with its own mass, so
// the centre of mass and the inertia come out of the real layout (the laptop sits far back over a short 87 mm wheelbase).
// The four wheels are separate rigid bodies on hinge joints. Each wheel is driven by a DC gear-motor model:
//    torque = stall_torque * duty - (stall_torque / no_load_speed) * wheel_speed - gearbox friction
// The same torque pushes back on the chassis (that reaction is what lifts the front on a hard start).
// Skid steering (turning by driving the left and right wheels at different speeds) comes out of the tyre friction: the
// wheels really slide sideways in a turn. Nothing here is scripted: a fall, a wheelie or a push is the solver's answer.
import RAPIER from '../../vendor/rapier/rapier.mjs';
import * as THREE from 'three';

export const R = RAPIER;
export const G_ROBOT = (0x0002 << 16) | 0xffff;          // robot parts: own group 2, collide with everything
export const G_SENSOR = (0x0001 << 16) | 0x0001;          // the camera's rays: see group 1 only (never the robot itself)
const G_WORLD = (0x0001 << 16) | 0xffff;

/** Facts and estimates for LOW 0. `m` = measured or from the CAD file; `e` = our estimate (shown on the page). */
export const SPEC = {
  wheelR: { v: 0.0425, m: 1, label: 'Wheel radius', unit: 'm' },                 // 85 mm plywood discs (measured)
  wheelW: { v: 0.030, m: 1, label: 'Wheel width', unit: 'm' },
  track: { v: 0.165, m: 1, label: 'Track (wheel centre to centre)', unit: 'm' },   // CAD: 82.5 mm each side
  base: { v: 0.087, m: 1, label: 'Wheelbase', unit: 'm' },                         // CAD: axles at y +5 and -82 mm
  camH: { v: 0.205, m: 1, label: 'Camera height', unit: 'm' },
  // the motors (owner, 2026-12-06, not yet checked on the robot): Johnson 100 rpm 12 V geared motors, seller's sheet:
  // stall 22.8 kg cm = 2.24 N m, rated 5.7 kg cm (0.56 N m) at 100 rpm, 6-18 V. A straight torque-speed line through
  // both points gives 133 rpm with no load (at 12 V). Gearbox friction: an estimate, 4 % of the stall torque.
  stall: { v: 2.24, m: 0, label: 'Motor stall torque, each wheel', unit: 'N m' },
  rpm: { v: 133, m: 0, label: 'Motor no-load speed', unit: 'rpm' },
  fric: { v: 0.09, m: 0, label: 'Gearbox friction', unit: 'N m' },
};

// parts of LOW 0 in the robot frame (metres): x = robot's right, y = up from the floor, z = BACK (forward = -z)
// [name, shape, centre, size (box: full x,y,z | cyl: [diameter, height] upright), mass kg, colour, measured?]
const LID_Q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -10 * Math.PI / 180);
export const PARTS = [
  ['chassis', 'box', [0, 0.0482, 0.0035], [0.125, 0.065, 0.125], 0.80, '#b8322a', 0],
  ['front shelf', 'box', [0, 0.0781, -0.0938], [0.125, 0.005, 0.0695], 0.05, '#b8322a', 0],
  ['deck', 'box', [0, 0.1227, 0.0035], [0.160, 0.004, 0.125], 0.10, '#b8322a', 0],
  ['laptop base', 'box', [0, 0.1367, 0.0685], [0.360, 0.024, 0.259], 1.00, '#55595e', 0],
  // a laptop's battery lies along the hinge edge of its base; on LOW 0 the hinge is at the FRONT (estimate: 0.65 kg)
  ['laptop battery', 'box', [0, 0.1340, -0.0200], [0.300, 0.012, 0.070], 0.65, '#55595e', 0],
  ['laptop lid', 'box', [0, 0.2700, -0.0783], [0.360, 0.245, 0.008], 0.75, '#4a4e53', 0, LID_Q],
  ['jar', 'cyl', [-0.035, 0.1297, -0.0965], [0.060, 0.098], 0.15, '#cfd8dc', 0],
  ['depth camera', 'box', [-0.010, 0.2047, -0.0806], [0.091, 0.028, 0.0175], 0.061, '#222222', 1],
  ['power bank', 'box', [-0.080, 0.1562, 0.009], [0.055, 0.015, 0.095], 0.20, '#9ccc65', 0],
  ['battery cells', 'box', [-0.080, 0.1962, 0.009], [0.039, 0.065, 0.039], 0.19, '#1e5fa8', 0],
];
export const WHEEL_MASS = 0.10;
export const CAMERA_LOCAL = new THREE.Vector3(-0.010, 0.2047, -0.0806 - 0.0095);   // the lens face of the depth camera
export const ROBOT_HALF_W = 0.18;      // the laptop, 360 mm wide, is the widest part
export const ROBOT_FRONT = 0.135;      // lid + camera stand 13.5 cm ahead of the axle centre
export const ROBOT_BACK = 0.20;        // the laptop base reaches 20 cm behind it

const q2r = q => ({ x: q.x, y: q.y, z: q.z, w: q.w });

export class Physics {
  constructor(world) {
    this.W = world;
    this.rw = new R.World({ x: 0, y: -9.81, z: 0 });
    this.rw.timestep = 1 / 240;
    try { this.rw.integrationParameters.numSolverIterations = 8; } catch (e) { /* older builds */ }
    try { this.rw.numSolverIterations = 8; } catch (e) { /* newer builds */ }
    this.events = new R.EventQueue(true);
    this.floorMu = 0.45;              // plywood wheel on tiles (estimate)
    this.motor = { stall: SPEC.stall.v, w0: SPEC.rpm.v * 2 * Math.PI / 60, fric: SPEC.fric.v };
    this.duty = [0, 0];               // left, right (-1..1), what the motor driver applies now
    this.onBump = () => {};
    this.objects = new Set();
    this._buildGround();
  }

  // ------------------------------------------------------------------ the place: one height field + a fence
  _buildGround() {
    const W = this.W, NX = W.NX, NZ = W.NZ;
    const H = new Float32Array(NX * NZ);
    // the floor. Every obstacle cell (3.5 cm and up) stands as an upright box: a 3-6 cm edge in the height field would
    // be a ramp from the next cell, which the 4.25 cm wheels climb far more easily than a real edge.
    // Rapier height field: rows along z, columns along x, column-major (index = ix * NZ + iz)
    const LOW = 0.035, tall = c => W.wall[c] || W.top[c] >= LOW;
    for (let ix = 0; ix < NX; ix++) for (let iz = 0; iz < NZ; iz++) {
      const c = iz * NX + ix;
      H[ix * NZ + iz] = W.floor[c] + (tall(c) ? 0 : W.top[c]);
    }
    const sx = (NX - 1) * W.cell, sz = (NZ - 1) * W.cell;
    const body = this.rw.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(W.x0 + sx / 2, 0, W.z0 + sz / 2));
    let desc = R.ColliderDesc.heightfield(NZ - 1, NX - 1, H, { x: sx, y: 1, z: sz }, R.HeightFieldFlags?.FIX_INTERNAL_EDGES);
    desc.setFriction(1).setFrictionCombineRule(R.CoefficientCombineRule.Min).setCollisionGroups(G_WORLD);
    this.ground = this.rw.createCollider(desc, body);
    this.groundBody = body;
    this.H = H;
    // taller obstacles stand UPRIGHT, as boxes: a height field would turn each one into a steep ramp the wheels can climb.
    // Boxes merge into rectangles of cells with about the same top (within 2 cm; 8 cm stood a 6 cm ledge 14 cm tall, into
    // the laptop's underside at 12.5 cm: office run 5, 2026-12-06) and the same underside; anything
    // taller than 42 cm is the same to a 39 cm robot, so those merge whatever their height (fewer colliders, same shape).
    const boxes = this.rw.createRigidBody(R.RigidBodyDesc.fixed());
    const topOf = c => W.floor[c] + (W.wall[c] ? 0.6 : W.top[c]);
    const TOL = 0.02, high = c => !!W.wall[c] || W.top[c] >= 0.42;
    const ubOf = c => W.wall[c] ? 0 : (W.bot[c] || 0);
    const fits = (c, mn, hi, c0, allHigh) => tall(c) && !!W.wall[c] === !!W.wall[c0] && Math.abs(ubOf(c) - ubOf(c0)) <= 0.01
      && (Math.max(hi, topOf(c)) - Math.min(mn, topOf(c)) <= TOL || (allHigh && high(c)));   // the whole band, not the running top: a slow climb must not grow a box
    // a rectangle is at most 2 m a side: huge triangles (a merged fence 30 m long) made each step of a moving robot
    // cost 7 ms against 0.1 ms with small ones (measured on the long road, 2026-12-06)
    const MAXR = Math.max(4, Math.round(2 / W.cell));
    const rects = [];
    let open = new Map();
    for (let iz = 0; iz < NZ; iz++) {
      const next = new Map();
      let ix = 0;
      while (ix < NX) {
        const c0 = iz * NX + ix;
        if (!tall(c0)) { ix++; continue; }
        let hi = topOf(c0), mn = hi, lo = W.floor[c0], allHigh = high(c0), jx = ix + 1;
        while (jx < NX && jx - ix < MAXR && fits(iz * NX + jx, mn, hi, c0, allHigh)) { const c = iz * NX + jx; hi = Math.max(hi, topOf(c)); mn = Math.min(mn, topOf(c)); lo = Math.min(lo, W.floor[c]); allHigh = allHigh && high(c); jx++; }
        const key = ix + ':' + jx, r = open.get(key);
        if (r && iz - r.iz0 < MAXR && !!r.wall === !!W.wall[c0] && Math.abs(r.ub - ubOf(c0)) <= 0.01 && (Math.max(r.hi, hi) - Math.min(r.mn, mn) <= TOL || (r.allHigh && allHigh))) {
          r.iz1 = iz; r.hi = Math.max(r.hi, hi); r.mn = Math.min(r.mn, mn); r.lo = Math.min(r.lo, lo); r.allHigh = r.allHigh && allHigh; open.delete(key); next.set(key, r);
        } else {
          const nr = { ix, jx, iz0: iz, iz1: iz, hi, mn, lo, ub: ubOf(c0), wall: W.wall[c0], allHigh };
          rects.push(nr); next.set(key, nr);
        }
        ix = jx;
      }
      open = next;
    }
    // all the boxes go into ONE triangle mesh: Rapier's cost per step grows with the number of colliders (about
    // 50 ns each), not with the triangles inside one, so a park with 28 000 boxes steps as fast as a small room
    const V = new Float32Array(rects.length * 24), I = new Uint32Array(rects.length * 36);
    const FACES = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
    rects.forEach((r, k) => {
      // a cell with an underside (a seat, a shelf) is a box from there up, with room below it
      const x0 = W.x0 + (r.ix - 0.5) * W.cell, x1 = W.x0 + (r.jx - 0.5) * W.cell, z0 = W.z0 + (r.iz0 - 0.5) * W.cell, z1 = W.z0 + (r.iz1 + 0.5) * W.cell;
      const y0 = r.ub > 0 ? Math.min(r.lo + r.ub, r.hi - 0.02) : r.lo - 0.1, y1 = r.hi;
      V.set([x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, x0, y1, z0, x1, y1, z0, x1, y1, z1, x0, y1, z1], k * 24);
      for (let f = 0; f < 36; f++) I[k * 36 + f] = k * 8 + FACES[f];
    });
    if (rects.length) this.rw.createCollider(R.ColliderDesc.trimesh(V, I).setFriction(0.5).setCollisionGroups(G_WORLD), boxes);
    const n = rects.length;
    this.nBoxes = n;
    this.obstBody = boxes;
  }

  /** A long route: the robot drove near the edge of its window. Put the ground of the next window in place; the robot,
   *  its wheels and the things on the floor stay as they are. */
  setWorld(world) {
    this.rw.removeRigidBody(this.groundBody);
    if (this.obstBody) this.rw.removeRigidBody(this.obstBody);
    this.W = world;
    this._buildGround();
    this.setFloorMu?.(this.floorMu);
  }

  /** Check that the height field reads the grid the right way round: a ray down onto an obstacle cell must hit its top. */
  selfTest() {
    const W = this.W;
    let tested = 0, ok = 0;
    for (let c = 0; c < W.NX * W.NZ && tested < 40; c += 97) {
      const ix = c % W.NX, iz = (c / W.NX) | 0;
      if (ix < 2 || iz < 2 || ix > W.NX - 3 || iz > W.NZ - 3) continue;
      if (W.wall[c] || W.top[c] >= 0.035) continue;     // obstacle cells are boxes, not part of the height field
      const x = W.x0 + ix * W.cell, z = W.z0 + iz * W.cell, want = W.floor[c] + W.top[c];
      const hit = this.rw.castRay(new R.Ray({ x, y: want + 5, z }, { x: 0, y: -1, z: 0 }), 20, true);
      if (!hit) continue;
      tested++;
      const got = want + 5 - (hit.timeOfImpact ?? hit.toi);
      if (Math.abs(got - want) < 0.02) ok++;
    }
    return { tested, ok };
  }

  setFloorMu(mu) {
    this.floorMu = mu;
    for (const w of this.robot?.wheels || []) w.col.setFriction(mu);
  }
  setGravity(g) { this.rw.gravity = { x: 0, y: -g, z: 0 }; }

  // ------------------------------------------------------------------ LOW 0
  /** Build the robot at (x, z) on the floor, facing heading h (0 = -Z). */
  spawnRobot(x, z, h) {
    if (this.robot) this._dropRobot();
    const W = this.W;
    // set it down on the floor as it is there: fit a plane to the floor under its footprint (a hand-held map's floor
    // can lean several degrees), turn the robot to that plane and put it 4 mm above. A robot dropped level onto a
    // leaning floor lands on one wheel first and can tip.
    const hAt = (px, pz) => {
      const fx = (px - W.x0) / W.cell, fz = (pz - W.z0) / W.cell, ix = Math.max(0, Math.min(W.NX - 2, Math.floor(fx))), iz = Math.max(0, Math.min(W.NZ - 2, Math.floor(fz)));
      const tx = Math.max(0, Math.min(1, fx - ix)), tz = Math.max(0, Math.min(1, fz - iz)), Hh = this.H, NZ = W.NZ;
      const a = Hh[ix * NZ + iz], b = Hh[(ix + 1) * NZ + iz], c = Hh[ix * NZ + iz + 1], d = Hh[(ix + 1) * NZ + iz + 1];
      return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
    };
    let sx = 0, sz = 0, sy = 0, sxx = 0, szz = 0, sxz = 0, sxy = 0, szy = 0, m = 0, top = -Infinity;
    for (let dx = -0.15; dx <= 0.151; dx += 0.05) for (let dz = -0.15; dz <= 0.151; dz += 0.05) {
      const py = hAt(x + dx, z + dz); m++; sx += dx; sz += dz; sy += py; sxx += dx * dx; szz += dz * dz; sxz += dx * dz; sxy += dx * py; szy += dz * py;
    }
    const mx = sx / m, mz = sz / m, my = sy / m, cxx = sxx / m - mx * mx, czz = szz / m - mz * mz, cxz = sxz / m - mx * mz, cxy = sxy / m - mx * my, czy = szy / m - mz * my;
    const det = cxx * czz - cxz * cxz, gx = det ? (cxy * czz - czy * cxz) / det : 0, gz = det ? (czy * cxx - cxy * cxz) / det : 0;
    const y0 = my - gx * mx - gz * mz;
    // highest floor point above the plane under the footprint, so no wheel starts inside a bump
    for (let dx = -0.15; dx <= 0.151; dx += 0.05) for (let dz = -0.15; dz <= 0.151; dz += 0.05) top = Math.max(top, hAt(x + dx, z + dz) - (y0 + gx * dx + gz * dz));
    const y = y0 + Math.min(0.03, Math.max(0, top)) + 0.004;
    const n = new THREE.Vector3(-gx, 1, -gz).normalize();
    const rot = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), n).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), h));
    const chassis = this.rw.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(x, y, z).setRotation(q2r(rot)).setCanSleep(false).setAngularDamping(0.05));
    const cols = [];
    for (const p of PARTS) cols.push(this._part(chassis, p));
    // payload: a box on the deck behind the lid (0 kg = off)
    this.payloadCol = this.rw.createCollider(R.ColliderDesc.cuboid(0.07, 0.03, 0.07).setTranslation(0.06, 0.18, 0.05).setMass(0.0001).setCollisionGroups(G_ROBOT).setSensor(true), chassis);
    const wheels = [];
    const r = SPEC.wheelR.v, hw = SPEC.wheelW.v / 2;
    const wq = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);   // cylinder axis y -> x
    for (const [side, sx] of [['L', -1], ['R', 1]]) for (const [end, sz] of [['F', -1], ['B', 1]]) {
      const local = new THREE.Vector3(sx * SPEC.track.v / 2, r, sz * SPEC.base.v / 2);
      const wp = local.clone().applyQuaternion(rot).add(new THREE.Vector3(x, y, z));
      const body = this.rw.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(wp.x, wp.y, wp.z).setRotation(q2r(rot)).setCanSleep(false).setAngularDamping(0.02));
      body.enableCcd?.(true);
      const col = this.rw.createCollider(
        R.ColliderDesc.roundCylinder(hw - 0.003, r - 0.003, 0.003).setRotation(q2r(wq)).setMass(WHEEL_MASS)
          .setFriction(this.floorMu).setFrictionCombineRule(R.CoefficientCombineRule.Min).setRestitution(0.05).setCollisionGroups(G_ROBOT), body);
      const jd = R.JointData.revolute({ x: local.x, y: local.y, z: local.z }, { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });
      const joint = this.rw.createImpulseJoint(jd, chassis, body, true);
      joint.setContactsEnabled?.(false);
      joint.configureMotorModel?.(R.MotorModel.ForceBased);   // the motor's damping is a torque per rad/s, not an acceleration
      wheels.push({ side, end, sx, body, col, joint, local, spin: 0 });
    }
    for (const c of cols) {
      c.setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS);
      c.setContactForceEventThreshold(12);
    }
    this.robot = { chassis, cols, wheels, handles: new Set([...cols.map(c => c.handle), ...wheels.map(w => w.col.handle)]) };
    this.duty = [0, 0];
    return this.robot;
  }
  _part(body, [name, shape, c, s, mass, , , rq]) {
    const d = shape === 'box' ? R.ColliderDesc.cuboid(s[0] / 2, s[1] / 2, s[2] / 2) : R.ColliderDesc.cylinder(s[1] / 2, s[0] / 2);
    d.setTranslation(c[0], c[1], c[2]).setMass(mass).setFriction(0.5).setRestitution(0.1).setCollisionGroups(G_ROBOT);
    if (rq) d.setRotation(q2r(rq));
    const col = this.rw.createCollider(d, body);
    col.name = name;
    return col;
  }
  _dropRobot() {
    for (const w of this.robot.wheels) { this.rw.removeImpulseJoint(w.joint, true); this.rw.removeRigidBody(w.body); }
    this.rw.removeRigidBody(this.robot.chassis);
    this.robot = null;
  }
  setPayload(kg) {
    if (!this.payloadCol) return;
    this.payloadCol.setSensor(kg <= 0);
    this.payloadCol.setMass(Math.max(0.0001, kg));
    this.payloadKg = kg;
  }
  mass() {
    if (!this.robot) return 0;
    return this.robot.chassis.mass() + this.robot.wheels.reduce((a, w) => a + w.body.mass(), 0);
  }

  // ------------------------------------------------------------------ one fixed step
  step() {
    const rb = this.robot;
    if (rb) {
      const ch = rb.chassis, rq = ch.rotation(), q = new THREE.Quaternion(rq.x, rq.y, rq.z, rq.w);
      const axle = new THREE.Vector3(1, 0, 0).applyQuaternion(q), cw = ch.angvel();
      const M = this.motor, r = SPEC.wheelR.v;
      ch.resetTorques(true);
      let sumT = 0;
      for (const w of rb.wheels) {
        const av = w.body.angvel();
        const rel = (av.x - cw.x) * axle.x + (av.y - cw.y) * axle.y + (av.z - cw.z) * axle.z;
        const wf = -rel;                                             // forward wheel speed, rad/s (see the file head)
        const duty = this.duty[w.sx < 0 ? 0 : 1];
        // DC motor: torque = stall * duty - (stall / w0) * speed. The back-EMF term is a strong damper on a light wheel
        // (dt * c / I = 7 with the 2.24 N m motors): added by hand each step it is unstable and the wheels spin up to
        // the solver's limit. So the joint's own velocity motor applies it, inside the solver (implicit): target speed
        // w0 * duty, damping c = stall / w0 gives the same line. Gearbox friction: a constant torque against the turn,
        // and below 1 rad/s part of the damping (smooth through zero; with 0.5 rad/s one step of the explicit torque turned
        // a free wheel backwards).
        const c = M.stall / M.w0, cf = M.fric / 1.0;
        const slow = Math.abs(wf) < 1.0, cd = c + (slow ? cf : 0);
        const target = M.w0 * duty * c / cd;                          // forward wheel speed the motor pulls to
        w.joint.configureMotorVelocity(-target, cd);                   // joint angle runs backwards to the wheel's forward turn
        w.body.resetTorques(true);
        if (!slow) {
          const f = Math.sign(wf) * M.fric;
          w.body.addTorque({ x: f * axle.x, y: f * axle.y, z: f * axle.z }, true);
          ch.addTorque({ x: -f * axle.x, y: -f * axle.y, z: -f * axle.z }, true);
        }
        const tf = M.stall * duty - c * wf - (slow ? cf * wf : Math.sign(wf) * M.fric);   // for the read-out
        w.torque = tf; w.speed = wf * r; w.spin = wf;
        sumT += Math.abs(tf);
      }
      this.torqueNow = sumT;
    }
    for (const o of this.objects) o.step?.(this.rw.timestep);
    this.rw.step(this.events);
    this.events.drainContactForceEvents(ev => {
      const a = ev.collider1(), b = ev.collider2(), hs = this.robot?.handles;
      if (!hs) return;
      const mine = hs.has(a) && !hs.has(b) ? a : hs.has(b) && !hs.has(a) ? b : null;
      if (mine == null) return;
      this.onBump(ev.totalForceMagnitude(), this.rw.getCollider(mine === a ? b : a));
    });
  }

  // ------------------------------------------------------------------ objects the visitor adds
  addBody(desc, colliders, extra = {}) {
    const body = this.rw.createRigidBody(desc);
    const cols = colliders.map(d => this.rw.createCollider(d.setCollisionGroups(G_WORLD), body));
    const o = { body, cols, ...extra };
    this.objects.add(o);
    return o;
  }
  remove(o) {
    if (!this.objects.has(o)) return;
    this.objects.delete(o);
    this.rw.removeRigidBody(o.body);
  }

  /** The first thing a ray meets (the robot's own parts are skipped unless withRobot). */
  ray(o, d, max = 30, withRobot = false) {
    const hit = this.rw.castRay(new R.Ray(o, d), max, true, undefined, withRobot ? undefined : G_SENSOR);
    if (!hit) return null;
    const t = hit.timeOfImpact ?? hit.toi;
    return { t, x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t, collider: hit.collider };
  }
}
