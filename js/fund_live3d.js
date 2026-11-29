// The three 3-D maps of the first live test: the switch, the pictures and the score line work on every device without
// the 3-D library. The 3-D view (three.js + Spark, and about 12 MB per map) loads only when the visitor asks for it,
// and then only the map that is chosen; the other maps load when the visitor switches to them.
const box = document.getElementById('live3d');
if (box) {
  const frame = box.querySelector('.fd-l3-frame');
  const still = box.querySelector('.fd-l3-still');
  const btns = [...box.querySelectorAll('.fd-l3-b')];
  const open = box.querySelector('.fd-l3-open');
  const slider = box.querySelector('.fd-l3-slider');
  const note = box.querySelector('.fd-l3-note');
  const facts = box.querySelector('.fd-l3-facts');
  let active = (btns.find((b) => b.getAttribute('aria-pressed') === 'true') || btns[0]).dataset.k;
  let view = null, opening = false;

  const say = (t) => { note.textContent = t || ''; };
  function choose(k) {
    active = k;
    btns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.k === k)));
    const b = btns.find((x) => x.dataset.k === k);
    still.src = b.dataset.still;
    still.alt = b.dataset.alt;
    facts.innerHTML = b.dataset.facts;
    if (view) view.show(k);
  }
  btns.forEach((b) => { b.addEventListener('click', () => choose(b.dataset.k)); });
  // keys 1, 2, 3 switch the map while the pointer or the focus is in the box
  box.addEventListener('keydown', (e) => {
    const i = ['1', '2', '3'].indexOf(e.key);
    if (i >= 0 && btns[i]) { e.preventDefault(); choose(btns[i].dataset.k); }
  });

  open.addEventListener('click', () => {
    if (view || opening) return;
    opening = true;
    open.disabled = true;
    say('Loading the 3-D map...');
    import('./fund_live3d_view.js')
      .then((m) => m.mount(frame, active, { say, slider }))
      .then((v) => {
        view = v;
        box.classList.add('is-live');
        open.hidden = true;
        slider.hidden = false;
      })
      .catch((e) => {
        console.warn('[live3d]', e);
        open.disabled = false;
        say('This device cannot show the 3-D maps. The pictures show the same view.');
      })
      .finally(() => { opening = false; });
  });
}
