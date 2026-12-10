// Loaders for the two 3-D models of LOW 1. The 3-D library loads only when the visitor scrolls near a model.
const lazy = (el, load) => {
  if (!el) return;
  let asked = false;
  const go = () => { if (asked) return; asked = true; load().then((m) => m.mount(el)).catch((e) => { el.classList.add('is-off'); const n = el.querySelector('.fd-arm3d-note'); if (n) n.textContent = 'This device cannot show the 3-D model.'; console.warn('[low1]', e); }); };
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((en) => { if (en.some((x) => x.isIntersecting)) { io.disconnect(); go(); } }, { rootMargin: '700px 0px' });
    io.observe(el);
  } else go();
};
lazy(document.getElementById('low13d'), () => import('./low0_view.js'));
lazy(document.getElementById('low1solid'), () => import('./low1_solid.js'));
