// Shared portal shell: auth guard, sidebar, router, charts, heatmap, chat, realtime stream.
import { api as baseApi, esc, toast } from '../site.js';
// every change made in a portal (save, assign, approve…) updates the menu numbers right away
const api = async (url, opts) => { const r = await baseApi(url, opts); if (opts && opts.method && opts.method !== 'GET' && window.__recount) setTimeout(window.__recount, 250); return r; };
import { applyI18n, LANGS, getLang, setLang, ready as langReady } from '../i18n.js';
import { SITE } from '../site-config.js';
export { api, esc, toast };
import { fmt, autoFormat } from '../format.js';
import { applyTheme, mountPicker } from '../theme.js';
export { fmt };

export const fmtDate = (s) => s ? new Date(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
export const fmtTime = (s) => s ? new Date(s).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
export const ago = (s) => { const d = (Date.now() - new Date(s)) / 1000; if (d < 60) return 'now'; if (d < 3600) return Math.floor(d / 60) + 'm'; if (d < 86400) return Math.floor(d / 3600) + 'h'; return Math.floor(d / 86400) + 'd'; };
export const status = (s) => `<span class="status ${esc(s)}">${esc(String(s || '').replace('_', ' '))}</span>`;
export const can = (u, p) => u.role === 'admin' || (u.permissions || []).includes(p);

/** Boot a portal: checks the session + role, draws the sidebar, routes between sections. */
export async function portal({ role, sections }) {
  applyTheme();
  await langReady;
  let me;
  try { me = (await api('/api/auth/me')).user; } catch { me = null; }
  if (!me) { location.href = '/login'; return; }
  if (role && me.role !== role && !(role !== 'client' && me.role === 'admin')) { location.href = `/portal/${me.role}.html`; return; }
  let visible = sections.filter(s => !s.perm || can(me, s.perm));
  // a starter or admin-set password must be replaced before anything else
  if (me.mustChangePw && visible.some(s => s.id === 'settings')) visible = visible.filter(s => s.id === 'settings');
  document.body.className = 'portal';
  document.body.innerHTML = `
    <aside class="side" id="side">
      <a class="brand" href="/"><span class="brand-mark">${SITE.mark}</span><span>${SITE.brand}</span></a>
      <div class="who"><span class="who-av" aria-hidden="true">${esc(String(me.name || '?').trim().split(/\s+/).map(w => w[0]).filter((c, i, a) => i === 0 || i === a.length - 1).join('').toUpperCase())}</span>
        <div class="who-txt"><strong title="${esc(me.name)}">${esc(me.name)}</strong><span class="who-mail" title="${esc(me.email)}">${esc(me.email)}</span></div>
        <span class="role">${esc(me.role)}${me.title ? ' · ' + esc(me.title) : ''}</span></div>
      <nav aria-label="Portal">${navHtml(visible)}</nav>
      <div class="bottom">
        <select class="select" id="p-lang" aria-label="Language">${LANGS.map(l => `<option value="${l.code}">${l.name}</option>`).join('')}</select>
        <a href="/">← Website</a><button id="p-theme" class="theme-btn" aria-label="Theme: colours and dark mode"><span class="tdot" aria-hidden="true"></span>Theme</button><button id="p-logout">Sign out</button></div>
    </aside>
    <main class="main" id="main"><div class="topbar"><button class="icon-btn mobile-nav" id="p-menu" aria-label="Menu" aria-controls="side" aria-expanded="false">☰</button><h1 id="p-title"></h1><div id="p-actions" class="row-actions"></div></div><p id="p-help" class="p-help" hidden></p><div id="view"></div></main>`;
  autoFormat(document);
  import('../money.js').then(m => m.localizePrices()).catch(() => {});
  const langSel = document.getElementById('p-lang'); langSel.value = getLang(); langSel.onchange = () => setLang(langSel.value);
  document.getElementById('p-logout').onclick = async () => { await api('/api/auth/logout', { method: 'POST' }); location.href = '/login'; };
  mountPicker(document.getElementById('p-theme'), { placement: 'above' });
  const side = document.getElementById('side'), menuBtn = document.getElementById('p-menu');
  const scrim = Object.assign(document.createElement('div'), { className: 'side-scrim' }); document.body.appendChild(scrim);
  const setMenu = open => { side.classList.toggle('open', open); scrim.classList.toggle('show', open); menuBtn.setAttribute('aria-expanded', open); document.body.classList.toggle('menu-open', open); };
  menuBtn.onclick = () => setMenu(!side.classList.contains('open'));
  scrim.onclick = () => setMenu(false);
  addEventListener('keydown', e => { if (e.key === 'Escape' && side.classList.contains('open')) { setMenu(false); menuBtn.focus(); } });
  // swipe left on the menu to close it (phones)
  let sx = null; side.addEventListener('touchstart', e => { sx = e.touches[0].clientX; }, { passive: true });
  side.addEventListener('touchend', e => { if (sx !== null && sx - e.changedTouches[0].clientX > 60) setMenu(false); sx = null; });
  const ctx = { me, view: document.getElementById('view'), actions: document.getElementById('p-actions'), stream: openStream(), go, refresh: () => go(current) };
  let current = null;
  async function go(id) {
    const sec = visible.find(s => s.id === id) || visible[0]; current = sec.id;
    history.replaceState(null, '', '#' + sec.id);
    document.querySelectorAll('[data-sec]').forEach(b => b.setAttribute('aria-current', b.dataset.sec === sec.id ? 'page' : 'false'));
    document.getElementById('p-title').textContent = sec.label; { const h = document.getElementById('p-help'); h.textContent = sec.help || ''; h.hidden = !sec.help; } document.title = sec.label + ' — ' + SITE.brand;
    ctx.actions.innerHTML = ''; ctx.view.innerHTML = '<div class="spinner"></div>';
    document.getElementById('side').classList.remove('open'); document.querySelector('.side-scrim')?.classList.remove('show'); document.body.classList.remove('menu-open'); document.getElementById('p-menu')?.setAttribute('aria-expanded', 'false');
    ctx.cleanup && ctx.cleanup(); ctx.cleanup = null;
    try { await sec.render(ctx); applyI18n(ctx.view); import('../motion.js').then(m => m.animate(ctx.view)).catch(() => {}); } catch (e) { ctx.view.innerHTML = `<div class="empty-state">${esc(e.message)}</div>`; }
  }
  document.querySelectorAll('[data-sec]').forEach(b => b.onclick = () => go(b.dataset.sec));
  document.querySelectorAll('.nav-group-toggle').forEach(b => b.onclick = () => { const g = b.closest('.nav-group'); const open = g.classList.toggle('open'); b.setAttribute('aria-expanded', open); try { localStorage.setItem('nav.' + g.dataset.group, open ? '1' : '0'); } catch { /* ignore */ } });
  go(me.mustChangePw ? 'settings' : location.hash.slice(1));
  liveUpdates(ctx, () => current, go, visible);
  addEventListener('hashchange', () => { const h = location.hash.slice(1); if (h && h !== current && visible.some(s => s.id === h)) go(h); });
  if (me.mustChangePw) toast('Choose a new password to continue. The other sections open after that.');
  return ctx;
}

// Sidebar: sections with a `group` are shown under a small heading; groups other than the first can be folded away.
function navHtml(list) {
  const btn = s => `<button data-sec="${s.id}"><span aria-hidden="true">${s.icon}</span><span class="nav-label">${s.label}</span><span class="count" data-badge="${s.id}" hidden></span></button>`;
  if (!list.some(s => s.group)) return list.map(btn).join('');
  const groups = []; for (const s of list) { const g = s.group || 'Main'; let x = groups.find(y => y.name === g); if (!x) groups.push(x = { name: g, items: [] }); x.items.push(s); }
  return groups.map((g, i) => { let open = i === 0 || g.open; try { const v = localStorage.getItem('nav.' + g.name); if (v !== null && i) open = v === '1'; } catch { /* ignore */ }
    return i === 0 ? `<div class="nav-group open" data-group="${esc(g.name)}">${g.items.map(btn).join('')}</div>`
      : `<div class="nav-group ${open ? 'open' : ''}" data-group="${esc(g.name)}"><button class="nav-group-toggle" type="button" aria-expanded="${open}">${esc(g.name)}<span class="count" data-gcount hidden></span></button><div class="nav-group-items">${g.items.map(btn).join('')}</div></div>`; }).join('');
}
// Live portal: number badges on the menu, a pop-up for each new event, and the open page refreshes itself.
// Works over the live stream and, as a back-up (some hosts hold streams back), by checking the counts every 20 seconds.
function liveUpdates(ctx, currentId, go, visible) {
  let counts = {}, first = true, tm = null;
  const box = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'p-notes', role: 'status' })); box.setAttribute('aria-live', 'polite');
  const busy = () => document.querySelector('.drawer') || (document.activeElement && ctx.view.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName));
  const refresh = id => { if (id && id !== currentId()) return; clearTimeout(tm); tm = setTimeout(() => { if (busy()) { refresh(id); return; } if (currentId() !== 'messages') ctx.refresh(); }, 700); };
  const note = (title, body, section) => {
    const n = document.createElement('div'); n.className = 'p-note';
    n.innerHTML = `<div><b>${esc(title)}</b>${body ? `<span>${esc(body)}</span>` : ''}</div>${section && visible.some(s => s.id === section) ? `<button class="btn btn-xs btn-taxi" type="button">Open</button>` : ''}<button class="p-note-x" type="button" aria-label="Dismiss">✕</button>`;
    n.querySelector('.btn')?.addEventListener('click', () => { n.remove(); go(section); });
    n.querySelector('.p-note-x').onclick = () => n.remove();
    box.prepend(n); setTimeout(() => n.classList.add('show'), 10); setTimeout(() => { n.classList.remove('show'); setTimeout(() => n.remove(), 400); }, 9000);
    while (box.children.length > 4) box.lastElementChild.remove();
  };
  const paint = () => { let total = 0;
    document.querySelectorAll('[data-badge]').forEach(c => { const n = counts[c.dataset.badge] || 0; c.textContent = n > 99 ? '99+' : n; c.hidden = !n; total += n; });
    document.querySelectorAll('.nav-group').forEach(g => { const c = g.querySelector('[data-gcount]'); if (!c) return; const n = [...g.querySelectorAll('[data-badge]')].reduce((a, x) => a + (counts[x.dataset.badge] || 0), 0); c.textContent = n; c.hidden = !n; });
    document.title = (total ? `(${total}) ` : '') + document.title.replace(/^\(\d+\+?\) /, '');
    const mb = document.getElementById('p-menu'); if (mb) { let b = mb.querySelector('.menu-badge'); if (!b) b = mb.appendChild(Object.assign(document.createElement('span'), { className: 'menu-badge' })); b.textContent = total > 99 ? '99+' : total; b.hidden = !total; } };
  const load = async () => { try { const c = await api('/api/notifications/counts');
    if (!first) for (const k of Object.keys(c)) if ((c[k] || 0) > (counts[k] || 0)) refresh(k);
    counts = c; first = false; paint(); } catch { /* signed out or offline */ } };
  load(); setInterval(load, 20000); window.__recount = load;
  const KIND = { 'orders.changed': ['orders', 'overview', 'projects'], lead: ['inquiries', 'overview'], 'users.pending': ['team'], 'site.changed': ['site'], 'agency.notice': ['meetings', 'agency', 'followups'] };
  ctx.stream.on(d => {
    if (d.kind === 'notify' && d.note) { note(d.note.title, d.note.body, d.note.section); refresh(d.note.section); }
    if (d.kind === 'message' && d.message && d.message.from !== ctx.me.id && currentId() !== 'messages') note(`New message from ${d.message.fromName}`, String(d.message.text || '').slice(0, 90), 'messages');
    if (d.kind === 'agency.notice' && d.notice) note(d.notice.title, d.notice.body, d.notice.link);
    (KIND[d.kind] || []).forEach(refresh);
    if (d.kind !== 'event') { clearTimeout(load._t); load._t = setTimeout(load, 400); }
  });
  ctx.notify = note;
}

