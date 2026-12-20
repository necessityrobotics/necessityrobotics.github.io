// Home first screen + scroll scene (12-20, v2). Light: raw WebGL lines (no 3-D library), one 2-D canvas for the robot view.
// 1. LOW 1 as a big line model behind the centred text, swaying slowly.
// 2. Scroll: the text fades; the view circles behind LOW 1 and comes down behind its stereo camera (OAK-D Lite).
// 3. The two lenses open, each on its own eye (left and right, real rectified frames, real parallax).
//    They grow, slide together and fuse; where both eyes see, depth appears. The fused view is depth.
// 4. Scroll sweeps depth -> objects -> camera; the captions change (exact live sentences).
// Model frame (data/hw/low1_*.f32): millimetres, y up, -z forward, centred on the robot's box.
import { makePov } from './pov.js';
const root = document.documentElement;
const stage = document.getElementById('hero');
const pin = stage && stage.querySelector('.st-pin');
const wire = stage && stage.querySelector('.st-wire');
const pov = stage && stage.querySelector('.st-pov');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const gl = wire && !calm ? (wire.getContext('webgl', { antialias: true, alpha: true, premultipliedAlpha: false }) || null) : null;

if (stage && gl) {
  root.classList.add('st-on');
  start().catch((e) => { console.warn('[stage]', e); root.classList.remove('st-on'); });
} else root.classList.remove('st-on');                  // the head script switched it on early: no WebGL here, so back to the still

// The OAK-D Lite in the model (bought parts): box x -49.5..41.5, y 108.3..136.3, z -177.2..-159.6 mm.
const OAK = { x: -4, y: 122.3, face: -177.2, w: 91, h: 28 };
const BASE = 75;                                           // stereo baseline, mm (calibration: 75.1 mm)
const LENS_L = [OAK.x - BASE / 2, OAK.y, OAK.face], LENS_R = [OAK.x + BASE / 2, OAK.y, OAK.face];
const RIM = 6.2;                                           // lens rim radius drawn on the face, mm

function oakFace() {                                       // detail lines on the camera's front face
  const out = [], z = OAK.face - 0.2;
  const ring = (cx, cy, r, n = 56) => { for (let i = 0; i < n; i++) { const a = i / n * 2 * Math.PI, b = (i + 1) / n * 2 * Math.PI; out.push(cx + r * Math.cos(a), cy + r * Math.sin(a), z, cx + r * Math.cos(b), cy + r * Math.sin(b), z); } };
  // rounded face outline, 1.5 mm inside the box edge
  const hw = OAK.w / 2 - 1.5, hh = OAK.h / 2 - 1.5, rc = 4, pts = [];
  for (const [cx, cy, a0] of [[hw - rc, hh - rc, 0], [-hw + rc, hh - rc, 90], [-hw + rc, -hh + rc, 180], [hw - rc, -hh + rc, 270]])
    for (let i = 0; i <= 6; i++) { const a = (a0 + i * 15) * Math.PI / 180; pts.push([OAK.x + cx + rc * Math.cos(a), OAK.y + cy + rc * Math.sin(a)]); }
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; out.push(p[0], p[1], z, q[0], q[1], z); }
  for (const L of [LENS_L, LENS_R]) { ring(L[0], L[1], 3.2); ring(L[0], L[1], 4.7); ring(L[0], L[1], RIM); }
  ring(OAK.x, OAK.y, 2.6, 40); ring(OAK.x, OAK.y, 4.0, 40);  // the colour camera in the middle
  return new Float32Array(out);
}

