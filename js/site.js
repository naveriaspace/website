(() => {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches, $ = (s, r = document) => [...r.querySelectorAll(s)];
  const clamp = (x, a = 0, b = 1) => Math.min(Math.max(x, a), b);
  // headlines rise word by word
  $('.words').forEach(h => {
    const text = h.textContent; h.setAttribute('aria-label', text); h.textContent = '';
    text.split(' ').forEach((t, i) => {
      const w = document.createElement('span'), s = document.createElement('span'); w.className = 'w'; w.setAttribute('aria-hidden', 'true'); w.style.setProperty('--i', i); s.textContent = t; w.append(s); h.append(w, ' ');
    });
  });
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: .15 });
  $('.rise, .words, .backers li').forEach(el => io.observe(el));

  const nav = document.getElementById('nav'), legs = $('.leg .panel'), opening = document.querySelector('.opening'), light = $('.paper'), solid = $('.dark'), shop = document.getElementById('workshop'), track = document.querySelector('.track');
  let reach = 0, before = scrollY, queued = false;
  function measure() { // the reel is as tall as it is wide
    reach = still ? 0 : Math.max(track.scrollWidth - document.documentElement.clientWidth, 0);
    shop.style.height = still ? '' : `calc(100vh + ${reach}px)`; frame();
  }
  function frame() {
    queued = false; const vh = innerHeight, y = scrollY;
    const under = list => list.some(s => { const r = s.getBoundingClientRect(); return r.top <= 40 && r.bottom > 40; });
    nav.classList.toggle('light', under(light)); nav.classList.toggle('solid', under(solid));
    if (Math.abs(y - before) > 6) { nav.classList.toggle('away', y > before && y > vh * .5 && !nav.querySelector('.is-open')); before = y; }
    legs.forEach((p, i) => {
      const r = p.parentElement.getBoundingClientRect(), into = i ? clamp(1.25 - r.top / vh * 1.9) : 1, out = clamp((.55 + r.top / r.height) / .14);
      p.style.setProperty('--o', Math.min(into, out).toFixed(3)); p.style.visibility = Math.min(into, out) > 0 ? '' : 'hidden';
    });
    if (still) return;
    const o = opening.getBoundingClientRect(); if (o.top < vh && o.bottom > 0) opening.style.setProperty('--open', clamp((vh - o.top) / (vh * .9)).toFixed(3));
    const s = shop.getBoundingClientRect(); if (s.top < vh && s.bottom > 0) track.style.transform = `translate3d(${-clamp(-s.top / Math.max(s.height - vh, 1)) * reach}px,0,0)`;
  }
  const ask = () => { if (!queued) { queued = true; requestAnimationFrame(frame); } };
  addEventListener('scroll', ask, { passive: true }); addEventListener('resize', measure); addEventListener('load', measure); measure();

  // investor frames tilt towards the pointer
  if (!still && matchMedia('(hover:hover)').matches) $('.backers li').forEach(li => {
    const f = li.querySelector('.frame');
    li.addEventListener('pointermove', e => { const r = f.getBoundingClientRect(); f.style.setProperty('--ry', ((e.clientX - r.left) / r.width - .5) * 16 + 'deg'); f.style.setProperty('--rx', -((e.clientY - r.top) / r.height - .5) * 16 + 'deg'); });
    li.addEventListener('pointerleave', () => { f.style.removeProperty('--rx'); f.style.removeProperty('--ry'); });
  });

  const btn = document.querySelector('.nav-toggle'), links = document.querySelector('.nav-links');
  const set = open => { links.classList.toggle('is-open', open); btn.classList.toggle('is-open', open); btn.setAttribute('aria-expanded', open); btn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu'); };
  btn.addEventListener('click', () => set(!links.classList.contains('is-open')));
  links.addEventListener('click', e => { if (e.target.closest('a')) set(false); });
  addEventListener('keydown', e => { if (e.key === 'Escape') set(false); });
})();
