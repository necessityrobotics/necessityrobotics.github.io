// Touch buttons for the small 3-D viewers (line models, the live-test map). A phone finger can turn a model sideways,
// but an up-down swipe scrolls the page, and a pinch is hard in a small box: these buttons do the rest.
// Shown only on touch screens (html.is-touch, set by js/v4/common.js). Tap = one step; hold = repeat.
const ICON = {
  l: 'M15 5l-7 7 7 7', r: 'M9 5l7 7-7 7', u: 'M5 15l7-7 7 7', d: 'M5 9l7 7 7-7',
  in: 'M12 5v14M5 12h14', out: 'M5 12h14',
};
const CSS = `
.tpad { position: absolute; right: 8px; bottom: 8px; z-index: 4; display: none; gap: 6px; }
html.is-touch .tpad { display: flex; }
.tpad[hidden] { display: none !important; }
.tpad button { width: 40px; height: 40px; display: grid; place-items: center; padding: 0; margin: 0;
  border: 1px solid rgba(232,224,207,.34); border-radius: 11px; background: rgba(10,10,10,.78);
  color: #e8e0cf; cursor: pointer; touch-action: none; -webkit-tap-highlight-color: transparent;
  -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
.tpad button:active { background: rgba(232,224,207,.25); }
.tpad button:focus-visible { outline: 2px solid var(--acc, #e8e0cf); outline-offset: 2px; }
.tpad svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.tpad .tpad-gap { width: 6px; }
@media (max-width: 480px) { .tpad { gap: 5px; right: 6px; bottom: 6px; } .tpad button { width: 36px; height: 36px; } .tpad .tpad-gap { width: 2px; } }
`;
let styled = false;

// host: the positioned box; keys: e.g. [['l', 'Turn left', fn], ...]; fn(n) gets n = 4 on a tap, 1 on each repeat; null = a gap
export function touchPad(host, keys, label = 'Turn the model') {
  if (!styled) { const s = document.createElement('style'); s.textContent = CSS; document.head.appendChild(s); styled = true; }
  if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
  const pad = document.createElement('div');
  pad.className = 'tpad';
  pad.setAttribute('role', 'group');
  pad.setAttribute('aria-label', label);
  for (const k of keys) {
    if (!k) { const g = document.createElement('span'); g.className = 'tpad-gap'; pad.appendChild(g); continue; }
    const [icon, name, fn] = k;
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-label', name);
    b.title = name;
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[icon]}"/></svg>`;
    hold(b, () => fn(4), () => fn(1));
    pad.appendChild(b);
  }
  host.appendChild(pad);
  return pad;
}

function hold(b, once, tick) {
  let t0 = 0, iv = 0, held = false, down = false;
  const stop = () => { clearTimeout(t0); clearInterval(iv); t0 = iv = 0; };
  b.addEventListener('pointerdown', (e) => {
    if (e.button) return;                                  // the main button or a finger only
    e.preventDefault(); e.stopPropagation();
    held = false; down = true; stop();
    t0 = setTimeout(() => { held = true; iv = setInterval(tick, 45); }, 280);
  });
  b.addEventListener('pointerup', (e) => { e.stopPropagation(); const fire = down && !held; down = false; stop(); if (fire) once(); });
  const off = () => { down = false; stop(); };
  b.addEventListener('pointerleave', off);
  b.addEventListener('pointercancel', off);
  b.addEventListener('contextmenu', (e) => e.preventDefault());
  b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); once(); } });
}