async function start() {
  const get = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(u); return r.arrayBuffer(); });
  const [made, bought] = await Promise.all([get('data/hw/low1_made.f32'), get('data/hw/low1_bought.f32')]);

  // ---- WebGL: one shader, three line sets ----
  const vs = `attribute vec3 p; uniform mat4 m; uniform vec2 o; varying float d; void main(){ vec4 q = m * vec4(p, 1.0); d = q.w; gl_Position = q + vec4(o * q.w, 0.0, 0.0); }`;
  const fs = `precision mediump float; uniform vec4 c; uniform float near; varying float d; void main(){ float k = smoothstep(near, near * 4.0, d); gl_FragColor = vec4(c.rgb, c.a * k); }`;
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return o; };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(prog);
  gl.useProgram(prog);
  const aP = gl.getAttribLocation(prog, 'p'), uM = gl.getUniformLocation(prog, 'm'), uC = gl.getUniformLocation(prog, 'c'), uN = gl.getUniformLocation(prog, 'near'), uO = gl.getUniformLocation(prog, 'o');
  const buf = (ab) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, ab instanceof Float32Array ? ab : new Float32Array(ab), gl.STATIC_DRAW); return { b, n: ab.byteLength / 12 }; };
  const sets = [
    { ...buf(bought), c: [0.64, 0.64, 0.64, 0.85] },        // grey = bought parts
    { ...buf(made), c: [0.91, 0.88, 0.81, 1.0] },          // bone = our parts
    { ...buf(oakFace()), c: [0.91, 0.88, 0.81, 1.0], face: true },
  ];
  gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.DEPTH_TEST);
  gl.enableVertexAttribArray(aP);

  // ---- small helpers ----
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const nrm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const lerp = (a, b, t) => a + (b - a) * t;
  const lv = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
  const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  function mvp(eye, at, fovy, asp, near, far) {
    const z = nrm(sub(eye, at)), x = nrm(crs([0, 1, 0], z)), y = crs(z, x);
    const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    const P = [f / asp, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
    const V = [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1];
    const o = new Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += P[k * 4 + r] * V[c * 4 + k]; o[c * 4 + r] = s; }
    return o;
  }
  const project = (M, p) => {                              // model point -> canvas pixels
    const x = M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12], y = M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13];
    const w = M[3] * p[0] + M[7] * p[1] + M[11] * p[2] + M[15];
    return [(x / w + 1) / 2 * wire.width, (1 - y / w) / 2 * wire.height];
  };

  // ---- the robot view: one stacked video, 640 x 400 per band: [left eye; objects; depth; right eye] ----
  const BAND = { left: 0, objects: 1, depth: 2, right: 3 };
  const v = document.createElement('video');
  v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'auto';
  v.setAttribute('muted', ''); v.setAttribute('playsinline', '');
  const poster = new Image(); poster.src = 'img/home60/low1_pov_stack_poster.jpg';
  const loadVideo = () => { if (!v.src) { v.src = 'img/home60/low1_pov_stack.mp4'; v.load(); } };
  if (document.readyState === 'complete') setTimeout(loadVideo, 300); else addEventListener('load', () => setTimeout(loadVideo, 300));
  const drawGL = makePov(pov, v, poster);
  if (!drawGL) throw new Error('no WebGL for the robot view');

  const caps = [...stage.querySelectorAll('.st-cap')];
  const idEl = stage.querySelector('.st-id');
  const cue = stage.querySelector('.st-cue');
  let W = 1, H = 1, dpr = 1, last = -1, spin = 2.5, spinT = 0;   // spin starts at a front three-quarter view
  const SPIN = Math.PI * 2 / 28;
  let lens = null;                                         // lens centres and rim radius on screen, from the last wire frame

  function size() {
    dpr = Math.min(devicePixelRatio || 1, 2);
    W = pin.clientWidth; H = pin.clientHeight;
    for (const c of [wire, pov]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    last = -1;
  }
  new ResizeObserver(size).observe(pin);
  size();

  const progress = () => {
    const r = stage.getBoundingClientRect(), span = stage.offsetHeight - pin.clientHeight;
    return Math.min(1, Math.max(0, -r.top / Math.max(1, span)));
  };

  function drawWire(p, now) {
    const asp = W / H, fov = 0.62, tf = Math.tan(fov / 2);
    const R0 = (434 * 0.5 / tf) * (asp < 1 ? 1.05 / Math.max(asp, 0.5) : 1.3);
    // at the top the whole robot turns slowly (one turn in 28 s); once the visitor scrolls, the turn holds where it is
    const dt = Math.min(0.1, Math.max(0, (now - (spinT || now)) / 1000)); spinT = now;
    if (p <= 0.001) spin = (spin + dt * SPIN) % (Math.PI * 2);
    const a0 = spin;
    // the dive ends behind the robot (angle 0 = 2 pi): go there the short way from wherever the turn stopped
    const home = a0 > Math.PI ? Math.PI * 2 : 0;
    const C = [OAK.x, OAK.y, OAK.face + 8.8];
    // end pose: just behind the camera, looking ahead through it; the face fills 72 % (wide) to 90 % (tall) of the width
    const span = asp < 1 ? 0.9 : 0.72;
    const dEnd = OAK.w / span / (2 * tf * asp);
    const END = [OAK.x, OAK.y, OAK.face + dEnd], AHEAD = [OAK.x, OAK.y, OAK.face - 4000];
    // phase 1 (0.04-0.24): circle round to behind the robot, closer and higher
    const e1 = ss(0.04, 0.24, p);
    const ang = lerp(a0, home, e1), rad = lerp(R0, 760, e1), hgt = lerp(R0 * 0.36, 380, e1);
    let eye = [Math.sin(ang) * rad, hgt, Math.cos(ang) * rad];
    let at = lv([0, -30, 0], C, e1);
    // phase 2 (0.24-0.42): one smooth curve down over the laptop to behind the camera
    const e2 = ss(0.24, 0.42, p);
    if (e2 > 0) {
      const mid = [OAK.x, OAK.y + 90, OAK.face + dEnd + 260];
      const a = lv(eye, mid, e2), b = lv(mid, END, e2);
      eye = lv(a, b, e2);
      at = lv(C, AHEAD, ss(0.3, 0.42, p));
    }
    // phase 3 (0.42-0.62): keep pushing in towards the camera face, so the lenses grow with the model, locked to it
    const e3 = ss(0.42, 0.56, p);
    if (e3 > 0) eye = lv(eye, [OAK.x, OAK.y, OAK.face + dEnd * 0.4], e3);
    const near = lerp(40, 8, e2);
    const M = mvp(eye, at, fov, asp, near, 9000);
    const cL = project(M, LENS_L), cR = project(M, LENS_R), eR = project(M, [LENS_L[0] + RIM, LENS_L[1], LENS_L[2]]);
    lens = { L: cL, R: cR, r: Math.abs(eR[0] - cL[0]) };
    const fade = 1 - ss(0.5, 0.545, p);
    gl.viewport(0, 0, wire.width, wire.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    if (fade <= 0) return;
    const dim = lerp(0.8, 1, ss(0.02, 0.2, p)) * fade;    // a little dim behind the text, full once the text has gone
    const rest = lerp(1, 0.4, ss(0.24, 0.37, p));           // during the dive the robot steps back; the camera face leads
    gl.uniformMatrix4fv(uM, false, M);
    gl.uniform1f(uN, near);
    for (const s of sets) {
      gl.bindBuffer(gl.ARRAY_BUFFER, s.b);
      gl.vertexAttribPointer(aP, 3, gl.FLOAT, false, 0, 0);
      gl.uniform4f(uC, s.c[0], s.c[1], s.c[2], s.c[3] * dim * (s.face ? 1 : rest));
      // GL lines are 1 device pixel: on phones (2-3 px per point) draw a second pass 1 px over, so a line is ~1 point wide
      for (const o of (dpr >= 1.5 ? [[0, 0], [1, 1]] : [[0, 0]])) {
        gl.uniform2f(uO, 2 * o[0] / wire.width, 2 * o[1] / wire.height);
        gl.drawArrays(gl.LINES, 0, s.n);
      }
    }
  }

  function drawPov(p) {
    const t = Math.min(1, Math.max(0, (p - 0.42) / 0.24));   // 0.42-0.66: lenses, hold, doors
    pov.style.opacity = t > 0 ? '1' : '0';
    if (t <= 0 || !lens) { if (!v.paused) v.pause(); return; }
    if (v.paused && v.readyState >= 2) v.play().catch(() => {});
    const cw = pov.width, ch = pov.height, portrait = cw / ch < 1.1;
    let place;
    if (!portrait) { const s = Math.max(cw / 640, ch / 400); place = [(cw - 640 * s) / 2, (ch - 400 * s) / 2, 640 * s, 400 * s]; }
    else { const s = Math.max(cw / 640, ch * 0.5 / 400); place = [(cw - 640 * s) / 2, Math.round(ch * 0.16), 640 * s, 400 * s]; }
    // lens size: starts at the rim drawn on the camera face, ends when both lenses cover the whole screen
    const sep = Math.hypot(lens.R[0] - lens.L[0], lens.R[1] - lens.L[1]);
    const need = Math.hypot(cw, ch) + sep / 2;
    // each lens opens on the face (circle); the shader then turns it into its own half
    const small = lerp(lens.r, lens.r * 3.0, ss(0, 0.25, t));
    const rad = small;                                     // the shader changes the shape from here
    drawGL({ t, mode: 0, L: lens.L, R: lens.R, rad, rim: lens.r, open: ss(0, 0.12, t), w1: ss(0.7, 0.77, p), w2: ss(0.85, 0.91, p),
      dpr, place, band: portrait ? 0 : 1 });
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const r = stage.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) return;        // off screen: draw nothing
    const p = progress();
    if (p < 0.001 || p !== last || p < 0.62) drawWire(p, now);
    drawPov(p);
    if (p !== last) {
      const a = 1 - ss(0.0, 0.08, p);
      idEl.style.opacity = a.toFixed(3);
      idEl.style.transform = `translateY(${(-40 * (1 - a)).toFixed(1)}px)`;
      idEl.style.visibility = a < 0.02 ? 'hidden' : 'visible';
      if (cue) cue.style.opacity = (1 - ss(0, 0.04, p)).toFixed(3);
      // captions in page order: LOW 1 (two eyes) / nrs-edge (depth) / RF-DETR-Seg (objects) / numbers (camera)
      const on = [[0.45, 0.585], [0.6, 0.72], [0.76, 0.86], [0.88, 1.01]];
      caps.forEach((c, i) => c.classList.toggle('is-on', p >= on[i][0] && p < on[i][1]));
      last = p;
    }
  }
  requestAnimationFrame(frame);
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add('st-live')));
}
