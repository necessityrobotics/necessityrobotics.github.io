// LOW 1 (Laptop On Wheels, version 1) as a solid, lit 3-D model, built like the simulator's LOW 0 (js/sim/look.js).
// The deck, the motor mounts and the camera holder are the owner's CAD shape (sim_assets/low1_chassis.bin). Every other part
// is a plain shape of the size measured from the photos of 10 Dec 2026 (data/hw/low1_parts.json, cad/build_low1.py).
// Rule of the site: nothing moves by itself. The model turns only under the visitor's hand, and a frame is drawn only
// when something changed.
import * as THREE from 'three';
import { rbox, studioEnv } from './sim/look.js';

const VIEWS = { angle: [-0.75, 0.32], side: [-Math.PI / 2, 0.06], front: [0, 0.08], back: [Math.PI, 0.2], top: [-0.4, 1.35] };

const tex = (w, h, draw) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };

function treadTex() {                                  // the tyre's tread: short black ribs across the running face
  const t = tex(512, 64, (g, w, h) => {
    g.fillStyle = '#121212'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#2a2a2a';
    for (let x = 0; x < w; x += 16) g.fillRect(x, 4, 7, h - 8);
  });
  t.wrapS = THREE.RepeatWrapping; return t;
}

function keysTex() {                                   // the laptop keyboard (seen from above), keys and the touchpad
  return tex(720, 520, (g, w, h) => {
    g.fillStyle = '#4b4f55'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#26282c';
    const kw = 40, kh = 34;
    for (let r = 0; r < 6; r++) for (let c = 0; c < 16; c++) g.fillRect(28 + c * (kw + 2), 30 + r * (kh + 3), kw - 2, kh - 2);
    g.fillStyle = '#55595f'; g.fillRect(250, 290, 220, 150);
  });
}

