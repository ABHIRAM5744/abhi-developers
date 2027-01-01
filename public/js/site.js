// Shared shell for every public page: header, footer, language, theme, visitor gate, tracking, assistant.
import { LANGS, applyI18n, setLang, getLang, t, setOverrides, ready as langReady } from './i18n.js';
import { SITE } from './site-config.js';
import { autoFormat } from './format.js';
import { applyTheme, mountPicker } from './theme.js';
import { done as loaderDone, finished as loaderFinished } from './loader.js';

export const api = async (url, opts = {}) => {
  const r = await fetch(url, { credentials: 'same-origin', headers: opts.body && !(opts.body instanceof Blob) ? { 'Content-Type': 'application/json' } : {}, ...opts,
    body: opts.body && !(opts.body instanceof Blob) && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Request failed (' + r.status + ')');
  return data;
};
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function toast(msg, ms = 3200) {
  const el = document.createElement('div'); el.className = 'toast'; el.role = 'status'; el.textContent = msg;
  document.body.appendChild(el); setTimeout(() => el.remove(), ms);
}
export const track = (type, extra = {}) => {
  try { navigator.sendBeacon ? navigator.sendBeacon('/api/track', new Blob([JSON.stringify({ type, page: location.pathname, ...extra })], { type: 'application/json' }))
    : fetch('/api/track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type, page: location.pathname, ...extra }) }); } catch { /* ignore */ }
};

// Team, contact details and text edits come from the admin portal.
let sitePromise = null;
const SITE_CACHE = 'ad.site.v1';
function applySite(d) { Object.assign(SITE, d.contact || {}); setOverrides(d.text); return d; }
export function loadSite() {
  if (sitePromise) return sitePromise;
  const fresh = api('/api/site').then(d => { try { localStorage.setItem(SITE_CACHE, JSON.stringify(d)); } catch { /* ignore */ } return applySite(d); })
    .catch(() => ({ groups: [{ id: 'leadership', name: 'Leadership' }], members: SITE.team.map((m, i) => ({ ...m, id: 'm' + i, group: 'leadership' })) }));
  let cached = null; try { cached = JSON.parse(localStorage.getItem(SITE_CACHE) || 'null'); } catch { /* ignore */ }
  // show the saved copy instantly, refresh in the background
  sitePromise = cached ? Promise.resolve(applySite(cached)) : fresh;
  if (cached) fresh.then(d => { if (JSON.stringify(d) !== JSON.stringify(cached)) { applyI18n(); dispatchEvent(new CustomEvent('site:updated', { detail: d })); } });
  return sitePromise;
}
export const initials = n => String(n || '').trim().split(/\s+/).filter(Boolean).map(w => w[0]).filter((c, i, a) => i === 0 || i === a.length - 1).join('').toUpperCase();

const PAGES = [['/', 'nav.home'], ['/services', 'nav.services'], ['/projects', 'nav.projects'], ['/about', 'nav.about'], ['/careers', 'nav.careers'], ['/hire/', 'nav.worldwide'], ['/contact', 'nav.contact']];

function header() {
  const here = location.pathname === '/' ? '/' : location.pathname;
  const h = document.querySelector('header.site-header') || document.body.insertBefore(Object.assign(document.createElement('header'), { className: 'site-header' }), document.body.firstChild); // the page keeps its place so nothing jumps
  h.innerHTML = `<div class="wrap">
    <a class="brand" href="/"><span class="brand-mark" aria-hidden="true">${SITE.mark}</span><span>${SITE.brand}</span></a>
    <nav class="nav" id="site-nav" aria-label="Main">${PAGES.map(([href, key]) =>
      `<a href="${href}" data-i18n="${key}" ${here === href || (href !== '/' && here.startsWith(href.replace('.html', ''))) ? 'aria-current="page"' : ''}></a>`).join('')}</nav>
    <div class="header-tools">
      <label class="sr-only" for="lang-select">Language</label>
      <select id="lang-select" class="select" aria-label="Language">${LANGS.map(l => `<option value="${l.code}">${l.name}</option>`).join('')}</select>
      <button class="icon-btn theme-btn" id="theme-btn" aria-label="Theme: colours and dark mode" title="Theme"><span class="tdot" aria-hidden="true"></span></button>
      <a class="btn btn-taxi btn-sm" id="portal-link" href="/login" data-i18n="nav.login"></a>
      <button class="icon-btn menu-btn" id="menu-btn" aria-label="Menu" aria-expanded="false" aria-controls="site-nav">☰</button>
    </div></div>`;
  const sel = h.querySelector('#lang-select'); sel.value = getLang();
  sel.addEventListener('change', () => { setLang(sel.value); track('lang.change', { target: sel.value }); });
  // phone menu: the ☰ button turns into ✕ while it is open; ✕ inside the menu, Esc, a tap outside or picking a page closes it
  const nav = h.querySelector('#site-nav'), mb = h.querySelector('#menu-btn');
  const close = Object.assign(document.createElement('button'), { type: 'button', className: 'nav-close', textContent: '✕' });
  close.setAttribute('aria-label', 'Close menu'); nav.prepend(close);
  const setMenu = open => { nav.classList.toggle('open', open); mb.setAttribute('aria-expanded', open); mb.textContent = open ? '✕' : '☰';
    mb.setAttribute('aria-label', open ? 'Close menu' : 'Menu'); document.documentElement.classList.toggle('menu-open', open); };
  mb.addEventListener('click', () => setMenu(!nav.classList.contains('open')));
  close.addEventListener('click', () => { setMenu(false); mb.focus(); });
  nav.addEventListener('click', e => { if (e.target.closest('a')) setMenu(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && nav.classList.contains('open')) { setMenu(false); mb.focus(); } });
  document.addEventListener('pointerdown', e => { if (nav.classList.contains('open') && !nav.contains(e.target) && !mb.contains(e.target)) setMenu(false); });
  mountPicker(h.querySelector('#theme-btn'));
  api('/api/auth/me').then(({ user }) => {
    if (user) { const a = h.querySelector('#portal-link'); a.href = `/portal/${user.role}.html`; a.dataset.i18n = 'nav.portal'; a.textContent = t('nav.portal'); }
  }).catch(() => {});
}

const ICON = {
  mail: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18v12H3z" fill="none" stroke="currentColor" stroke-width="2"/><path d="m3 7 9 6 9-6" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  phone: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z" fill="currentColor"/></svg>',
  wa: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm5.3 14.1c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .1-3.2-.8a11.3 11.3 0 0 1-4.4-3.9 5 5 0 0 1-1-2.7 2.9 2.9 0 0 1 .9-2.2 1 1 0 0 1 .7-.3h.5c.2 0 .4 0 .6.5l.8 2c.1.2.1.4 0 .5l-.4.6-.4.4c-.1.2-.3.3-.1.6a8 8 0 0 0 1.5 1.8 7.2 7.2 0 0 0 2.1 1.3c.3.1.5.1.6-.1l.9-1c.2-.3.4-.2.6-.1l1.9.9c.3.1.5.2.5.3a2.3 2.3 0 0 1-.2 1.3z" fill="currentColor"/></svg>',
  gh: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 0 0-3.2 19.5c.5.1.7-.2.7-.5v-1.7c-2.8.6-3.4-1.3-3.4-1.3-.4-1.2-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.4 1.1 3 .8.1-.6.3-1.1.6-1.3-2.2-.3-4.6-1.1-4.6-5a3.9 3.9 0 0 1 1-2.7 3.6 3.6 0 0 1 .1-2.7s.8-.3 2.7 1a9.4 9.4 0 0 1 5 0c1.9-1.3 2.7-1 2.7-1 .4 1 .4 2 .1 2.7a3.9 3.9 0 0 1 1 2.7c0 3.9-2.4 4.7-4.6 5 .4.3.7.9.7 1.8V21c0 .3.2.6.7.5A10 10 0 0 0 12 2z" fill="currentColor"/></svg>',
  in: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM3 9h4v12H3zm7 0h3.8v1.7h.1a4.2 4.2 0 0 1 3.8-2c4 0 4.8 2.6 4.8 6V21h-4v-5.4c0-1.3 0-3-1.8-3s-2.1 1.4-2.1 2.9V21h-4z" fill="currentColor"/></svg>',
  ig: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="17.5" cy="6.5" r="1.2" fill="currentColor"/></svg>',
  pin: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a7 7 0 0 0-7 7c0 5.3 7 13 7 13s7-7.7 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z" fill="currentColor"/></svg>',
};
const SERVICE_LINKS = ['svc.web', 'svc.apps', 'svc.agents', 'svc.chatbots', 'svc.automation', 'svc.security'];
function footer() {
  const f = document.createElement('footer'); f.className = 'site-footer';
  const social = [['github', 'GitHub', ICON.gh], ['linkedin', 'LinkedIn', ICON.in], ['instagram', 'Instagram', ICON.ig], ['whatsapp', 'WhatsApp', ICON.wa]]
    .filter(([k]) => SITE[k]).map(([k, n, i]) => `<a class="foot-social" href="${esc(SITE[k])}" target="_blank" rel="noopener" aria-label="${n}" title="${n}">${i}</a>`).join('');
  const cta = document.querySelector('main .band-taxi, main .contact-form') ? '' : `<div class="wrap foot-cta"><p data-i18n="footer.cta"></p><a class="btn btn-taxi" href="/contact" data-i18n="hero.cta1"></a></div>`; // no second call-to-action when the page already has one
  f.innerHTML = `${cta}
    <div class="wrap foot-main">
      <div class="foot-brand"><a class="brand" href="/"><span class="brand-mark">${esc(SITE.mark)}</span><span>${esc(SITE.brand)}</span></a>
        <p data-i18n="footer.tagline"></p><div class="foot-socials">${social}</div></div>
      <nav class="foot-col" aria-labelledby="fc-company"><h2 id="fc-company" data-i18n="footer.company"></h2>
        ${PAGES.map(([href, key]) => `<a href="${href}" data-i18n="${key}"></a>`).join('')}</nav>
      <nav class="foot-col" aria-labelledby="fc-services"><h2 id="fc-services" data-i18n="footer.services"></h2>
        ${SERVICE_LINKS.map(k => `<a href="/services" data-i18n="${k}"></a>`).join('')}</nav>
      <div class="foot-col foot-contact"><h2 data-i18n="footer.contact"></h2>
        <a href="mailto:${esc(SITE.email)}">${ICON.mail}<span>${esc(SITE.email)}</span></a>
        <a href="tel:${esc(SITE.phoneHref)}" dir="ltr">${ICON.phone}<span>${esc(SITE.phone)}</span></a>
        ${SITE.phone2 ? `<a href="tel:${esc(SITE.phone2Href)}" dir="ltr">${ICON.phone}<span>${esc(SITE.phone2)}</span></a>` : ''}
        ${SITE.whatsapp ? `<a href="${esc(SITE.whatsapp)}" target="_blank" rel="noopener">${ICON.wa}<span>WhatsApp</span></a>` : ''}
        ${SITE.address ? `<p class="foot-addr">${ICON.pin}<span>${esc(SITE.address)}</span></p>` : ''}
        <a class="foot-signin" href="/login" data-i18n="footer.signin"></a></div>
    </div>
    <div class="wrap foot-bottom">
      <span>© ${new Date().getFullYear()} ${esc(SITE.copyright || SITE.brand)} · ${esc(SITE.brand)}. <span data-i18n="footer.rights"></span></span>
      <span class="foot-legal"><a href="/privacy" data-i18n="footer.privacy"></a><a href="/terms" data-i18n="footer.terms"></a></span>
      <span><span data-i18n="footer.designer"></span>: <b>${esc(SITE.designer || SITE.copyright || '')}</b></span>
    </div>`;
  document.body.appendChild(f);
}

// Visitors must give their details before entering the site.
let visitorCheck = null;
function checkVisitor() {
  if (!visitorCheck) visitorCheck = (async () => {
    try { if (localStorage.getItem('ad.visitor') === '1') return true; } catch { /* ignore */ }
    try { return (await api('/api/visitor/me')).known; } catch { return false; }
  })();
  return visitorCheck;
}
async function gate() {
  const known = await checkVisitor(); // already fetched while the loading screen was showing
  if (known) return;
  await Promise.race([loaderFinished, new Promise(r => setTimeout(r, 5000))]); // the welcome form opens as the loading screen lifts
  document.body.classList.add('gated');
  const g = document.createElement('div'); g.className = 'gate'; g.setAttribute('role', 'dialog'); g.setAttribute('aria-modal', 'true'); g.setAttribute('aria-labelledby', 'gate-title');
  g.innerHTML = `<div class="gate-card"><header class="halftone"><h2 id="gate-title" data-i18n="gate.title"></h2><p data-i18n="gate.sub"></p></header>
    <form class="form" novalidate toolname="introduce_visitor" tooldescription="Tell Abhi Developers who is visiting so the website opens: the person's name, email, optional phone and company, and why they are visiting. The person reviews it and presses Enter the site.">
      <label><span data-i18n="form.name"></span><input name="name" required autocomplete="name" toolparamdescription="Full name of the visitor"></label>
      <div class="row"><label><span data-i18n="form.email"></span><input name="email" type="email" required autocomplete="email" toolparamdescription="Visitor's email address"></label>
      <label><span data-i18n="form.phone"></span><input name="phone" type="tel" autocomplete="tel" toolparamdescription="Optional phone or WhatsApp number with country code"></label></div>
      <div class="row"><label><span data-i18n="form.company"></span><input name="company" autocomplete="organization" toolparamdescription="Optional company or organisation"></label>
      <label><span data-i18n="form.purpose"></span><select name="purpose" toolparamdescription="Why they are visiting: Hire (wants to hire the team), Browsing, Job (looking for a job) or Partnership">
        <option value="Hire" data-i18n="purpose.hire"></option><option value="Browsing" data-i18n="purpose.browse"></option>
        <option value="Job" data-i18n="purpose.job"></option><option value="Partnership" data-i18n="purpose.partner"></option></select></label></div>
      <label><span data-i18n="nav.home" class="sr-only"></span><select name="lang" id="gate-lang" aria-label="Language" toolparamdescription="Language for the website (en for English)">${LANGS.map(l => `<option value="${l.code}">${l.name}</option>`).join('')}</select></label>
      <p class="form-error" aria-live="polite"></p>
      <button class="btn btn-ink" type="submit" data-i18n="gate.enter"></button>
      <p class="form-note" data-i18n="gate.privacy"></p>
    </form></div>`;
  document.body.appendChild(g); applyI18n(g);
  const gl = g.querySelector('#gate-lang'); gl.value = getLang();
  gl.addEventListener('change', () => { setLang(gl.value); document.getElementById('lang-select').value = gl.value; });
  setTimeout(() => requestAnimationFrame(() => g.querySelector('input')?.focus({ preventScroll: true })), 60); // after the popup has painted
  g.querySelector('form').addEventListener('submit', async e => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target)); const err = g.querySelector('.form-error');
    if (!fd.name.trim() || !/^\S+@\S+\.\S{2,}$/.test(fd.email)) { err.textContent = t('toast.error'); return; }
    try {
      await api('/api/visitor', { method: 'POST', body: { ...fd, country: Intl.DateTimeFormat().resolvedOptions().timeZone } });
      try { localStorage.setItem('ad.visitor', '1'); localStorage.setItem('ad.visitorName', fd.name); } catch { /* ignore */ }
      g.remove(); document.body.classList.remove('gated'); track('pageview');
      window.dispatchEvent(new CustomEvent('gate:passed', { detail: fd }));
    } catch (ex) { err.textContent = ex.message; }
  });
}

// Back-to-top arrow: shows once the visitor has scrolled down, smooth scroll to the top (instant with reduced motion)
function toTop() {
  if (document.getElementById('to-top')) return;
  const b = Object.assign(document.createElement('button'), { id: 'to-top', type: 'button', className: 'to-top' });
  b.setAttribute('aria-label', 'Back to top'); b.title = 'Back to top';
  b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
  b.addEventListener('click', () => { scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); document.querySelector('.brand')?.focus({ preventScroll: true }); });
  document.body.appendChild(b);
  let raf = 0; const upd = () => { raf = 0; b.classList.toggle('show', scrollY > innerHeight * .8); };
  addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(upd); }, { passive: true }); upd();
}
const yieldTask = () => new Promise(r => setTimeout(r, 0));
export async function boot({ assistant = true, gate: useGate = false } = {}) { // the "Welcome in" form at the start is switched off (owner decision, Jan 2027)
  applyTheme();
  checkVisitor(); // start now, in parallel
  const assistantMod = assistant ? import('./assistant.js').catch(e => (console.warn('[assistant]', e.message), null)) : null; // download early
  await Promise.all([loadSite(), langReady]); // site data (cached) + the visitor's language file, in parallel
  header(); await yieldTask(); footer(); applyI18n(); autoFormat(document); await yieldTask(); // short steps keep the page responsive while it starts
  import('./money.js').then(m => m.localizePrices()).catch(() => {}); // prices in the visitor's currency
  addEventListener('site:updated', () => { document.querySelector('.site-footer')?.remove(); footer(); applyI18n(document.querySelector('.site-footer')); });
  loaderDone(); toTop();
  import('./motion.js').then(m => m.initMotion()).catch(e => console.warn('[motion]', e.message));
  if (useGate) await gate();
  if (!document.body.classList.contains('gated')) track('pageview');
  document.addEventListener('click', e => {
    const a = e.target.closest('a, button'); if (!a || a.closest('.gate')) return;
    if (a.dataset.track) track(a.dataset.trackType || 'click', { target: a.dataset.track, projectId: a.dataset.project });
  });
  if (assistant) {
    const start = () => assistantMod.then(m => m && m.initAssistant()).catch(e => console.warn('[assistant] not started:', e.message));
    if (document.body.classList.contains('gated')) window.addEventListener('gate:passed', start, { once: true }); else start();
  }
}