// realtime events (SSE) with a tiny pub/sub
function openStream() {
  const subs = new Set();
  let es;
  const connect = () => { es = new EventSource('/api/stream'); es.onmessage = (e) => { try { const d = JSON.parse(e.data); subs.forEach(f => f(d)); } catch { /* ignore */ } }; };
  connect();
  return { on(f) { subs.add(f); return () => subs.delete(f); } };
}

// ---------------- charts (SVG, no dependencies) ----------------
const PAL = ['#F2B200', '#2C6BE0', '#111111', '#E8412C', '#2E9E5B', '#8A5CF6', '#6B7280'];
export function lineChart(series, labels, { h = 220 } = {}) {
  const w = 640, pad = { l: 34, r: 10, t: 10, b: 24 };
  const max = Math.max(1, ...series.flatMap(s => s.values));
  const nice = Math.ceil(max / 4) * 4 || 4;
  const x = i => pad.l + (i / Math.max(1, labels.length - 1)) * (w - pad.l - pad.r);
  const y = v => h - pad.b - (v / nice) * (h - pad.t - pad.b);
  const grid = [0, .25, .5, .75, 1].map(f => `<line x1="${pad.l}" x2="${w - pad.r}" y1="${y(nice * f)}" y2="${y(nice * f)}" stroke="currentColor" stroke-opacity=".1"/><text x="${pad.l - 6}" y="${y(nice * f) + 3}" text-anchor="end">${Math.round(nice * f)}</text>`).join('');
  const ticks = labels.map((l, i) => i % Math.ceil(labels.length / 6) === 0 ? `<text x="${x(i)}" y="${h - 6}" text-anchor="middle">${esc(l.slice(5))}</text>` : '').join('');
  const lines = series.map((s, si) => {
    const pts = s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ');
    const col = s.color || PAL[si];
    return `${si === 0 ? `<polygon points="${x(0)},${y(0)} ${pts} ${x(s.values.length - 1)},${y(0)}" fill="${col}" fill-opacity=".14"/>` : ''}<polyline points="${pts}" fill="none" stroke="${col}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>
      ${s.values.map((v, i) => `<circle cx="${x(i)}" cy="${y(v)}" r="7" fill="transparent"><title>${esc(s.name)} ${esc(labels[i])}: ${v}</title></circle>`).join('')}`;
  }).join('');
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(series.map(s => s.name).join(', '))} over time">${grid}${ticks}${lines}</svg>
    <div class="legend">${series.map((s, i) => `<span><i style="background:${s.color || PAL[i]}"></i>${esc(s.name)}</span>`).join('')}</div>`;
}
export function barChart(items, { h = 220, color = PAL[0] } = {}) {
  if (!items.length) return '<p class="muted">No data yet.</p>';
  const w = 640, rowH = Math.min(30, (h - 10) / items.length), max = Math.max(1, ...items.map(i => i.value));
  const lw = 170;
  return `<svg class="chart" viewBox="0 0 ${w} ${items.length * rowH + 6}" role="img" aria-label="Bar chart">${items.map((it, i) => {
    const bw = (it.value / max) * (w - lw - 50);
    return `<text x="${lw - 8}" y="${i * rowH + rowH / 2 + 4}" text-anchor="end" style="font-size:11px">${esc(it.label.slice(0, 26))}</text>
      <rect x="${lw}" y="${i * rowH + 4}" width="${Math.max(2, bw)}" height="${rowH - 8}" rx="4" fill="${it.color || color}"><title>${esc(it.label)}: ${it.value}</title></rect>
      <text x="${lw + bw + 6}" y="${i * rowH + rowH / 2 + 4}" style="font-weight:800">${it.value}</text>`;
  }).join('')}</svg>`;
}
export function donut(obj) {
  const entries = Object.entries(obj).filter(([, v]) => v > 0); const total = entries.reduce((a, [, v]) => a + v, 0);
  if (!total) return '<p class="muted">No data yet.</p>';
  let a0 = -Math.PI / 2; const R = 70, r = 44, cx = 90, cy = 90;
  const arcs = entries.map(([k, v], i) => {
    const a1 = a0 + (v / total) * Math.PI * 2 - .0001; const large = a1 - a0 > Math.PI ? 1 : 0;
    const p = (ang, rad) => `${cx + Math.cos(ang) * rad},${cy + Math.sin(ang) * rad}`;
    const d = `M${p(a0, R)} A${R},${R} 0 ${large} 1 ${p(a1, R)} L${p(a1, r)} A${r},${r} 0 ${large} 0 ${p(a0, r)}Z`;
    a0 = a1 + .0001; return `<path d="${d}" fill="${PAL[i % PAL.length]}" stroke="var(--surface)" stroke-width="2"><title>${esc(k)}: ${v}</title></path>`;
  }).join('');
  return `<div style="display:flex;gap:1rem;align-items:center;flex-wrap:wrap"><svg viewBox="0 0 180 180" width="160" role="img" aria-label="Breakdown">${arcs}<text x="90" y="96" text-anchor="middle" style="font:400 26px var(--display);fill:currentColor">${total}</text></svg>
    <div class="legend" style="display:grid;gap:.3rem">${entries.map(([k, v], i) => `<span><i style="background:${PAL[i % PAL.length]}"></i>${esc(k)} — ${v}</span>`).join('')}</div></div>`;
}
/** GitHub-style contribution map: days = [{date, count}] (oldest first). */
export function heatmap(days) {
  const first = new Date(days[0].date); const pad = first.getDay();
  const cells = Array(pad).fill('<i style="visibility:hidden"></i>');
  const max = Math.max(1, ...days.map(d => d.count));
  for (const d of days) {
    const l = d.count === 0 ? 0 : Math.min(4, Math.ceil(d.count / max * 4));
    cells.push(`<i data-l="${l}" title="${d.count} contribution${d.count === 1 ? '' : 's'} on ${d.date}"></i>`);
  }
  const weeks = Math.ceil(cells.length / 7); const months = [];
  let lastM = -1;
  for (let wk = 0; wk < weeks; wk++) {
    const idx = wk * 7 - pad; const d = days[Math.max(0, idx)]; const m = d ? new Date(d.date).getMonth() : lastM;
    months.push(m !== lastM && d ? `<span>${new Date(d.date).toLocaleString(undefined, { month: 'short' })}</span>` : '<span></span>'); lastM = m;
  }
  const total = days.reduce((a, d) => a + d.count, 0);
  return `<p style="margin:0 0 .6rem;font-weight:800">${total} contributions in the last year</p>
    <div class="heat-wrap"><div class="heat-months">${months.join('')}</div><div class="heat" role="img" aria-label="${total} contributions in the last year">${cells.join('')}</div></div>
    <div class="heat-legend">Less <i style="background:var(--surface-2)"></i><i style="background:#FFE7A3"></i><i style="background:#FFD45C"></i><i style="background:#F2B200"></i><i style="background:#8A6200"></i> More</div>`;
}

// ---------------- drawer ----------------
export function drawer(title, html) {
  const scrim = document.createElement('div'); scrim.className = 'scrim';
  const d = document.createElement('aside'); d.className = 'drawer'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true');
  d.innerHTML = `<div class="drawer-head"><h2>${esc(title)}</h2><button class="icon-btn" data-close aria-label="Close">✕</button></div>${html}`;
  const close = () => { d.remove(); scrim.remove(); document.removeEventListener('keydown', esc_); };
  const esc_ = (e) => e.key === 'Escape' && close();
  scrim.onclick = close; d.querySelector('[data-close]').onclick = close; document.addEventListener('keydown', esc_);
  document.body.append(scrim, d); applyI18n(d);
  setTimeout(() => d.querySelector('input,textarea,select,button:not([data-close])')?.focus(), 30);
  return { el: d, close };
}

/** A small form in a side panel instead of the browser's prompt() (which some browsers and in-app views block). Resolves to the text, or null. */
export function ask(title, label, { value = '', type = 'text', placeholder = '', required = true } = {}) {
  return new Promise(resolve => {
    let done = false; const d = drawer(title, `<form class="form" id="ask-f"><label>${esc(label)}<input name="v" type="${esc(type)}" value="${esc(value)}" placeholder="${esc(placeholder)}" ${required ? 'required' : ''} ${type === 'number' ? 'step="any" min="0"' : ''}></label><div class="row-actions"><button class="btn btn-ink">OK</button><button class="btn" type="button" id="ask-x">Cancel</button></div></form>`);
    const finish = v => { if (done) return; done = true; d.close(); resolve(v); };
    d.el.querySelector('#ask-f').onsubmit = e => { e.preventDefault(); finish(e.target.v.value.trim() || null); };
    d.el.querySelector('#ask-x').onclick = () => finish(null);
    new MutationObserver((m, o) => { if (!d.el.isConnected) { o.disconnect(); finish(null); } }).observe(document.body, { childList: true });
  });
}
export async function upload(file, url = '/api/admin/upload') {
  const r = await fetch(url, { method: 'POST', headers: { 'X-Filename': encodeURIComponent(file.name) }, body: file });
  const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Upload failed');
  if (url === '/api/admin/upload' && /^image\/(png|jpeg|webp)$/.test(file.type) && file.size > 120e3) makeThumb(file, d.url).catch(() => {}); // small copy for fast pages
  return d.url;
}
// a light WebP copy (max 960 px wide) that cards and pages show; the original stays for full-size viewing
async function makeThumb(file, forUrl) {
  const bmp = await createImageBitmap(file); const s = Math.min(1, 960 / bmp.width);
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * s), height: Math.round(bmp.height * s) });
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise(r => c.toBlob(r, 'image/webp', .8)); if (!blob) return;
  await fetch('/api/admin/upload', { method: 'POST', headers: { 'X-Filename': 'thumb.webp', 'X-Thumb-For': forUrl }, body: blob });
}
export function csv(rows, name) {
  if (!rows.length) return toast('Nothing to export');
  const keys = Object.keys(rows[0]);
  const body = [keys.join(','), ...rows.map(r => keys.map(k => `"${String(typeof r[k] === 'object' ? JSON.stringify(r[k]) : r[k] ?? '').replace(/"/g, '""')}"`).join(','))].join('\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([body], { type: 'text/csv' })); a.download = name; a.click();
}