async function loadChassis(url) {
  const r = await fetch(url); if (!r.ok) throw new Error(r.status + ' ' + url);
  const b = await r.arrayBuffer();
  const n = new Int32Array(b, 0, 1)[0], P = new Int16Array(b, 4, n * 9), N = new Int8Array(b, 4 + n * 18, n * 9);
  const pos = new Float32Array(n * 9), nrm = new Float32Array(n * 9);
  for (let i = 0; i < n * 9; i++) { pos[i] = P[i] * 0.00005; nrm[i] = N[i] / 127; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.computeBoundingSphere();
  return g;
}

function build(spec, env) {
  const G = new THREE.Group();
  const M = (o) => new THREE.MeshStandardMaterial({ envMap: env, envMapIntensity: 0.8, ...o });
  const mats = {
    red: M({ color: 0x8e2a22, roughness: 0.55 }),
    ply: M({ color: 0x8e2a22, roughness: 0.68 }),
    motor: M({ color: 0x2a2c2f, roughness: 0.35, metalness: 0.7 }),
    brass: M({ color: 0xb59a5a, roughness: 0.3, metalness: 0.9 }),
    pcb: M({ color: 0x1f6b52, roughness: 0.55, metalness: 0.1 }),
    pcbdark: M({ color: 0x1c1d20, roughness: 0.5, metalness: 0.2 }),
    cam: M({ color: 0x2b2d30, roughness: 0.4, metalness: 0.6 }),
    laptop: M({ color: 0x5a5e64, roughness: 0.45, metalness: 0.3 }),
    lid: M({ color: 0x6c7076, roughness: 0.4, metalness: 0.35 }),
    bank: M({ color: 0xa6d39a, roughness: 0.6 }),
    cells: M({ color: 0x1f6fd0, roughness: 0.3 }),
  };
  const steel = M({ color: 0xc8cacc, roughness: 0.25, metalness: 0.9 });
  const black = M({ color: 0x141517, roughness: 0.5, metalness: 0.2 });
  const add = (geo, mat, x, y, z, parent = G) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; };
  const AX = { x: [0, 0, Math.PI / 2], y: [0, 0, 0], z: [Math.PI / 2, 0, 0] };

  const tread = treadTex();
  const tyreSide = M({ map: tread, roughness: 0.95 });
  const tyreWall = M({ color: 0x161616, roughness: 0.9 });
  const hubMat = M({ color: 0xf1efe9, roughness: 0.55 });
  for (const p of spec.parts) {
    const [x, y, z] = p.c;
    if (p.name === 'wheel') {                         // a black treaded tyre round a white dished hub with six spokes
      const w = new THREE.Group(); w.position.set(x, y, z); G.add(w);
      const r = p.d / 2, wd = p.l, sx = Math.sign(x);
      tread.repeat.set(1, 1);
      const side = new THREE.CylinderGeometry(r, r, wd, 72, 1, true); side.rotateZ(Math.PI / 2); w.add(new THREE.Mesh(side, tyreSide));
      for (const s of [-1, 1]) {
        const ring = new THREE.RingGeometry(r * 0.80, r, 72); ring.rotateY(s * Math.PI / 2);
        const m = new THREE.Mesh(ring, tyreWall); m.position.x = s * wd / 2; w.add(m);
      }
      const dish = new THREE.CylinderGeometry(r * 0.80, r * 0.80, wd * 0.9, 64, 1, true); dish.rotateZ(Math.PI / 2);
      w.add(new THREE.Mesh(dish, M({ color: 0xe9e6de, roughness: 0.6, side: THREE.DoubleSide })));
      const face = new THREE.CircleGeometry(r * 0.80, 64); face.rotateY(Math.PI / 2);
      const back = new THREE.Mesh(face, hubMat); back.position.x = -sx * wd * 0.3; if (sx < 0) back.rotation.y = Math.PI; w.add(back);
      for (let k = 0; k < 6; k++) {                    // spokes on the open, outer side
        const a = k * Math.PI / 3, sp = add(new THREE.BoxGeometry(wd * 0.55, 0.004, r * 0.72), hubMat, 0, 0, 0, w);
        sp.position.set(sx * wd * 0.0, Math.sin(a) * r * 0.40, Math.cos(a) * r * 0.40); sp.rotation.x = -a;
      }
      const hub = new THREE.CylinderGeometry(0.010, 0.010, wd * 0.7, 24); hub.rotateZ(Math.PI / 2); w.add(new THREE.Mesh(hub, hubMat));
      const hole = new THREE.CircleGeometry(0.0035, 16); hole.rotateY(sx * Math.PI / 2); const hm = new THREE.Mesh(hole, black); hm.position.x = sx * wd * 0.36; w.add(hm);
      continue;
    }
    const mat = mats[p.mat] || mats.laptop;
    let m;
    if (p.kind === 'cyl') {
      const g = new THREE.CylinderGeometry(p.d / 2, p.d / 2, p.l, p.d > 0.03 ? 48 : 16);
      m = add(g, mat, x, y, z); m.rotation.set(...AX[p.ax]);
    } else {
      const r = Math.min(0.004, Math.min(...p.s) / 3);
      m = add(rbox(p.s[0], p.s[1], p.s[2], r), mat, x, y, z); m.rotation.x = THREE.MathUtils.degToRad(p.rx || 0);
    }
    if (p.name === 'laptop base') {                   // the keyboard on top
      const k = add(new THREE.PlaneGeometry(p.s[0] * 0.96, p.s[2] * 0.94), M({ map: keysTex(), roughness: 0.6 }), x, y + p.s[1] / 2 + 0.0004, z);
      k.rotation.x = -Math.PI / 2;
    }
    if (p.name === 'OAK-D Lite') {                    // the three lenses on the front face
      for (const [dx, r] of [[-0.0375, 0.0045], [0.0375, 0.0045], [0, 0.0055]]) {
        const l = add(new THREE.CylinderGeometry(r, r, 0.002, 20), M({ color: 0x05070a, roughness: 0.05, metalness: 0.9 }), x + dx, y, z - p.s[2] / 2 - 0.001);
        l.rotation.x = Math.PI / 2;
      }
    }
    if (p.name === 'battery pack') {                  // yellow tape round the blue cells
      add(rbox(p.s[0] + 0.001, p.s[1] * 0.45, p.s[2] + 0.001, 0.002), M({ color: 0xd9c34e, roughness: 0.55, transparent: true, opacity: 0.9 }), x, y, z);
    }
  }
  // cables, as in the photos: the yellow network cable looped round the post, the camera's black cable
  const tube = (pts, r, c) => add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((q) => new THREE.Vector3(...q)), false, 'centripetal'), 96, r, 8), M({ color: c, roughness: 0.45 }), 0, 0, 0);
  const post = spec.parts.find((q) => q.name === 'camera post').c;
  tube([[post[0] - 0.10, 0.20, post[2] + 0.02], [post[0] - 0.06, 0.29, post[2] - 0.04], [post[0] + 0.02, 0.27, post[2] - 0.05], [post[0] + 0.05, 0.23, post[2] + 0.01],
    [post[0] - 0.02, 0.20, post[2] + 0.05], [-0.12, 0.17, 0.05], [-0.17, 0.13, -0.02], [-0.12, 0.10, -0.05]], 0.0028, 0xd8b52c);
  tube([[0.035, spec.camera_height, -0.10], [0.06, 0.32, -0.08], [0.06, 0.25, -0.07], [0.04, 0.20, -0.05], [0.03, 0.195, 0.0]], 0.0019, 0x1a1a1a);
  tube([[0.08, 0.195, 0.05], [0.15, 0.19, 0.10], [0.19, 0.15, 0.08], [0.20, 0.10, 0.05], [0.18, 0.06, 0.03]], 0.0017, 0xeeeeec);
  G.traverse((o) => { if (o.isMesh) { o.castShadow = !o.material.transparent; o.receiveShadow = true; } });
  return { group: G, chassisMat: mats.red };
}

