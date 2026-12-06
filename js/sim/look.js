// LOW 0 simulator: how the robot looks. Built to the same sizes as its physics parts (physics.js PARTS), detailed after the
// photos of the real robot (img/robot/robot_close.jpg, robot_corridor.jpg): a dark grey laptop with a backlit keyboard
// facing the back, its screen showing the robot's own view (free floor green, obstacles red, a top-down fan), blue cells
// with yellow tape on a light green power bank, a yellow network cable and white USB cables, a red printed base on four
// red plywood wheels, the depth camera on a glass jar at the front.
import * as THREE from 'three';
import { SPEC } from './physics.js';

const tex = (w, h, draw) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };

/** A box with rounded edges (r metres), centred on the origin. */
export function rbox(w, h, d, r) {
  // the extrusion's bevel grows the outline by r on every side: draw the outline r smaller, so the box is exactly w x h x d
  r = Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4);
  const iw = w - 2 * r, ih = h - 2 * r, k = Math.min(iw, ih) * 0.2, x = iw / 2, y = ih / 2;
  const s = new THREE.Shape();
  s.moveTo(-x + k, -y); s.lineTo(x - k, -y); s.quadraticCurveTo(x, -y, x, -y + k); s.lineTo(x, y - k); s.quadraticCurveTo(x, y, x - k, y);
  s.lineTo(-x + k, y); s.quadraticCurveTo(-x, y, -x, y - k); s.lineTo(-x, -y + k); s.quadraticCurveTo(-x, -y, -x + k, -y);
  const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(1e-4, d - 2 * r), bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelSegments: 3, curveSegments: 3 });
  g.translate(0, 0, -(d - 2 * r) / 2);
  g.computeVertexNormals();
  return g;
}

/** A soft studio light for reflections on the robot (the splats are not lit by it). */
export function studioEnv(renderer) {
  const sc = new THREE.Scene();
  const room = new THREE.Mesh(new THREE.BoxGeometry(10, 6, 10), new THREE.MeshBasicMaterial({ color: 0x3a362f, side: THREE.BackSide }));
  sc.add(room);
  const panel = (c, x, y, z, w, h, ry = 0, rx = 0) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide })); m.position.set(x, y, z); m.rotation.set(rx, ry, 0); sc.add(m); };
  panel(0xfff4e2, 0, 2.9, 0, 5, 3, 0, Math.PI / 2);         // a big soft light above (office ceiling)
  panel(0xb9c4cc, -4.9, 1.2, 0, 4, 2, Math.PI / 2);        // a window to one side
  panel(0x6e675c, 0, -2.9, 0, 10, 10, 0, Math.PI / 2);      // the floor
  const pm = new THREE.PMREMGenerator(renderer);
  const env = pm.fromScene(sc, 0.03).texture;
  pm.dispose();
  return env;
}