// ---------------- chat ----------------
export async function chatView(ctx, { allowNew = false, initialThread } = {}) {
  const { me, view } = ctx;
  view.innerHTML = `<div class="chat"><div class="threads" id="threads" aria-label="Conversations"></div>
    <section class="convo" aria-live="polite"><div class="convo-head" id="convo-head">Pick a conversation</div><div class="msgs" id="msgs"></div>
    <form class="compose" id="compose" hidden><label class="btn btn-sm" style="cursor:pointer" title="Attach file">📎<input type="file" id="attach" hidden accept="image/*,.pdf,.zip,.txt"></label>
      <textarea name="text" rows="1" placeholder="Write a message… (Shift+Enter for a new line)" aria-label="Message" maxlength="4000"></textarea><button class="btn btn-ink btn-sm">Send</button></form></section></div>`;
  if (allowNew) ctx.actions.innerHTML = `<button class="btn btn-taxi btn-sm" id="new-thread">New conversation</button>`;
  let threads = [], active = initialThread || null;
  const box = view.querySelector('#msgs');
  const ROLE = { client: 'Client', employee: 'Team', admin: 'Admin', agent: 'Automatic' };
  const ini = n => String(n || '?').trim().split(/\s+/).map(w => w[0]).filter((c, i, a) => i === 0 || i === a.length - 1).join('').toUpperCase();
  const day = d => { const x = new Date(d), t = new Date(); const y = new Date(t); y.setDate(t.getDate() - 1);
    return x.toDateString() === t.toDateString() ? 'Today' : x.toDateString() === y.toDateString() ? 'Yesterday' : x.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }); };
  const renderMsgs = (list) => {
    let lastDay = '', lastFrom = '';
    box.innerHTML = list.map(m => {
      const mine = m.from === me.id, dd = day(m.at), sep = dd !== lastDay ? `<div class="msg-day"><span>${dd}</span></div>` : '';
      const head = (mine || (lastFrom === m.from && !sep)) ? '' : `<div class="msg-who"><span class="msg-av ${esc(m.fromRole)}">${m.fromRole === 'agent' ? '✧' : esc(ini(m.fromName))}</span><b>${esc(m.fromName)}</b><span class="msg-role ${esc(m.fromRole)}">${ROLE[m.fromRole] || esc(m.fromRole)}</span></div>`;
      lastDay = dd; lastFrom = m.from;
      const att = m.attachment ? (/\.(png|jpe?g|webp|gif)$/i.test(m.attachment) ? `<a href="${esc(m.attachment)}" target="_blank" rel="noopener"><img src="${esc(m.attachment)}" alt="Attachment" loading="lazy"></a>` : `<a class="msg-file" href="${esc(m.attachment)}" target="_blank" rel="noopener">📎 ${esc(m.text || 'Attachment')}</a>`) : '';
      return `${sep}<div class="msg-row ${mine ? 'me' : ''}">${head}<div class="msg ${mine ? 'me' : ''} ${m.fromRole === 'agent' ? 'agent' : ''}">${m.attachment && !/\.(png|jpe?g|webp|gif)$/i.test(m.attachment) ? '' : fmt(m.text)}${att}<small>${new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${mine && (m.readBy || []).length > 1 ? ' · Seen' : ''}</small></div></div>`;
    }).join('') || '<p class="muted" style="padding:1rem">No messages yet. Say hello.</p>';
    box.scrollTop = box.scrollHeight;
  };
  async function loadThreads() {
    threads = await api('/api/chat/threads');
    view.querySelector('#threads').innerHTML = threads.map(t => `<button data-t="${t.id}" aria-current="${t.id === active}"><strong>${esc(t.title)}${t.unread ? `<span class="unread">${t.unread}</span>` : ''}</strong>
      <span>${t.last ? esc(t.last.fromName + ': ' + t.last.text) : 'No messages yet'}</span><span>${esc(t.memberNames.join(', '))}</span></button>`).join('') || '<p class="muted" style="padding:1rem">No conversations yet.</p>';
    view.querySelectorAll('[data-t]').forEach(b => b.onclick = () => open(b.dataset.t));
  }
  async function open(id) {
    active = id; const t = threads.find(x => x.id === id); if (!t) return;
    view.querySelectorAll('[data-t]').forEach(b => b.setAttribute('aria-current', b.dataset.t === id));
    view.querySelector('#convo-head').innerHTML = `${esc(t.title)}<small>${esc(t.memberNames.join(', '))}</small>`;
    const watching = me.role === 'admin' && !(t.members || []).includes(me.id);
    view.querySelector('#compose').hidden = watching;
    view.querySelector('#watch-note')?.remove();
    if (watching) view.querySelector('#compose').insertAdjacentHTML('beforebegin', '<p class="watch-note" id="watch-note">You are watching this conversation between the client and the team. The assigned employee replies.</p>');
    renderMsgs(await api(`/api/chat/threads/${id}/messages`));
    loadThreads(); window.__recount && window.__recount(); // opened = read: update the menu number
  }
  const ta = view.querySelector('#compose textarea');
  ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 160) + 'px'; });
  ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); view.querySelector('#compose').requestSubmit(); } });
  let sending = false;
  view.querySelector('#compose').onsubmit = async (e) => {
    e.preventDefault(); if (sending) return;
    const inp = e.target.text; const text = inp.value.trim(); if (!text || !active) return;
    inp.value = ''; inp.style.height = 'auto'; sending = true;
    try { await api(`/api/chat/threads/${active}/messages`, { method: 'POST', body: { text } }); } catch (ex) { toast(ex.message); inp.value = text; } finally { sending = false; }
  };
  view.querySelector('#attach').onchange = async (e) => {
    const f = e.target.files[0]; if (!f || !active) return;
    try { const url = await upload(f, '/api/chat/upload?thread=' + encodeURIComponent(active)); await api(`/api/chat/threads/${active}/messages`, { method: 'POST', body: { text: f.name, attachment: url } }); } catch (ex) { toast(ex.message); }
  };
  if (allowNew) document.getElementById('new-thread').onclick = async () => {
    const title = await ask('New conversation', 'What is this conversation about?', { placeholder: 'Logo changes' }); if (!title) return;
    const t = await api('/api/chat/threads', { method: 'POST', body: { title } }); active = t.id; await loadThreads(); open(t.id);
  };
  const off = ctx.stream.on(async (d) => {
    if (d.kind === 'message') { if (d.message.threadId === active) { renderMsgs(await api(`/api/chat/threads/${active}/messages`)); window.__recount && window.__recount(); } loadThreads(); }
    if (d.kind === 'threads.changed') loadThreads();
  });
  ctx.cleanup = off;
  await loadThreads();
  if (active) open(active); else if (threads[0]) open(threads[0].id);
}

