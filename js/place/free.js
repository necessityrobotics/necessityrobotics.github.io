// Necessity Robotics v4, lane ENGINE: "Explore manually" (owner 2026-11-30): a free view of the whole 3-D place, with the
// navigation of Autodesk Fusion on a computer and the usual gestures on a phone or tablet. The engine (engine.js free())
// attaches this only while the free view is on; it takes the canvas's input first (capture phase) so the walk controls
// of controls.js see nothing.
//
// Computer (Fusion):  middle drag = pan · Shift + middle drag = orbit · wheel = zoom at the pointer · middle double-click
//                     = fit all. Also, for a mouse or touchpad without a middle button: left drag = orbit, right drag (or
//                     Shift + left drag) = pan, double-click = look at that point. Keys: F or Home = fit all, Escape = back.
// Touch:              one finger = orbit · two fingers = pan, pinch = zoom at the fingers · double tap = zoom in there.
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const DEG = Math.PI / 180;
const ORBIT = 0.0055;                 // radians per CSS pixel

export function attachFree(E) {
  const c = E.canvas, all = [], ptrs = new Map();
  const on = (el, ev, fn, opt) => { el.addEventListener(ev, fn, opt); all.push([el, ev, fn, opt]); };
  const local = e => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const stop = e => { e.stopImmediatePropagation(); };
  let drag = null, pinch = null, lastTap = null, lastMid = 0;

  on(c, 'pointerdown', e => {
    stop(e);
    if (e.pointerType !== 'mouse' && (e.clientX < 16 || e.clientX > window.innerWidth - 16)) return;   // the browser's back swipe
    e.preventDefault();
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { c.setPointerCapture(e.pointerId); } catch (err) { /* older browsers */ }
    E.el.dataset.dragging = '1';
    if (e.pointerType === 'mouse') {
      if (e.button === 1) {                                         // middle: Fusion pan, Shift = orbit; a double press = fit
        const now = e.timeStamp;
        if (now - lastMid < 350) { E.freeFit(); lastMid = 0; return; }
        lastMid = now;
      }
      const mode = e.button === 1 ? (e.shiftKey ? 'orbit' : 'pan') : e.button === 2 || (e.button === 0 && e.shiftKey) ? 'pan' : 'orbit';
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, mode, moved: 0, t: e.timeStamp };
      return;
    }
    if (ptrs.size === 1) drag = { id: e.pointerId, x: e.clientX, y: e.clientY, mode: 'orbit', moved: 0, t: e.timeStamp, touch: true };
    else if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
      drag = null;
    }
  }, { capture: true });

  on(c, 'pointermove', e => {
    stop(e);
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && ptrs.size >= 2) {
      const [a, b] = [...ptrs.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      E.freePan(mx - pinch.mx, my - pinch.my);
      const r = c.getBoundingClientRect();
      if (d > 10 && pinch.d > 10) E.freeZoom(pinch.d / d, mx - r.left, my - r.top);
      pinch.d = d; pinch.mx = mx; pinch.my = my;
      return;
    }
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.x = e.clientX; drag.y = e.clientY;
    drag.moved += Math.abs(dx) + Math.abs(dy);
    if (drag.mode === 'pan') E.freePan(dx, dy); else E.freeOrbit(dx, dy);
  }, { capture: true });

  const end = e => {
    stop(e);
    if (!ptrs.has(e.pointerId)) return;
    ptrs.delete(e.pointerId);
    if (ptrs.size < 2) pinch = null;
    if (!ptrs.size) delete E.el.dataset.dragging;
    const d = drag;
    if (!d || e.pointerId !== d.id) return;
    drag = null;
    if (e.type !== 'pointerup' || !d.touch || d.moved > 8 || e.timeStamp - d.t > 400) return;
    const [x, y] = local(e), now = e.timeStamp;
    if (lastTap && now - lastTap.t < 320 && Math.hypot(x - lastTap.x, y - lastTap.y) < 30) { lastTap = null; E.freeZoom(0.5, x, y); return; }
    lastTap = { t: now, x, y };
  };
  on(c, 'pointerup', end, { capture: true });
  on(c, 'pointercancel', end, { capture: true });
  for (const ev of ['click', 'pointerleave', 'auxclick']) on(c, ev, stop, { capture: true });
  on(c, 'contextmenu', e => { stop(e); e.preventDefault(); }, { capture: true });
  on(c, 'dblclick', e => { stop(e); const [x, y] = local(e); E.freeLookAt(x, y); }, { capture: true });
  on(c, 'wheel', e => {
    stop(e); e.preventDefault();
    const [x, y] = local(e);
    const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.ctrlKey ? e.deltaY * 8 : e.deltaY;   // ctrl: a trackpad pinch
    E.freeZoom(Math.exp(clamp(dy, -300, 300) * 0.0015), x, y);
  }, { capture: true, passive: false });
  on(window, 'keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
    const t = e.target;
    if (t instanceof Element && t.closest('input, textarea, select, [contenteditable="true"]')) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (k === 'f' || k === 'Home') { e.preventDefault(); E.freeFit(); }
    else if (k === 'Escape') { e.preventDefault(); E.free(false); }
    else if (k === 'ArrowLeft' || k === 'ArrowRight') { e.preventDefault(); E.freeOrbit((k === 'ArrowLeft' ? -1 : 1) * 15 * DEG / ORBIT, 0); }
    else if (k === 'ArrowUp' || k === 'ArrowDown') { e.preventDefault(); E.freeOrbit(0, (k === 'ArrowUp' ? 1 : -1) * 8 * DEG / ORBIT); }
    else if (k === '+' || k === '=' || k === '-') { e.preventDefault(); E.freeZoom(k === '-' ? 1.25 : 0.8, E.W / 2, E.H / 2); }
  });
  return { detach() { for (const [el, ev, fn, opt] of all) el.removeEventListener(ev, fn, opt); all.length = 0; delete E.el.dataset.dragging; } };
}

export { ORBIT };