function printedBump() {                       // the layer lines of a 3-D printed part, as a bump map
  return tex(64, 256, (g, w, h) => { for (let y = 0; y < h; y++) { const v = 128 + 60 * Math.sin(y * 1.7) + (Math.random() - 0.5) * 20; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(0, y, w, 1); } });
}
function plywoodSide() {                       // the edge of a painted plywood disc: plies under red paint
  const t = tex(512, 64, (g, w, h) => {
    g.fillStyle = '#9c2a22'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 7; i++) { g.fillStyle = i % 2 ? 'rgba(70,20,16,0.35)' : 'rgba(210,110,80,0.18)'; g.fillRect(0, (i / 7) * h, w, h / 7 - 1); }
    for (let k = 0; k < 400; k++) { g.fillStyle = `rgba(40,10,8,${Math.random() * 0.25})`; g.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 8, 1); }
  });
  t.wrapS = THREE.RepeatWrapping; return t;
}
function keyboardDeck() {                      // keys with white backlit legends; the touchpad toward the back edge
  const W = 1024, H = 737;
  const legends = [];
  const color = tex(W, H, (g) => {
    g.fillStyle = '#3e4146'; g.fillRect(0, 0, W, H);
    const kx0 = 70, ky0 = 40, kw = 52, kh = 46, gap = 8;
    const rows = [15, 14, 14, 13, 12, 9];
    rows.forEach((n, r) => {
      const y = ky0 + r * (kh + gap) * (r === 0 ? 1 : 1) + (r ? 10 : 0), span = 15 * (kw + gap) - gap, w = (span - (n - 1) * gap) / n;
      for (let i = 0; i < n; i++) {
        const x = kx0 + i * (w + gap), ww = r === 5 && i === 4 ? w * 3 : w;
        if (r === 5 && i > 4 && i < 7) continue;
        g.fillStyle = '#1b1d20'; g.beginPath(); g.roundRect(x, y, ww, r === 0 ? kh * 0.6 : kh, 6); g.fill();
        legends.push([x + ww / 2, y + (r === 0 ? kh * 0.3 : kh / 2)]);
      }
    });
    // number pad
    for (let r = 1; r < 6; r++) for (let i = 0; i < 4; i++) { const x = 70 + 15 * 60 + 10 + i * 0, y = 0; void x; void y; }
    g.fillStyle = '#35383c'; g.beginPath(); g.roundRect(W / 2 - 210, 430, 420, 250, 14); g.fill();      // touchpad
    g.strokeStyle = '#4a4e53'; g.lineWidth = 3; g.stroke();
    g.fillStyle = '#d9d9d9'; g.fillRect(W - 220, 640, 70, 50); g.fillStyle = '#3c6e3a'; g.fillRect(W - 140, 640, 50, 50);          // the two stickers
  });
  const glow = tex(W, H, (g) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#e8f1ff';
    for (const [x, y] of legends) { g.fillRect(x - 8, y - 8, 5, 14); g.fillRect(x - 3, y - 2, 12, 4); }
    g.globalAlpha = 0.18; g.fillStyle = '#b8d4ff'; g.fillRect(60, 30, 910, 370);
  });
  return { color, glow };
}

function plywoodFace() {                       // a painted plywood disc face: red paint, the grain under it, worn rim, screw holes
  return tex(256, 256, (g, w, h) => {
    g.fillStyle = '#9e2a22'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) {                                     // grain: long faint streaks, all one way
      const y = Math.random() * h; g.strokeStyle = `rgba(${Math.random() < 0.5 ? '60,14,10' : '190,80,60'},${0.05 + Math.random() * 0.08})`;
      g.lineWidth = 1 + Math.random() * 2; g.beginPath(); g.moveTo(0, y); g.bezierCurveTo(w / 3, y + (Math.random() - 0.5) * 8, 2 * w / 3, y + (Math.random() - 0.5) * 8, w, y + (Math.random() - 0.5) * 6); g.stroke();
    }
    const rim = g.createRadialGradient(w / 2, h / 2, w * 0.40, w / 2, h / 2, w * 0.5);  // the rim is worn: paint thin, wood shows
    rim.addColorStop(0, 'rgba(0,0,0,0)'); rim.addColorStop(0.75, 'rgba(120,60,40,0.18)'); rim.addColorStop(1, 'rgba(170,110,80,0.45)');
    g.fillStyle = rim; g.fillRect(0, 0, w, h);
    for (let k = 0; k < 30; k++) { g.fillStyle = `rgba(30,8,6,${Math.random() * 0.2})`; const a = Math.random() * 6.28, r = Math.random() * w * 0.45; g.fillRect(w / 2 + Math.cos(a) * r, h / 2 + Math.sin(a) * r, 1 + Math.random() * 3, 1); }
    for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + Math.PI / 4, x = w / 2 + Math.cos(a) * w * 0.2, y = h / 2 + Math.sin(a) * h * 0.2; g.fillStyle = '#2a0c08'; g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill(); }
  });
}
function lidGrain() {                          // the laptop's lid and base: a fine matte texture, as a bump map
  return tex(256, 256, (g, w, h) => { const d = g.createImageData(w, h); for (let i = 0; i < d.data.length; i += 4) { const v = 120 + Math.random() * 30; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; } g.putImageData(d, 0, 0); });
}