export function lightbox(src) {
  const lb = document.createElement('div'); lb.className = 'lightbox'; lb.innerHTML = `<img src="${esc(src)}" alt="">`;
  lb.addEventListener('click', () => lb.remove()); document.addEventListener('keydown', function k(e) { if (e.key === 'Escape') { lb.remove(); document.removeEventListener('keydown', k); } });
  document.body.appendChild(lb);
}

export function projectCard(p, i = 9) { // the first cards load at once (they are the first thing seen), the rest when scrolled to
  const media = p.thumb || p.poster || (p.images && p.images[0]);
  return `<a class="project-card" href="/project?id=${encodeURIComponent(p.id)}" data-track="${esc(p.title)}" data-track-type="click" data-project="${esc(p.id)}">
    <div class="project-media">${media ? `<img src="${esc(media)}" alt="" ${i < 3 ? `fetchpriority="${i === 0 ? 'high' : 'auto'}"` : 'loading="lazy"'} decoding="async">` : `<div class="halftone" style="height:100%;background-color:var(--taxi)"></div>`}
      <span class="badge ${p.category === 'client' ? 'client' : ''}">${t(p.category === 'client' ? 'projects.client' : 'projects.personal')}</span></div>
    <div class="project-body"><h3>${esc(p.title)}</h3><p>${esc(p.summary)}</p>
      <div class="chips">${(p.tags || []).slice(0, 4).map(x => `<span class="chip">${esc(x)}</span>`).join('')}</div></div></a>`;
}

