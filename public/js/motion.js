// Motion system: text flow, scroll reveals, tagline word reveal, 3D tilt cards, flow lines, counters, mini 3D scenes.
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const once = (els, cls = 'in', opts = { rootMargin: '0px 0px -12% 0px', threshold: .12 }) => {
  if (!('IntersectionObserver' in window) || reduce) { els.forEach(e => e.classList.add(cls)); return; }
  const io = new IntersectionObserver(entries => entries.forEach(en => { if (en.isIntersecting) { en.target.classList.add(cls); io.unobserve(en.target); } }), opts);
  els.forEach(e => io.observe(e));
};

/** Split an element's text into word spans (keeps nested inline elements' text). */
function split(el) {
  if (el.dataset.splitDone === el.textContent) return;
  const words = el.textContent.trim().split(/\s+/);
  el.innerHTML = words.map((w, i) => `<span class="w"><span style="--i:${i}">${w.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</span></span>`).join(' ');
  el.classList.add('split'); el.dataset.splitDone = el.textContent;
}
function textFlow(root = document) {
  const heads = [...root.querySelectorAll('main h1, main h2:not(.no-split), [data-split]')].filter(h => !h.closest('.hero, .gate, .drawer, .as-voice, .as-query, form, .agent-wrap, .panel, .card') && !/flex|grid/.test(getComputedStyle(h).display) && (h.children.length === 0 || h.classList.contains('split')));
  heads.forEach(h => { h.classList.remove('in'); split(h); });
  // hero title animates on load; others when they enter
  const go = () => requestAnimationFrame(() => heads.filter(h => h.closest('.hero')).forEach(h => h.classList.add('in')));
  if (document.documentElement.classList.contains('is-loading')) addEventListener('loader:done', go, { once: true }); else go();
  once(heads.filter(h => !h.closest('.hero')));
}

function reveals(root = document) {
  const groups = [['.section-head', false], ['.services', true], ['.project-grid', true], ['.process', false], ['.team', true], ['.jobs', true], ['.contact-grid', true], ['.faq', true], ['.gallery', true], ['.detail-hero', true]];
  for (const [sel, kids] of groups) root.querySelectorAll(sel).forEach(g => {
    const items = kids ? [...g.children] : [g];
    items.forEach((el, i) => { if (!el.hasAttribute('data-reveal')) { el.setAttribute('data-reveal', ''); el.style.setProperty('--i', i % 8); } });
  });
  once([...root.querySelectorAll('[data-reveal]:not(.in)')]);
  root.querySelectorAll('.process li').forEach((li, i) => li.style.setProperty('--i', i));
  root.querySelectorAll('.process').forEach(p => { if (!p.querySelector('.process-line')) p.insertAdjacentHTML('afterbegin', '<span class="process-line" aria-hidden="true"></span>'); });
  once([...root.querySelectorAll('.process:not(.in)')]);
}

// tagline: words light up in reading order as they pass 65% of the viewport (rAF-throttled scroll)
function tagline() {
  const all = [...document.querySelectorAll('.tagline p')];
  if (!all.length) return;
  if (!tagline.io && 'IntersectionObserver' in window) { // build the word effect only when the line comes near
    tagline.io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { tagline.io.disconnect(); tagline.near = true; tagline(); } }, { rootMargin: '400px 0px' });
    all.forEach(p => tagline.io.observe(p));
  }
  if (tagline.io && !tagline.near) return;
  const secs = all;
  secs.forEach(p => {
    if (p.dataset.done === p.textContent) return;
    const hl = new Set((p.dataset.highlight || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean));
    p.innerHTML = p.textContent.trim().split(/\s+/).map(w => `<span class="tw${hl.has(w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')) ? ' hl' : ''}">${w}</span>`).join(' ');
    p.dataset.done = p.textContent;
  });
  const words = secs.flatMap(p => [...p.querySelectorAll('.tw')]);
  if (reduce) { words.forEach(w => w.classList.add('on')); return; }
  let ticking = false;
  const update = () => { ticking = false; const line = innerHeight * .65; words.forEach(w => w.classList.toggle('on', w.getBoundingClientRect().top < line)); };
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
  update();
}

