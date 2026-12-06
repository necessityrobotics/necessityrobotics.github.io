// The 3-D view of the three live-test maps (loaded by fund_live3d.js on the visitor's click). One renderer, one scene,
// one Spark renderer; each map is one SplatMesh in the same map frame (same walk, same poses), so a switch keeps the
// camera where it is. The camera starts on the walk's own path; the slider moves it along the path; drag to look around.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { SparkRenderer, SplatMesh } from '@sparkjsdev/spark';
import { asset } from './config.js';
import { touchPad } from './touchpad.js';

const MAP_ID = 'office_20261128';
const folder = (k) => 'live_' + k;
const F_CV = new THREE.Matrix4().makeScale(1, -1, -1);          // OpenCV camera axes -> three.js camera axes

export async function mount(frame, first, { say, slider }) {
  const view = await (await fetch(asset(MAP_ID, 'view.json', folder(first)))).json();
  const canvas = document.createElement('canvas');
  canvas.className = 'fd-l3-canvas';
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', '3-D map of the office. Drag to look around. Use the slider to move along the walk.');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const camera = new THREE.PerspectiveCamera(50, 16 / 10, 0.03, 300);
  const spark = new SparkRenderer({ renderer, enableLod: false });
  scene.add(spark);
  const world = new THREE.Group();
  world.quaternion.setFromUnitVectors(new THREE.Vector3(...(view.up || [0, -1, 0])).normalize(), new THREE.Vector3(0, 1, 0));
  world.updateMatrixWorld(true);
  scene.add(world);

  const fovy = 2 * Math.atan(view.h / 2 / view.fx) * 180 / Math.PI;
  function pose(i) {
    const M = view.poses[i];
    const T = new THREE.Matrix4().set(M[0], M[1], M[2], M[3], M[4], M[5], M[6], M[7], M[8], M[9], M[10], M[11], 0, 0, 0, 1);
    const W = world.matrixWorld.clone().multiply(T).multiply(F_CV);
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    W.decompose(p, q, s);
    return { p, q };
  }
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.rotateSpeed = 0.5;
  // the view stays on the walk's path (owner 12-07): it turns in place around a point just ahead; no pan;
  // no zoom: no wheel, no pinch, no zoom buttons
  controls.enablePan = false;
  controls.enableZoom = false;
  controls.minDistance = 0.01;
  controls.maxDistance = 0.05;
  function goTo(i) {
    const { p, q } = pose(i);
    camera.position.copy(p);
    camera.quaternion.copy(q);
    camera.fov = fovy;
    camera.updateProjectionMatrix();
    controls.target.copy(new THREE.Vector3(0, 0, -0.02).applyQuaternion(q).add(p));
    controls.update();
    kick = 0;
  }

  const meshes = {};
  function load(k) {
    if (!meshes[k]) {
      const m = new SplatMesh({ url: asset(MAP_ID, 'splats.spz', folder(k)) });
      m.visible = false;
      world.add(m);
      meshes[k] = { m, ready: m.initialized };
    }
    return meshes[k];
  }
  let active = first, kick = 0;
  async function show(k) {
    active = k;
    const e = load(k);
    let done = false;
    setTimeout(() => { if (!done && active === k) say('Loading this map...'); }, 150);
    try { await e.ready; } catch (err) { if (active === k) say('This map did not load.'); throw err; }
    done = true;
    if (active !== k) return;                                   // the visitor switched again meanwhile
    for (const [kk, x] of Object.entries(meshes)) x.m.visible = kk === k;
    say('');
    kick = 0;
  }

  // no zoom on the path (owner 12-07): no wheel, no pinch; the view only turns in place
  frame.appendChild(canvas);
  const size = () => {
    const w = frame.clientWidth, h = frame.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  new ResizeObserver(size).observe(frame);
  size();

  const start = Math.min(view.poses.length - 1, Math.max(0, +(frame.dataset.start || 0)));
  slider.min = 0;
  slider.max = view.poses.length - 1;
  slider.value = start;
  slider.addEventListener('input', () => goTo(+slider.value));
  goTo(start);
  await show(first);
  // touch screens: buttons (OrbitControls r186: rotateLeft(+) turns right, rotateUp(+) looks down, dollyOut(>1) goes closer)
  frame.querySelector(':scope > .tpad')?.remove();
  touchPad(frame, [
    ['l', 'Turn left', (n) => controls.rotateLeft(-0.03 * n)],
    ['r', 'Turn right', (n) => controls.rotateLeft(0.03 * n)],
    ['u', 'Look up', (n) => controls.rotateUp(-0.025 * n)],
    ['d', 'Look down', (n) => controls.rotateUp(0.025 * n)],
  ], 'Move the view');

  renderer.setAnimationLoop(() => {
    // after a load or a switch: move the camera a hair for one frame and back, so that Spark sorts for this view
    if (kick < 8) { camera.position.y += kick % 2 ? -1e-4 : 1e-4; kick++; }
    controls.update();
    renderer.render(scene, camera);
  });
  return { show, goTo, count: view.poses.length };
}