// Proof panel for client work (same markup as trustMarkup() in server.js)
export function trustHtml(p) {
  const tr = p.trust; if (p.category !== 'client' || !tr) return '';
  const facts = (tr.facts || []).filter(f => Array.isArray(f) && f[0] && f[1]), done = (tr.delivered || []).filter(Boolean);
  if (!facts.length && !done.length) return '';
  return `<section class="block trust-box" aria-labelledby="trust-h"><div class="trust-head"><span class="trust-seal" aria-hidden="true">✓</span><div><h2 id="trust-h">Verified client work</h2><p>A real project for a real company. The details below can be checked with the client and on the live site.</p></div></div>
      ${facts.length ? `<dl class="trust-facts">${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
      ${done.length ? `<h3 class="h-sm">What we delivered</h3><ul class="trust-list">${done.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</section>`;
}

// facts and points for the panel on a project page without client details (same in site.js and server.js)
function glanceOf(p) {
  if (p.category === 'client' && p.trust) return null;
  const pts = String(p.body || '').replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+(?=[A-Z"(])/).map(s => s.trim().replace(/\.$/, '')).filter(s => s.length > 12).slice(0, 8);
  const live = /^https?:\/\//i.test(p.live || ''), gh = /^https?:\/\//i.test(p.github || '');
  const facts = [['Type', (p.tags || []).slice(0, 2).join(', ') || (p.category === 'client' ? 'Client project' : 'Own product')],
    ['Year', p.year ? String(p.year) : ''], ['Built with', (p.stack || []).slice(0, 4).join(', ')],
    ['Status', live && gh ? 'Live demo and open source code' : live ? 'Live demo online' : gh ? 'Open source on GitHub' : p.video ? 'Demo video available' : 'Built and tested'],
    ['Made by', p.category === 'client' && p.client ? 'Abhi Developers for ' + p.client : 'Abhi Developers']].filter(f => f[1]);
  return { facts, points: pts.length >= 2 ? pts : [] };
}
function glanceMarkup(p) {
  const g = glanceOf(p); if (!g) return '';
  return `<section class="block trust-box glance-box" aria-labelledby="glance-h"><div class="trust-head"><span class="trust-seal" aria-hidden="true">✓</span><div><h2 id="glance-h">Project at a glance</h2><p>What it is, what it does and what it is built with.</p></div></div>
      <dl class="trust-facts">${g.facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      ${g.points.length ? `<h3 class="h-sm">What it does</h3><ul class="trust-list">${g.points.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</section>`;
}
// the plain description paragraph is shown only when the panel did not already list it
const showBody = p => !!p.body && !(glanceOf(p) || { points: [] }).points.length;
export { glanceMarkup, showBody };
// The All view of the projects page: one folder per kind, client work first (same as foldersHtml() in server.js)
const FOLDERS = [['client', 'Client projects', 'Work delivered for real companies, with proof you can check.'], ['personal', 'Personal projects', 'Products and experiments we built ourselves.']];
export function projectFolders(list) {
  let i = 0; return FOLDERS.map(([k, name, note]) => { const items = list.filter(p => p.category === k); if (!items.length) return '';
    return `<div class="pf-folder pf-folder-${k}"><span class="pf-folder-ico" aria-hidden="true"></span><div><h3>${name} <span class="pff-count">${items.length}</span></h3><p>${note}</p></div><a class="btn btn-sm" href="/projects?category=${k}">Open folder</a></div>` + items.map(p => projectCard(p, i++)).join(''); }).join('');
}