/** The printed chassis from the owner's design file (cad/make_chassis_bin.py), in the robot frame, metres. */
async function loadChassis(url) {
  const r = await fetch(url); if (!r.ok) throw new Error(r.status + " " + url);
  const b = await r.arrayBuffer();
  const n = new Int32Array(b, 0, 1)[0], P = new Int16Array(b, 4, n * 9), N = new Int8Array(b, 4 + n * 18, n * 9);
  const pos = new Float32Array(n * 9), nrm = new Float32Array(n * 9);
  for (let i = 0; i < n * 9; i++) { pos[i] = P[i] * 0.00005; nrm[i] = N[i] / 127; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.computeBoundingSphere();
  return g;
}

export function buildLow0(renderer) {
  const G = new THREE.Group();
  const env = studioEnv(renderer);
  // printed PLA: a satin red; the plywood: the same red paint, a little rougher
  const red = new THREE.MeshStandardMaterial({ color: 0xa3281f, roughness: 0.5, metalness: 0 });
  const redPly = new THREE.MeshStandardMaterial({ color: 0xa3281f, roughness: 0.62, metalness: 0, bumpMap: printedBump(), bumpScale: 0.3 });
  const grain = lidGrain(); grain.wrapS = grain.wrapT = THREE.RepeatWrapping; grain.repeat.set(6, 6);
  const laptop = new THREE.MeshStandardMaterial({ color: 0x5a5e64, roughness: 0.48, metalness: 0.25, bumpMap: grain, bumpScale: 0.15 });
  const lidMat = new THREE.MeshStandardMaterial({ color: 0x3e4247, roughness: 0.42, metalness: 0.3, bumpMap: grain, bumpScale: 0.12 });
  const black = new THREE.MeshStandardMaterial({ color: 0x141517, roughness: 0.5, metalness: 0.2 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x1b1b1c, roughness: 0.9 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xc8cacc, roughness: 0.25, metalness: 0.9 });
  const brass = new THREE.MeshStandardMaterial({ color: 0xb59a5a, roughness: 0.3, metalness: 0.9 });
  const add = (geo, mat, x, y, z, parent = G) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; };

  // the printed base: boxes of its size until the design file's own shape has loaded
  const stand = [add(rbox(0.125, 0.058, 0.125, 0.006), red, 0, 0.0450, 0.0035), add(rbox(0.125, 0.005, 0.0695, 0.002), red, 0, 0.0781, -0.0938)];
  loadChassis(new URL('../../sim_assets/low0_chassis.bin', import.meta.url)).then(g => {
    const m = new THREE.Mesh(g, red); m.castShadow = true; m.receiveShadow = true; G.add(m);
    for (const s of stand) s.removeFromParent();
  }).catch(e => console.warn('[sim] chassis shape', e));
  // the motor shafts' couplings between base and wheels
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const c = add(new THREE.CylinderGeometry(0.003, 0.003, 0.016, 12), steel, sx * 0.069, SPEC.wheelR.v, sz * SPEC.base.v / 2); c.rotation.z = Math.PI / 2;
  }
  // the electronics under the deck: the motor board (green, with chips and pin headers) and the driver (black) with its wires
  const pcb = new THREE.MeshStandardMaterial({ color: 0x1f6b52, roughness: 0.55, metalness: 0.1 });
  add(new THREE.BoxGeometry(0.068, 0.0016, 0.053), pcb, -0.025, 0.0815, 0.0215);
  add(new THREE.BoxGeometry(0.012, 0.0018, 0.012), black, -0.030, 0.0832, 0.020);
  for (let i = 0; i < 12; i++) add(new THREE.BoxGeometry(0.0012, 0.006, 0.0012), steel, -0.052 + i * 0.0026, 0.0853, 0.044);
  add(new THREE.BoxGeometry(0.043, 0.020, 0.043), black, 0.030, 0.0907, -0.0185);
  add(new THREE.BoxGeometry(0.030, 0.008, 0.012), new THREE.MeshStandardMaterial({ color: 0x2a6fb0, roughness: 0.5 }), 0.030, 0.1047, -0.0185);   // terminal block
  for (const [x, z] of [[-0.045, -0.0465], [0.045, -0.0465], [-0.045, 0.0535], [0.045, 0.0535]]) add(new THREE.CylinderGeometry(0.003, 0.003, 0.040, 8), brass, x, 0.1007, z);
  // the deck: red plywood
  add(rbox(0.160, 0.004, 0.125, 0.0015), redPly, 0, 0.1227, 0.0035);

  // the laptop: base with rubber feet and ports, the deck with keys facing the back, the lid leaning 10 degrees forward
  add(rbox(0.360, 0.022, 0.259, 0.008), laptop, 0, 0.1367, 0.0685);
  for (const sx of [-1, 1]) add(rbox(0.30, 0.003, 0.008, 0.0014), rubber, 0, 0.1262, 0.0685 + sx * 0.105);
  for (const sx of [-1, 1]) for (let k = 0; k < 3; k++) add(new THREE.BoxGeometry(0.002, 0.0055, k === 1 ? 0.009 : 0.0125), black, sx * 0.1801, 0.1355, 0.02 + k * 0.03);
  const { color: kc, glow: kg } = keyboardDeck();
  const deck = add(new THREE.PlaneGeometry(0.352, 0.252), new THREE.MeshStandardMaterial({ map: kc, emissiveMap: kg, emissive: 0xffffff, emissiveIntensity: 0.9, roughness: 0.55, metalness: 0.2 }), 0, 0.1479, 0.0685);
  deck.rotation.x = -Math.PI / 2;
  const lidQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -10 * Math.PI / 180);
  const lid = new THREE.Group(); lid.position.set(0, 0.2700, -0.0783); lid.quaternion.copy(lidQ); G.add(lid);
  add(rbox(0.360, 0.245, 0.008, 0.004), lidMat, 0, 0, 0, lid);
  add(new THREE.PlaneGeometry(0.354, 0.239), black, 0, 0, 0.0041, lid);                                       // the black bezel
  const screenCanvas = document.createElement('canvas'); screenCanvas.width = 640; screenCanvas.height = 360;
  const screenTex = new THREE.CanvasTexture(screenCanvas); screenTex.colorSpace = THREE.SRGBColorSpace;
  add(new THREE.PlaneGeometry(0.344, 0.1935), new THREE.MeshBasicMaterial({ map: screenTex, toneMapped: false }), 0, 0.006, 0.0043, lid);
  // the screen's glass: a faint reflection of the room on top of the picture
  add(new THREE.PlaneGeometry(0.344, 0.1935), new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 0.08, metalness: 1, transparent: true, opacity: 0.16, depthWrite: false }), 0, 0.006, 0.0046, lid);
  add(new THREE.CircleGeometry(0.0018, 12), new THREE.MeshStandardMaterial({ color: 0x0a0c10, roughness: 0.1, metalness: 0.8 }), 0, 0.1125, 0.0043, lid);   // webcam
  add(new THREE.CylinderGeometry(0.0045, 0.0045, 0.30, 16), lidMat, 0, -0.1225, -0.001, lid).rotation.z = Math.PI / 2; // hinge

  // the power bank and the four cells (blue wraps, yellow tape, red and black leads), taped on the keyboard's left half
  add(rbox(0.055, 0.015, 0.095, 0.005), new THREE.MeshStandardMaterial({ color: 0xa6c98c, roughness: 0.65 }), -0.080, 0.1555, 0.009);
  const cellMat = new THREE.MeshStandardMaterial({ color: 0x1f5fb0, roughness: 0.3, metalness: 0.05 }), tape = new THREE.MeshStandardMaterial({ color: 0xd9c34e, roughness: 0.55, transparent: true, opacity: 0.92 });
  for (const i of [-1, 1]) for (const j of [-1, 1]) {
    const x = -0.080 + i * 0.0098, z = 0.009 + j * 0.0098;
    add(new THREE.CylinderGeometry(0.0093, 0.0093, 0.065, 24), cellMat, x, 0.1955, z);
    add(new THREE.CylinderGeometry(0.0096, 0.0096, 0.016, 24), tape, x, 0.1955, z);
    add(new THREE.CylinderGeometry(0.0072, 0.0072, 0.0012, 16), steel, x, 0.2286, z);                         // the cap
  }
  add(new THREE.BoxGeometry(0.030, 0.0005, 0.006), steel, -0.080, 0.2295, 0.009);                               // nickel strip

  // the jar (glass) with its cap, and the depth camera on it
  add(new THREE.CylinderGeometry(0.030, 0.030, 0.098, 40, 1, true), new THREE.MeshStandardMaterial({ color: 0xdfe8ee, roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.14, envMapIntensity: 0.5, side: THREE.DoubleSide, depthWrite: false }), -0.035, 0.1297, -0.0965);
  add(new THREE.CylinderGeometry(0.0302, 0.0302, 0.004, 40), new THREE.MeshStandardMaterial({ color: 0xdfe8ee, roughness: 0.1, transparent: true, opacity: 0.2, depthWrite: false }), -0.035, 0.0828, -0.0965);
  add(new THREE.CylinderGeometry(0.031, 0.031, 0.012, 40), new THREE.MeshStandardMaterial({ color: 0xb8915e, roughness: 0.55 }), -0.035, 0.1848, -0.0965);
  const camBody = new THREE.MeshStandardMaterial({ color: 0x2b2d30, roughness: 0.4, metalness: 0.6 });
  add(rbox(0.091, 0.028, 0.0175, 0.004), camBody, -0.010, 0.2047, -0.0806);
  const glass = new THREE.MeshStandardMaterial({ color: 0x05070a, roughness: 0.05, metalness: 0.9 });
  for (const [dx, r] of [[-0.0375, 0.0045], [0.0375, 0.0045], [0, 0.0055]]) {
    const l = add(new THREE.CylinderGeometry(r, r, 0.002, 20), glass, -0.010 + dx, 0.2047, -0.0896); l.rotation.x = Math.PI / 2;
    add(new THREE.TorusGeometry(r + 0.0008, 0.0007, 6, 24), steel, -0.010 + dx, 0.2047, -0.0899);
  }

  // cables (they hang: each passes its points with a soft curve): the yellow network cable round the keyboard and down
  // to the base, white USB cables out over the sides, the camera's black cable, the cells' red and black leads
  const tube = (pts, r, c, rough = 0.45) => { const m = add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), false, 'centripetal'), 96, r, 8), new THREE.MeshStandardMaterial({ color: c, roughness: rough }), 0, 0, 0); m.castShadow = true; return m; };
  tube([[0.17, 0.151, -0.05], [0.13, 0.152, 0.16], [-0.05, 0.152, 0.19], [-0.17, 0.151, 0.12], [-0.172, 0.152, -0.04], [-0.10, 0.151, -0.058], [0.06, 0.153, -0.062], [0.176, 0.135, -0.05], [0.12, 0.10, -0.035], [0.03, 0.092, -0.02]], 0.0028, 0xd8b52c);
  tube([[-0.06, 0.158, 0.05], [0.0, 0.160, 0.12], [0.11, 0.152, 0.16], [0.183, 0.14, 0.17], [0.205, 0.09, 0.165], [0.212, 0.05, 0.13], [0.205, 0.035, 0.09]], 0.0019, 0xeeeeec);
  tube([[-0.055, 0.205, -0.0806], [-0.10, 0.20, -0.075], [-0.16, 0.17, -0.07], [-0.181, 0.142, -0.04]], 0.0019, 0x1a1a1a);
  tube([[-0.07, 0.165, -0.02], [-0.02, 0.17, 0.05], [0.05, 0.16, 0.10], [0.183, 0.142, 0.06], [0.20, 0.09, 0.07], [0.205, 0.04, 0.05]], 0.0017, 0xeeeeec);
  tube([[-0.0702, 0.229, 0.019], [-0.06, 0.22, 0.04], [-0.04, 0.17, 0.06], [0.0, 0.153, 0.04], [0.02, 0.152, -0.01], [0.03, 0.135, -0.07], [0.03, 0.11, -0.03]], 0.0012, 0xb3261e);
  tube([[-0.0898, 0.229, -0.0008], [-0.10, 0.21, 0.03], [-0.07, 0.16, 0.07], [-0.02, 0.152, 0.07], [0.01, 0.152, 0.0], [0.035, 0.13, -0.07], [0.035, 0.11, -0.03]], 0.0012, 0x1a1a1a);

  G.traverse(o => { if (o.isMesh) { o.castShadow = !o.material.transparent; o.receiveShadow = true; if (o.material.isMeshStandardMaterial) { o.material.envMap = env; o.material.envMapIntensity = 0.85; } } });

  // the wheels, as their own objects (they follow the wheel bodies): painted plywood, chamfered rims, a coupling hub
  const face = plywoodFace();
  const ply = new THREE.MeshStandardMaterial({ map: plywoodSide(), roughness: 0.6, envMap: env, envMapIntensity: 0.6 });
  const plyFace = new THREE.MeshStandardMaterial({ map: face, roughness: 0.55, envMap: env, envMapIntensity: 0.6 });
  const plyRim = new THREE.MeshStandardMaterial({ color: 0xa8573e, roughness: 0.7, envMap: env, envMapIntensity: 0.5 });
  const hubMat = steel.clone(); hubMat.envMap = env;
  const wheels = [];
  const r = SPEC.wheelR.v, wd = SPEC.wheelW.v, ch = 0.0018;
  const sideG = new THREE.CylinderGeometry(r, r, wd - 2 * ch, 64, 1, true); sideG.rotateZ(Math.PI / 2);
  const rimG = new THREE.CylinderGeometry(r - ch, r, ch, 64, 1, true); rimG.rotateZ(Math.PI / 2);
  const faceG = new THREE.CircleGeometry(r - ch, 64); faceG.rotateY(Math.PI / 2);
  for (let i = 0; i < 4; i++) {
    const w = new THREE.Group();
    w.add(new THREE.Mesh(sideG, ply));
    for (const s of [-1, 1]) {
      const rm = new THREE.Mesh(rimG, plyRim); rm.position.x = s * (wd / 2 - ch / 2); if (s > 0) rm.rotation.z = Math.PI; w.add(rm);
      const f = new THREE.Mesh(faceG, plyFace); f.position.x = s * wd / 2; if (s < 0) f.rotation.y = Math.PI; w.add(f);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.005, 24), hubMat); hub.rotation.z = Math.PI / 2; hub.position.x = s * (wd / 2 + 0.0025); w.add(hub);
      for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + Math.PI / 4; const sc = new THREE.Mesh(new THREE.CylinderGeometry(0.0018, 0.0018, 0.002, 8), black); sc.rotation.z = Math.PI / 2; sc.position.set(s * (wd / 2 + 0.0055), Math.cos(a) * 0.0075, Math.sin(a) * 0.0075); w.add(sc); }
    }
    w.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    wheels.push(w);
  }

  // the robot's own screen: what its program shows (drawn from the simulated camera frame)
  const sg = screenCanvas.getContext('2d');
  function drawScreen(frame, status, cols, rows, stop) {
    const W = 640, H = 360;
    sg.fillStyle = '#101214'; sg.fillRect(0, 0, W, H);
    sg.fillStyle = '#25a244'; sg.fillRect(8, 8, W - 16, 30);
    sg.fillStyle = '#0b0d0e'; sg.font = 'bold 16px system-ui, sans-serif'; sg.fillText(status.slice(0, 54), 16, 29);
    sg.fillStyle = '#c62828'; sg.fillRect(W - 90, 12, 74, 22); sg.fillStyle = '#fff'; sg.font = 'bold 13px system-ui'; sg.fillText('P = PAUSE', W - 84, 28);
    if (!frame) { screenTex.needsUpdate = true; return; }
    // left: the camera picture, coloured free floor / obstacle
    const x0 = 10, y0 = 48, w = 300, h = 300 * 0.79, cw = w / cols, ch = h / rows;
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const c = frame.cls[j * cols + i];
      sg.fillStyle = c === 1 ? '#2fbf4f' : c === 2 ? '#e53935' : c === 3 ? '#5a5f63' : '#1c1f22';
      sg.fillRect(x0 + i * cw, y0 + j * ch, cw + 0.6, ch + 0.6);
    }
    // right: the top-down fan, free green, obstacle points red, the robot at the bottom
    const cx = 480, cy = 340, s = 70;
    sg.fillStyle = '#0c0e10'; sg.fillRect(322, 48, 308, 300);
    sg.fillStyle = 'rgba(47,191,79,0.85)'; sg.beginPath(); sg.moveTo(cx, cy);
    const R = 4 * s;
    sg.arc(cx, cy, R, -Math.PI / 2 - 36.5 * Math.PI / 180, -Math.PI / 2 + 36.5 * Math.PI / 180); sg.closePath(); sg.fill();
    sg.fillStyle = '#e53935';
    for (const p of frame.pts) { const px = cx - p.l * s, py = cy - p.a * s; if (py > 50) sg.fillRect(px - 3, py - 3, 6, 6); }
    sg.strokeStyle = 'rgba(255,255,255,0.8)'; sg.lineWidth = 2; sg.beginPath(); sg.arc(cx, cy, (stop + 0.09) * s, -Math.PI / 2 - 0.64, -Math.PI / 2 + 0.64); sg.stroke();
    sg.fillStyle = '#fff'; sg.fillRect(cx - 2, cy - 40, 4, 40);
    screenTex.needsUpdate = true;
  }
  return { group: G, wheels, drawScreen, env };
}

