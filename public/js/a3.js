// A3 parts (new design): scroll reveals, the card "deal" animation, the home card stage + live build, about flip cards, region clocks.
// No inline handlers and no HTML built from outside data without escaping (works with the site's strict CSP and Trusted Types).
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;

export function reveal(root = document) {
  const els = [...root.querySelectorAll('[data-a3rv]:not(.in)')];
  if (reduce || !('IntersectionObserver' in window)) return els.forEach(e => e.classList.add('in'));
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -8% 0px' });
  els.forEach((e, i) => { e.style.setProperty('--d', (i % 4) * .08 + 's'); io.observe(e); });
}

// Card animation: every card in the container is dealt in (fly, turn, settle) when it scrolls into view,
// and again whenever the container's cards are replaced (filters, language change).
export function deal(box) {
  if (!box) return;
  box.classList.add('a3-deal');
  let io;
  const run = () => {
    io && io.disconnect();
    const cards = [...box.children].filter(c => c.nodeType === 1 && !c.classList.contains('spinner'));
    if (reduce || !('IntersectionObserver' in window)) return cards.forEach(c => c.classList.add('dealt'));
    const cols = Math.max(1, Math.round(box.clientWidth / ((cards[0] && cards[0].offsetWidth) || 300)));
    cards.forEach((c, i) => { const col = i % cols; c.style.setProperty('--d', (i % 8) * .07 + 's'); c.style.setProperty('--rot', (col - (cols - 1) / 2) * 6 + 'deg'); c.style.setProperty('--dx', (((cols - 1) / 2 - col) * 60) + 'px'); });
    io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('dealt'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -6% 0px' });
    cards.forEach(c => io.observe(c));
  };
  new MutationObserver(run).observe(box, { childList: true });
  run();
}

// ---------- home: 3D card stage (tilt, click a card to bring it front) and the live build ----------
let EX = [
  { brand: 'Smile Dental', domain: 'smiledental.ae', idea: 'I need a booking website for my dental clinic, in English and Arabic.', tags: ['Online booking', 'English / عربي', 'WhatsApp chat'], color: '#0E7C86' },
  { brand: 'Spice Route Kitchen', domain: 'spiceroute.in', idea: 'Can an AI answer calls and take table bookings for my restaurant?', tags: ['AI phone agent', 'Table bookings', 'Menu in 3 languages'], color: '#B3261E' },
  { brand: 'Gulf MEP Portal', domain: 'portal.gulfmep.com', idea: 'We need a portal where site engineers upload daily reports and photos.', tags: ['Staff logins', 'Daily reports', 'Photo uploads'], color: '#1F3A5F' }];

// Our own projects on the front card. Short silent clips live in /video/hero-clips/<id>.mp4 (+ .jpg still).
const CLIPS = ['virus', 'astragate', 'neuroqueue', 'cryptopegion'];
const TINTS = ['#0E7C86', '#1F3A5F', '#5B3FA8', '#B3261E', '#1B7F4E', '#C2410C', '#7A4B00'];
const oneLine = s => { s = String(s || '').replace(/\s+/g, ' ').trim(); const cut = s.search(/[:.](\s|$)| — | - /);
  if (cut > 25 && cut <= 110) return s.slice(0, cut); if (s.length <= 110) return s; return s.slice(0, s.lastIndexOf(' ', 105)) + '…'; };
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const words = s => s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2'); // #AstronautHealth -> Astronaut Health
const cleanTags = t => (t || []).flatMap(x => String(x).split(/\s*#/)).map(x => words(x.trim())).filter(x => x && x.length <= 26).slice(0, 3);
export function liveProjects(all) {
  const list = (all || []).filter(p => p && p.id && (CLIPS.includes(p.id) || p.thumb || p.poster));
  const rank = p => (CLIPS.includes(p.id) ? 0 : p.featured ? 1 : 2);
  const picked = list.sort((a, b) => rank(a) - rank(b) || (a.order || 99) - (b.order || 99)).slice(0, 7);
  if (picked.length < 2) return;
  EX = picked.map((p, k) => ({ id: p.id, brand: String(p.title).split(/ — | - /)[0], domain: host(p.live) || 'abhi-developers.com/projects', idea: oneLine(p.summary || p.title),
    tags: cleanTags(p.tags).length ? cleanTags(p.tags) : (p.stack || []).length ? p.stack.slice(0, 3) : [p.live ? 'Live demo' : 'Demo video', 'Web app', 'Built by us'], color: TINTS[k % TINTS.length],
    clip: CLIPS.includes(p.id) ? '/video/hero-clips/' + p.id + '.mp4' : '', still: CLIPS.includes(p.id) ? '/video/hero-clips/' + p.id + '.jpg' : (p.thumb || p.poster || '') }));
  liveReset && liveReset();
}
let liveReset = null;
export function homeStage() {
  const stage = document.getElementById('a3-stage'), inner = document.getElementById('a3-stage-in'); if (!stage) return;
  const cards = [...inner.querySelectorAll('.a3-scard')], ids = cards.map(c => c.dataset.k);
  const pos = { p0: ['0', '70px', '58%', '-10deg', 'left'], p1: ['0', '30px', '58%', '9deg', 'right'], live: ['9%', '150px', '80%', '0deg', 'left'] };
  let front = 'live';
  const layout = () => { const order = ids.filter(i => i !== front).concat([front]);
    cards.forEach(c => { const k = order.indexOf(c.dataset.k), top = k === order.length - 1, p = pos[c.dataset.k] || pos.live, s = c.style;
      s[p[4]] = p[0]; s.top = p[1]; s.width = p[2]; s.rotate = p[3]; s.zIndex = k + 1;
      s.transform = 'translateZ(' + (top ? 150 : k * 50) + 'px)'; s.boxShadow = top ? '14px 14px 0 #000' : '8px 8px 0 #000'; }); };
  cards.forEach(c => c.addEventListener('click', e => { if (c.dataset.k !== front) { e.preventDefault(); front = c.dataset.k; layout(); return; }
    if (c.dataset.k === 'live' && EX[i] && EX[i].id) location.href = '/project?id=' + encodeURIComponent(EX[i].id); })); // the front card opens the project it is showing
  layout();
  if (fine && !reduce) {
    stage.addEventListener('pointermove', e => { const r = stage.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
      inner.style.transform = 'rotateX(' + (-y * 10).toFixed(1) + 'deg) rotateY(' + (x * 14).toFixed(1) + 'deg)'; });
    stage.addEventListener('pointerleave', () => { inner.style.transform = ''; });
  }
  const $ = id => document.getElementById(id);
  let i = 0, n = 0;
  liveReset = () => { i = 0; n = 0; shown = -1; draw(); };
  // the preview shows the project: its clip (muted, looping) or its picture
  let shown = -1; const media = ex => { const tile = $('lb-tile'); if (shown === i) return; shown = i; tile.replaceChildren();
    if (!ex.still && !ex.clip) return;
    if (ex.clip && !reduce) { const v = Object.assign(document.createElement('video'), { muted: true, loop: true, playsInline: true, autoplay: true, preload: 'auto', poster: ex.still, src: ex.clip });
      v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('aria-hidden', 'true'); tile.append(v); v.play().catch(() => {}); }
    else tile.append(Object.assign(document.createElement('img'), { src: ex.still, alt: '', decoding: 'async' })); };
  const draw = () => { const ex = EX[i], len = ex.idea.length, built = n >= len, pct = reduce ? 100 : Math.min(100, Math.round(n / (len + 40) * 100));
    $('lb-typed').textContent = ex.idea.slice(0, reduce ? len : n); $('lb-domain').textContent = ex.domain;
    $('lb-built').hidden = !built && !reduce;
    $('lb-brand').textContent = ex.brand; $('lb-brand').style.background = ex.color; $('lb-tile').style.background = ex.color; if (built || reduce) media(ex);
    const card = document.querySelector('.a3-scard[data-k="live"]'); if (card && ex.id) card.title = 'Open ' + ex.brand;
    const tags = $('lb-tags'); if (tags.dataset.i !== String(i)) { tags.dataset.i = i; tags.replaceChildren(...ex.tags.map(t => Object.assign(document.createElement('span'), { className: 'a3-chip', textContent: t }))); }
    $('lb-bar').style.width = pct + '%'; $('lb-launch').textContent = pct >= 100 ? 'Launch ✓' : 'Launch'; };
  draw();
  if (!reduce) { let t = 0; const tick = () => { n++; if (n > EX[i].idea.length + 90) { i = (i + 1) % EX.length; n = 0; } draw(); };
    // runs only while the hero is on screen
    new IntersectionObserver(es => { clearInterval(t); if (es[0].isIntersecting) t = setInterval(tick, 45); }).observe(stage); }
  // the yellow background video loads after the page has finished loading, so it never slows the first screen
  const v = document.querySelector('.a3-hero .a3-bgv[data-src]');
  if (v && !reduce && !matchMedia('(max-width: 640px)').matches && !document.documentElement.dataset.palette && !(navigator.connection && navigator.connection.saveData)) { // phones keep the still picture: less data, smoother scrolling
    const go = () => { v.src = v.dataset.src; v.play().catch(() => {}); };
    document.readyState === 'complete' ? setTimeout(go, 300) : addEventListener('load', () => setTimeout(go, 300), { once: true });
  }
}

// ---------- about: profile cards flip to show more ----------
export function flips(root = document) {
  root.querySelectorAll('.a3-flip').forEach(b => b.addEventListener('click', () => { const on = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', on); b.querySelector('.fb').textContent = on ? b.dataset.back : b.dataset.front; b.querySelector('.fh').textContent = on ? 'Tap to close' : 'Tap to read more'; }));
}

// ---------- hire: overlap bar, live clocks, region picker ----------
export const REGIONS = [
  { slug: 'usa-canada', name: 'USA and Canada', short: 'the US and Canada', city: 'New York', off: -5, a: 18.5, b: 21.5, text: 'Live calls in your morning: 8 to 11 a.m. Eastern (5 to 8 a.m. Pacific) overlaps with our evening in India. Work continues while you sleep, so updates are waiting when you start your day.' },
  { slug: 'uk', name: 'United Kingdom', short: 'UK businesses', city: 'London', off: 0, a: 14.5, b: 19.5, text: 'Our afternoon is your morning: from 9 a.m. to about 2 p.m. UK time we are online together, and evening calls can be arranged.' },
  { slug: 'europe', name: 'Europe', short: 'European businesses', city: 'Berlin', off: 1, a: 13.5, b: 19.5, text: 'Our working day overlaps with yours every morning: about 9 a.m. to 3 p.m. Central European Time.' },
  { slug: 'australia', name: 'Australia and New Zealand', short: 'Australia and NZ', city: 'Sydney', off: 11, a: 8.5, b: 12.5, text: 'Your afternoon is our morning: from about 2 p.m. to 6 p.m. Sydney time we are online together, so questions are answered the same day.' },
  { slug: 'uae-gulf', name: 'UAE and the Gulf', short: 'the UAE and Gulf', city: 'Dubai', off: 4, a: 10.5, b: 19, text: 'Almost the same working day: India is only 1.5 hours ahead of the UAE, so we are online through your whole business day.' },
  { slug: 'india', name: 'India', short: 'Indian businesses', city: 'India', off: 5.5, a: 10, b: 19, text: 'Same time zone: we work your hours, and calls in English, Telugu or Hindi are easy to arrange.' }];
const ist = () => { const d = new Date(Date.now() + 5.5 * 3600e3); return d.getUTCHours() + d.getUTCMinutes() / 60; };
const clock = off => { const d = new Date(Date.now() + off * 3600e3); return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0'); };

export function hire() {
  const root = document.getElementById('hz'); if (!root) return;
  const btns = [...document.querySelectorAll('.a3-tabbtn[data-r]')];
  let cur = Math.max(0, REGIONS.findIndex(r => r.slug === root.dataset.region));
  const draw = () => { const r = REGIONS[cur], q = s => root.querySelector(s);
    q('.band').style.left = (r.a / 24 * 100) + '%'; q('.band').style.width = ((r.b - r.a) / 24 * 100) + '%'; q('.now').style.left = (ist() / 24 * 100) + '%';
    if (q('.r-name')) q('.r-name').textContent = r.name; if (q('.r-text')) q('.r-text').textContent = r.text;
    if (q('.r-link')) { q('.r-link').href = '/hire/' + r.slug; q('.r-link').textContent = 'See how we work with ' + r.short; }
    document.querySelectorAll('[data-clock]').forEach(el => { el.textContent = clock(el.dataset.clock === 'ist' ? 5.5 : r.off); });
    const st = document.querySelector('.a3-status');
    if (st) { const d = new Date(Date.now() + r.off * 3600e3), wd = d.getUTCDay(), i = ist(), on = i >= r.a && i < r.b && wd > 0 && wd < 6;
      st.querySelector('.dot').classList.toggle('on', on); st.querySelector('.txt').textContent = on ? 'Online together right now' : 'Outside our shared hours: we reply first thing in your next working day'; }
    btns.forEach((b, k) => b.setAttribute('aria-selected', k === cur)); };
  btns.forEach((b, k) => { b.addEventListener('click', () => { cur = k; draw(); });
    b.addEventListener('keydown', e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); cur = (cur + (e.key === 'ArrowDown' ? 1 : btns.length - 1)) % btns.length; draw(); btns[cur].focus(); } }); });
  draw(); setInterval(draw, 30000);
}