/** Called by the small loader (js/low1.js) when the visitor comes near the model. */
export async function mount(el) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  } catch (e) { el.classList.add('is-off'); throw e; }
  const spec = await fetch(el.dataset.parts).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(0x000000, 0);
  const canvas = renderer.domElement; canvas.className = 'l1s-canvas'; el.prepend(canvas);

  const env = studioEnv(renderer);
  const scene = new THREE.Scene();
  const { group, chassisMat } = build(spec, env);
  scene.add(group);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(0.55, 64), new THREE.ShadowMaterial({ opacity: 0.55 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  scene.add(new THREE.HemisphereLight(0xfff6e8, 0x3a362f, 0.9));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.set(-0.6, 1.4, -0.8); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -0.5, right: 0.5, top: 0.5, bottom: -0.5, near: 0.1, far: 4 });
  sun.shadow.bias = -0.0004; scene.add(sun);
  const fill = new THREE.DirectionalLight(0xdde6ff, 0.6); fill.position.set(0.8, 0.6, 0.9); scene.add(fill);

  const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 20);
  const target = new THREE.Vector3(0, 0.19, 0.03);
  let [turn, tilt] = VIEWS.angle, dist = 1.25, queued = false;
  const draw = () => {
    queued = false;
    camera.position.set(target.x + dist * Math.cos(tilt) * Math.sin(turn), target.y + dist * Math.sin(tilt), target.z - dist * Math.cos(tilt) * Math.cos(turn));
    camera.lookAt(target);
    renderer.render(scene, camera);
  };
  const ask = () => { if (!queued) { queued = true; requestAnimationFrame(draw); } };
  loadChassis(new URL(el.dataset.chassis, location.href)).then((g) => {
    const m = new THREE.Mesh(g, chassisMat); m.material.side = THREE.DoubleSide; m.castShadow = true; m.receiveShadow = true; group.add(m); ask();
  }).catch((e) => console.warn('[low1] chassis shape', e));

  const size = () => {
    const w = Math.max(1, el.clientWidth), h = Math.max(1, el.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix(); draw();
  };
  new ResizeObserver(size).observe(el); size();

  const buttons = [...el.querySelectorAll('[data-view]')];
  const press = (n) => buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === n)));
  buttons.forEach((b) => b.addEventListener('click', () => { [turn, tilt] = VIEWS[b.dataset.view]; press(b.dataset.view); ask(); }));
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, t: turn, p: tilt }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    turn = drag.t + (e.clientX - drag.x) * 0.008;
    if (e.pointerType !== 'touch') tilt = Math.max(-0.05, Math.min(1.45, drag.p + (e.clientY - drag.y) * 0.006));
    press(''); ask();
  });
  const up = () => { drag = null; };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', (e) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); dist = Math.max(0.55, Math.min(2.2, dist * (1 + Math.sign(e.deltaY) * 0.08))); ask(); }, { passive: false });
  canvas.tabIndex = 0; canvas.setAttribute('aria-label', 'A 3-D model of LOW 1. Arrow keys turn it.');
  canvas.addEventListener('keydown', (e) => {
    const k = { ArrowLeft: [-0.15, 0], ArrowRight: [0.15, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1] }[e.key];
    if (!k) return; e.preventDefault(); turn += k[0]; tilt = Math.max(-0.05, Math.min(1.45, tilt + k[1])); press(''); ask();
  });
  const note = el.querySelector('.fd-arm3d-note'); if (note) note.hidden = true;
  el.dataset.ready = '1';
  window.__low1solid = { set(t, p) { turn = t; tilt = p; draw(); }, views: VIEWS };   // for tests
}
