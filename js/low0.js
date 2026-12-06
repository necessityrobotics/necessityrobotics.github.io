// Loader for the rough 3-D model of LOW 0. The 3-D library loads only when the visitor scrolls near the model.
const el = document.getElementById('low03d');
if (el) {
  let asked = false;
  const go = () => {
    if (asked) return;
    asked = true;
    import('./low0_view.js').then((m) => m.mount(el)).catch((e) => { el.classList.add('is-off'); console.warn('[low0]', e); });
  };
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((en) => { if (en.some((x) => x.isIntersecting)) { io.disconnect(); go(); } }, { rootMargin: '700px 0px' });
    io.observe(el);
  } else go();
}
