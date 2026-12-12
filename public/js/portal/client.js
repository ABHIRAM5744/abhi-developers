import { portal, api, esc, toast, ago, status, drawer, chatView, orderDetail } from './common.js';
import { settingsSection } from './admin.js';
import { SITE } from '../site-config.js';

let SECTORS = null;
const sectors = async () => SECTORS || (SECTORS = (await api('/api/sectors')).sectors);
async function requestForm(ctx, sectorId = '') {
  const secs = await sectors();
  const d = drawer('Start a new project', `<form class="form" id="rf">
    <label>Project title<input name="title" required placeholder="Booking website for my clinic"></label>
    <div class="row"><label>What do you need?<select name="service">${secs.map(x => `<optgroup label="${esc(x.name)}">${x.services.map(s => `<option ${x.id === sectorId && s === x.services[0] ? 'selected' : ''}>${esc(s)}</option>`).join('')}</optgroup>`).join('')}<option>Other</option></select></label><label>Budget<select name="budget">${SITE.budgets.map(s => `<option>${s}</option>`).join('')}</select></label></div>
    <div class="row"><label>Ideal deadline<input type="date" name="deadline"></label><label>Number of pages / screens<input type="number" name="pages" min="0" max="200" placeholder="e.g. 6"></label></div>
    <fieldset style="border:1.5px solid var(--border);border-radius:12px;padding:.7rem 1rem"><legend style="font-weight:800">Features you need</legend><div class="checks">
      ${[['login','User accounts / login'],['payments','Online payments'],['booking','Booking / appointments'],['admin','Admin dashboard'],['ai','AI chatbot / assistant'],['multilingual','Multiple languages'],['ecommerce','Online store'],['integrations','WhatsApp / CRM / API integrations'],['cms','Blog / content editing'],['3d','3D or advanced animation'],['seo','SEO and analytics']].map(([v, l]) => `<label><input type="checkbox" name="features" value="${v}"> ${l}</label>`).join('')}</div></fieldset>
    <fieldset style="border:1.5px solid var(--border);border-radius:12px;padding:.7rem 1rem"><legend style="font-weight:800">Platforms</legend><div class="checks">
      ${[['web','Web'],['android','Android'],['ios','iPhone']].map(([v, l]) => `<label><input type="checkbox" name="platforms" value="${v}" ${v === 'web' ? 'checked' : ''}> ${l}</label>`).join('')}</div></fieldset>
    <label>Describe it<textarea name="details" placeholder="Who is it for, what should it do, any sites you like…" required></textarea></label>
    <p class="form-error"></p><button class="btn btn-ink">Send request</button>
    <p class="muted" style="font-size:.85rem">The more you tick, the more accurate your quote. You'll get a quote and a draft agreement here, usually within one working day, and a chat with the team opens automatically.</p></form>`);
  d.el.querySelector('#rf').onsubmit = async e => { e.preventDefault(); const fd = new FormData(e.target);
    const body = { ...Object.fromEntries(fd), features: fd.getAll('features'), platforms: fd.getAll('platforms') };
    body.sector = (secs.find(x => x.services.includes(body.service)) || {}).id || '';
    try { await api('/api/orders', { method: 'POST', body }); d.close(); toast('Request sent'); ctx.go('projects'); } catch (ex) { e.target.querySelector('.form-error').textContent = ex.message; } };
}

const sections = [
  { id: 'projects', label: 'My projects', icon: '◧', async render(ctx) {
    ctx.actions.innerHTML = `<button class="btn btn-taxi btn-sm" id="new">Start a new project</button>`;
    document.getElementById('new').onclick = () => requestForm(ctx);
    const orders = await api('/api/orders');
    ctx.view.innerHTML = orders.length ? `<div class="cards">${orders.map(o => `<button class="order-card" data-o="${o.id}"><h3>${esc(o.title)}</h3><span class="muted">${esc(o.service)} · ${esc(o.budget)}</span>
      <div class="progress"><span style="width:${o.progress}%"></span></div><span>${status(o.status)} <span class="muted">${o.assigneeNames.length ? 'Team: ' + esc(o.assigneeNames.join(', ')) : 'Waiting for a team'} · ${ago(o.updatedAt)} ago</span></span>
      ${o.status === 'quoted' ? `<strong style="color:var(--hazard)">Quote ready: ${esc(o.quote)}. Open to accept.</strong>` : ''}</button>`).join('')}</div>`
      : `<div class="empty-state"><h2 style="font-size:var(--step-2)">What do you want to build?</h2><p>Websites, apps, chatbots, AI agents, automations — describe it and we'll send a quote.</p><button class="btn btn-taxi" id="new2">Start a new project</button></div>`;
    document.getElementById('new2')?.addEventListener('click', () => requestForm(ctx));
    ctx.view.querySelectorAll('[data-o]').forEach(b => b.onclick = () => orderDetail(orders.find(o => o.id === b.dataset.o), ctx.me, { onChange: ctx.refresh }));
    ctx.cleanup = ctx.stream.on(d => { if (d.kind === 'orders.changed') ctx.refresh(); });
  } },
  { id: 'services', label: 'Services', icon: '▦', async render(ctx) {
    const secs = await sectors();
    ctx.view.innerHTML = `<p class="muted" style="max-width:60ch">Our work is organised in five sectors. Pick one to start a request; you can combine sectors in the description.</p>
      <div class="sector-cards">${secs.map(x => `<article class="panel sector-card"><h2>${esc(x.name)}</h2><p class="muted">${esc(x.blurb)}</p><p>${x.services.map(s => `<span class="chip">${esc(s)}</span>`).join(' ')}</p><button class="btn btn-taxi btn-sm" data-sec="${x.id}">Start a request</button></article>`).join('')}</div>`;
    ctx.view.querySelectorAll('[data-sec]').forEach(b => b.onclick = () => requestForm(ctx, b.dataset.sec));
  } },
  { id: 'messages', label: 'Messages', icon: '✉', async render(ctx) { const t = window.__openThread; window.__openThread = null; await chatView(ctx, { allowNew: true, initialThread: t }); } },
  { id: 'call', label: 'Book a call', icon: '☎', async render(ctx) {
    ctx.view.innerHTML = `<div class="grid-2e"><div class="panel"><h2>Request a call</h2><form class="form" id="cf"><label>Best time to call<input name="preferredTime" required placeholder="Tomorrow 3–5 pm IST"></label><label>Phone<input name="phone" type="tel" value="${esc(ctx.me.phone || '')}" required></label><label>Topic<textarea name="message" style="min-height:90px"></textarea></label><button class="btn btn-ink">Request call</button></form></div>
      <div class="panel"><h2>Or reach us directly</h2><p><a href="mailto:${SITE.email}">${SITE.email}</a></p><p><a href="tel:${SITE.phoneHref}">${SITE.phone}</a></p><p><a href="${SITE.whatsapp}" target="_blank" rel="noopener">WhatsApp</a></p></div></div>`;
    ctx.view.querySelector('#cf').onsubmit = async e => { e.preventDefault(); try { await api('/api/contact', { method: 'POST', body: { ...Object.fromEntries(new FormData(e.target)), kind: 'call', name: ctx.me.name, email: ctx.me.email } }); toast('Call requested. We will ring you at that time.'); e.target.reset(); } catch (ex) { toast(ex.message); } };
  } },
  { id: 'settings', label: 'Account', icon: '⚙', render: settingsSection },
];
const ctx = await portal({ role: 'client', sections });
if (ctx) window.__portalGo = ctx.go;