// 3D tilt + glare on cards
function tilt(root = document) {
  if (reduce || matchMedia('(hover: none)').matches) return;
  root.querySelectorAll('.project-card, .service, .member, .job, .order-card, .kpi, .contact-card').forEach(card => {
    if (card.classList.contains('tilt')) return;
    card.classList.add('tilt');
    let raf = 0;
    card.addEventListener('pointermove', e => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const r = card.getBoundingClientRect(); const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
        card.classList.add('hovering');
        card.style.transform = `perspective(900px) rotateX(${(.5 - y) * 9}deg) rotateY(${(x - .5) * 11}deg) translateY(-4px)`;
        card.style.setProperty('--gx', x * 100 + '%'); card.style.setProperty('--gy', y * 100 + '%');
      });
    });
    card.addEventListener('pointerleave', () => { cancelAnimationFrame(raf); card.classList.remove('hovering'); card.style.transform = ''; });
  });
}

// flow lines between sections: <div class="flowline" data-flow="wave|step|zig"></div>
function flowlines() {
  document.querySelectorAll('.flowline:not([data-built])').forEach((el, n) => {
    el.dataset.built = 1;
    const kind = el.dataset.flow || ['wave', 'step', 'zig'][n % 3];
    const d = { wave: 'M0,60 C150,0 300,120 450,60 S750,0 900,60 1200,120 1400,60', step: 'M0,20 H360 Q400,20 400,60 V60 Q400,100 440,100 H1400',
      zig: 'M0,90 L220,30 L440,90 L660,30 L880,90 L1100,30 L1400,90' }[kind];
    el.innerHTML = `<svg viewBox="0 0 1400 120" preserveAspectRatio="none" aria-hidden="true"><path class="track" d="${d}"/><path class="draw" d="${d}"/><path class="pulse" d="${d}"/></svg>`;
    const p = el.querySelector('.draw'); el.style.setProperty('--len', Math.ceil(p.getTotalLength()));
  });
  once([...document.querySelectorAll('.flowline:not(.in)')], 'in', { threshold: .4 });
}

function counters() {
  const els = [...document.querySelectorAll('[data-count]:not([data-counted])')];
  els.forEach(el => el.dataset.counted = 1);
  if (!els.length) return;
  const run = (el) => { const end = +el.dataset.count; const t0 = performance.now(); const dur = 1400;
    const step = (t) => { const k = Math.min(1, (t - t0) / dur); const e = 1 - Math.pow(1 - k, 4); el.textContent = Math.round(end * e).toLocaleString(); if (k < 1) requestAnimationFrame(step); };
    reduce ? (el.textContent = end.toLocaleString()) : requestAnimationFrame(step); };
  if (!('IntersectionObserver' in window)) return els.forEach(run);
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { run(e.target); io.unobserve(e.target); } }));
  els.forEach(e => io.observe(e));
}

// 3D starts on the visitor's first touch, key, wheel or mouse move, so pages open fast even on slow phones
const engaged = new Promise(r => { const ev = ['pointermove', 'pointerdown', 'wheel', 'keydown', 'touchstart', 'scroll']; const go = () => { ev.forEach(e => removeEventListener(e, go, true)); r(); }; ev.forEach(e => addEventListener(e, go, { capture: true, passive: true })); });
async function mini3d() {
  await engaged;
  const canvases = [...document.querySelectorAll('canvas[data-3d]:not([data-started])')];
  if (!canvases.length) return;
  const io = new IntersectionObserver(es => es.forEach(e => {
    if (e.isIntersecting && !e.target.dataset.started) { e.target.dataset.started = 1; import('./mini3d.js').then(m => m.mount(e.target, e.target.dataset['3d'])).catch(err => console.warn('[3d]', err.message)); }
  }), { rootMargin: '200px' });
  canvases.forEach(c => io.observe(c));
}

export function animate(root = document) {
  textFlow(root); reveals(root); tilt(root); counters();
}
const pause = () => new Promise(r => setTimeout(r, 0)); // let the browser breathe between steps
export async function initMotion() {
  textFlow(); await pause(); reveals(); tilt(); counters(); await pause(); tagline(); flowlines(); mini3d();
  addEventListener('langchange', () => setTimeout(() => { textFlow(); tagline(); }, 30));
  // re-run on dynamic content (project grids, careers, etc.)
  const mo = new MutationObserver(muts => { if (muts.some(m => [...m.addedNodes].some(n => n.nodeType === 1 && n.matches && (n.matches('.project-card, .job, .member') || n.querySelector?.('.project-card, .job, .member, .gallery, .detail-hero'))))) { reveals(); tilt(); } });
  document.querySelectorAll('main').forEach(m => mo.observe(m, { childList: true, subtree: true }));
}