// order detail used by all portals
export function orderDetail(o, me, { team = [], onChange } = {}) {
  const isClient = me.role === 'client';
  const html = `
    <p>${status(o.status)} <span class="muted">${esc(o.service || '')} · ${esc(o.budget || '')}${o.deadline ? ' · due ' + esc(o.deadline) : ''}</span></p>
    <div class="progress" style="margin:.6rem 0 1rem"><span style="width:${o.progress || 0}%"></span></div>
    <p>${esc(o.details).replace(/\n/g, '<br>')}</p>
    ${o.quote ? `<p><strong>Quote:</strong> ${esc(o.quote)}</p>` : ''}
    ${o.estimate ? `<div class="panel" style="margin:.8rem 0"><h2>Estimate <small>${isClient ? '' : (o.estimate.sharedWithClient ? 'sent to client' : 'draft, not shared yet')}</small></h2>
      <table class="data"><tbody>${o.estimate.items.map(i => `<tr><td>${esc(i.label)}</td><td style="text-align:right">₹${Math.round(i.cost).toLocaleString('en-IN')}</td></tr>`).join('')}
      <tr><td><b>Total · ${o.estimate.weeks} weeks</b></td><td style="text-align:right"><b>₹${Math.round(o.estimate.total).toLocaleString('en-IN')}</b></td></tr></tbody></table>
      <div class="row-actions" style="margin-top:.6rem"><a class="btn btn-xs" href="/api/orders/${o.id}/estimate.pdf" target="_blank" rel="noopener">Estimate PDF</a>${o.contract ? `<a class="btn btn-taxi btn-xs" href="/api/orders/${o.id}/contract.pdf" target="_blank" rel="noopener">Agreement PDF</a>` : ''}</div></div>` : ''}
    ${isClient && o.status === 'quoted' ? `<button class="btn btn-taxi" data-act="accept">Accept quote and agreement</button> ` : ''}
    ${isClient && ['requested', 'quoted'].includes(o.status) ? `<button class="btn btn-sm" data-act="cancel">Cancel request</button>` : ''}
    ${!isClient ? `<div class="panel" style="margin-top:1rem"><h2>Manage</h2><div class="form">
      <div class="row"><label>Status<select id="o-status">${['requested', 'quoted', 'accepted', 'in_progress', 'review', 'delivered', 'cancelled'].map(s => `<option ${s === o.status ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
      <label>Progress (%)<input type="number" id="o-prog" min="0" max="100" value="${o.progress || 0}"></label></div>
      <div class="row"><label>Quote<input id="o-quote" placeholder="₹ 85,000 · 4 weeks" value="${esc(o.quote || '')}"></label><label>Add milestone<input id="o-ms" placeholder="Design approved"></label></div>
      ${me.role === 'admin' ? `<fieldset class="asg-box"><legend>Assigned team <small class="muted">tick who works on this project</small></legend><div class="checks">${team.filter(u => u.role !== 'admin' || (o.assignees || []).includes(u.id)).map(u => `<label><input type="checkbox" value="${u.id}" ${(o.assignees || []).includes(u.id) ? 'checked' : ''} class="o-asg"> ${esc(u.name)} <span class="muted">(${esc(u.title || u.role)})</span></label>`).join('') || '<p class="muted">No approved employees yet. Add one in People first.</p>'}</div></fieldset>` : ''}
      <button class="btn btn-ink" data-act="save">Save changes</button></div></div>` : ''}
    <h3>Milestones</h3><div class="milestones">${(o.milestones || []).map(m => `<label><input type="checkbox" ${m.done ? 'checked' : ''} ${isClient ? 'disabled' : ''} data-ms="${m.id}"> ${esc(m.text)}</label>`).join('') || '<p class="muted">No milestones yet.</p>'}</div>
    <h3 style="margin-top:1.2rem">Timeline</h3><ol class="timeline">${[...(o.timeline || [])].reverse().map(t => `<li>${esc(t.text)} <span class="muted">— ${esc(t.by || '')}</span><time>${fmtTime(t.at)}</time></li>`).join('')}</ol>
    <p style="margin-top:1rem"><a class="btn btn-sm" href="#messages" data-thread="${o.threadId}">Open project chat</a></p>`;
  const d = drawer(o.title, html);
  const put = async (body) => { try { await api('/api/orders/' + o.id, { method: 'PUT', body }); toast('Saved'); d.close(); onChange && onChange(); } catch (e) { toast(e.message); } };
  d.el.querySelector('[data-act="accept"]')?.addEventListener('click', () => put({ action: 'accept' }));
  d.el.querySelector('[data-act="cancel"]')?.addEventListener('click', () => put({ action: 'cancel' }));
  d.el.querySelector('[data-act="save"]')?.addEventListener('click', () => {
    const body = { status: d.el.querySelector('#o-status').value, progress: +d.el.querySelector('#o-prog').value };
    const q = d.el.querySelector('#o-quote').value.trim(); if (q && q !== o.quote) body.quote = q;
    const ms = d.el.querySelector('#o-ms').value.trim(); if (ms) body.milestone = ms;
    if (me.role === 'admin') body.assignees = [...d.el.querySelectorAll('.o-asg:checked')].map(c => c.value);
    put(body);
  });
  d.el.querySelectorAll('[data-ms]').forEach(c => c.onchange = () => api('/api/orders/' + o.id, { method: 'PUT', body: { toggleMilestone: c.dataset.ms } }));
  d.el.querySelector('[data-thread]').onclick = (e) => { e.preventDefault(); d.close(); window.__openThread = o.threadId; window.__portalGo && window.__portalGo('messages'); };
  return d;
}