// ------------------------------------------------------------------ the things a visitor puts down
const ENV = { t: null };
const std = (o) => new THREE.MeshStandardMaterial({ roughness: 0.7, metalness: 0, envMap: ENV.t, envMapIntensity: 0.6, ...o });
export function setPropEnv(env) { ENV.t = env; }

/** A brown cardboard box with tape across the top flaps. */
export function cardboardBox(s) {
  const side = tex(256, 256, (g, w, h) => {
    g.fillStyle = '#b08a5a'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 1500; i++) { g.fillStyle = `rgba(80,55,30,${Math.random() * 0.12})`; g.fillRect(Math.random() * w, Math.random() * h, 1, 2 + Math.random() * 6); }
    g.strokeStyle = 'rgba(70,45,20,0.35)'; g.lineWidth = 2; g.strokeRect(3, 3, w - 6, h - 6);
  });
  const top = tex(256, 256, (g, w, h) => {
    g.fillStyle = '#b08a5a'; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(60,40,20,0.5)'; g.fillRect(0, h / 2 - 1, w, 2);
    g.fillStyle = 'rgba(205,180,130,0.85)'; g.fillRect(0, h / 2 - 22, w, 44);
  });
  const ms = std({ map: side, roughness: 0.9 }), mt = std({ map: top, roughness: 0.85 });
  const m = new THREE.Mesh(rbox(s[0], s[1], s[2], 0.004), ms);
  const lid = new THREE.Mesh(new THREE.PlaneGeometry(s[0] - 0.006, s[2] - 0.006), mt);
  lid.position.y = s[1] / 2 + 0.0006; lid.rotation.x = -Math.PI / 2; m.add(lid);
  return m;
}
/** A heavy wooden crate: planks and a frame. */
export function woodCrate(s) {
  const planks = tex(256, 256, (g, w, h) => {
    g.fillStyle = '#7a5a3a'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 4; i++) { g.fillStyle = i % 2 ? '#856342' : '#6f5134'; g.fillRect(0, i * h / 4 + 2, w, h / 4 - 4); }
    for (let i = 0; i < 300; i++) { g.strokeStyle = `rgba(40,25,10,${Math.random() * 0.25})`; g.beginPath(); const y = Math.random() * h; g.moveTo(0, y); g.bezierCurveTo(w / 3, y + 3, 2 * w / 3, y - 3, w, y); g.stroke(); }
    g.strokeStyle = '#4a3520'; g.lineWidth = 18; g.strokeRect(9, 9, w - 18, h - 18);
  });
  return new THREE.Mesh(rbox(s[0], s[1], s[2], 0.006), std({ map: planks, roughness: 0.85 }));
}
/** A football: white with dark panels. */
export function football(r) {
  const t = tex(512, 256, (g, w, h) => {
    g.fillStyle = '#f2efe8'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#1d1d1f';
    for (let i = 0; i < 12; i++) { const x = (i % 6) * w / 6 + (i < 6 ? 0 : w / 12), y = i < 6 ? h * 0.3 : h * 0.72; g.beginPath(); for (let k = 0; k < 5; k++) { const a = k * 2 * Math.PI / 5 - Math.PI / 2; g.lineTo(x + Math.cos(a) * 22, y + Math.sin(a) * 18); } g.fill(); }
    g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 1.5; for (let i = 0; i < 6; i++) { g.beginPath(); g.moveTo(i * w / 6, 0); g.lineTo(i * w / 6 + w / 12, h); g.stroke(); }
  });
  return new THREE.Mesh(new THREE.SphereGeometry(r, 32, 20), std({ map: t, roughness: 0.45 }));
}
/** A traffic cone: muted clay red with a reflective white band, on a square base. */
export function trafficCone() {
  const g = new THREE.Group();
  const body = std({ color: 0xc4573a, roughness: 0.55 }), band = std({ color: 0xf0eee8, roughness: 0.3, metalness: 0.1 });
  const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.10, 0.28, 32, 1, true), body); cone.position.y = 0.0; g.add(cone);
  const b = new THREE.Mesh(new THREE.CylinderGeometry(0.047, 0.066, 0.06, 32, 1, true), band); b.position.y = 0.02; g.add(b);
  const foot = new THREE.Mesh(rbox(0.23, 0.02, 0.23, 0.006), std({ color: 0x2a2a2a, roughness: 0.8 })); foot.position.y = -0.14; g.add(foot);
  return g;
}
/** A walking person (a plain grey figure: legs and arms swing with the walk). */
export function walker() {
  const g = new THREE.Group(), cloth = std({ color: 0x5d6672, roughness: 0.9 }), skin = std({ color: 0xa07c62, roughness: 0.7 }), shoe = std({ color: 0x1f1f20 });
  const limb = (len, r, mat) => { const p = new THREE.Group(); const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len - 2 * r, 4, 12), mat); m.position.y = -len / 2; p.add(m); return p; };
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 0.36, 4, 16), cloth); torso.scale.set(1, 1, 0.62); torso.position.y = 0.22; g.add(torso);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.105, 20, 14), skin); head.position.y = 0.66; g.add(head);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.108, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2.2), std({ color: 0x1b1714 })); hair.position.y = 0.67; g.add(hair);
  const legs = [], arms = [];
  for (const s of [-1, 1]) {
    const leg = limb(0.84, 0.065, cloth); leg.position.set(s * 0.085, 0.0, 0); g.add(leg); legs.push(leg);
    const f = new THREE.Mesh(rbox(0.09, 0.06, 0.24, 0.02), shoe); f.position.set(0, -0.83, -0.04); leg.add(f);
    const arm = limb(0.62, 0.045, cloth); arm.position.set(s * 0.21, 0.48, 0); g.add(arm); arms.push(arm);
  }
  g.position.y = 0;                                    // the group origin is the hip; main.js lifts it 0.85 m above the floor
  g.userData.walk = (phase, k) => { const a = Math.sin(phase) * 0.45 * k; legs[0].rotation.x = a; legs[1].rotation.x = -a; arms[0].rotation.x = -a * 0.8; arms[1].rotation.x = a * 0.8; };
  return g;
}
