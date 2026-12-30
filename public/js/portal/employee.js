import { portal, api, ask, esc, toast, fmtDate, ago, status, barChart, lineChart, heatmap, drawer, chatView, orderDetail, can } from './common.js';
import { projectsSection, settingsSection } from './admin.js';
import { agentSection } from './agent.js';
import { siteSection } from './site-admin.js';
import { leadsSection, insightsSelfSection } from './insights.js';

const sections = [
  { id: 'overview', label: 'My dashboard', icon: '◎', async render(ctx) {
    const [s, tasks, orders] = await Promise.all([api('/api/me/stats'), api('/api/tasks'), api('/api/orders')]);
    const open = tasks.filter(t => t.status !== 'done');
    ctx.view.innerHTML = `<div class="kpis"><div class="kpi hot"><b>${s.contributions}</b><span>Contributions this year</span></div><div class="kpi"><b>${s.tasks.done}/${s.tasks.total}</b><span>Tasks done</span></div>
      <div class="kpi"><b>${s.tasks.hours}</b><span>Hours logged</span></div><div class="kpi"><b>${s.orders.active}</b><span>Active client projects</span></div><div class="kpi"><b>${s.orders.delivered}</b><span>Delivered</span></div><div class="kpi"><b>${s.messages}</b><span>Messages sent</span></div></div>
      <div class="panel"><h2>Contribution map</h2>${heatmap(s.heatmap)}</div>
      <div class="grid-2e"><div class="panel"><h2>Weekly activity</h2>${lineChart([{ name: 'Actions', values: s.weekly }], s.weekly.map((_, i) => `0000-0W${i + 1}`), { h: 180 })}</div>
        <div class="panel"><h2>Tasks by state</h2>${barChart([{ label: 'To do', value: tasks.filter(t => t.status === 'todo').length }, { label: 'Doing', value: tasks.filter(t => t.status === 'doing').length, color: '#2C6BE0' }, { label: 'Done', value: tasks.filter(t => t.status === 'done').length, color: '#2E9E5B' }])}</div></div>
      <div class="grid-2e"><div class="panel"><h2>Up next</h2>${open.slice(0, 6).map(t => `<p>${status(t.status)} ${esc(t.title)} ${t.due ? `<span class="muted">· due ${esc(t.due)}</span>` : ''}</p>`).join('') || '<p class="muted">No open tasks.</p>'}</div>
        <div class="panel"><h2>My client projects</h2>${orders.slice(0, 6).map(o => `<p>${status(o.status)} <strong>${esc(o.title)}</strong> <span class="muted">· ${esc(o.clientName || '')} · ${o.progress}%</span></p>`).join('') || '<p class="muted">The admin has not assigned you a client project yet.</p>'}</div></div>`;
  } },
  { id: 'insights', label: 'My insights (ML)', icon: '◬', render: insightsSelfSection },
  { id: 'agent', label: 'Studio agent', icon: '✧', perm: 'agent', render: agentSection },
  { id: 'tasks', label: 'My tasks', icon: '☑', async render(ctx) {
    const [tasks, orders] = await Promise.all([api('/api/tasks'), api('/api/orders')]);
    ctx.actions.innerHTML = `<button class="btn btn-taxi btn-sm" id="nt">New task</button>`;
    const col = (st, label) => `<div class="panel"><h2>${label} <small>${tasks.filter(t => t.status === st).length}</small></h2>${tasks.filter(t => t.status === st).map(t => `<div style="border:1.5px solid var(--border);border-radius:12px;padding:.7rem;margin-bottom:.5rem">
      <strong>${esc(t.title)}</strong><br><span class="muted" style="font-size:.8rem">${t.orderId ? esc((orders.find(o => o.id === t.orderId) || {}).title || '') + ' · ' : ''}${t.due ? 'due ' + esc(t.due) : ''} · ${t.hours}h</span>
      <div class="row-actions" style="margin-top:.4rem">${['todo', 'doing', 'done'].filter(s => s !== st).map(s => `<button class="btn btn-xs" data-mv="${t.id}" data-to="${s}">→ ${s}</button>`).join('')}<button class="btn btn-xs" data-h="${t.id}">+ hours</button></div></div>`).join('') || '<p class="muted">Empty</p>'}</div>`;
    ctx.view.innerHTML = `<div class="grid-2e" style="grid-template-columns:repeat(3,1fr)">${col('todo', 'To do')}${col('doing', 'Doing')}${col('done', 'Done')}</div>`;
    ctx.view.querySelectorAll('[data-mv]').forEach(b => b.onclick = async () => { await api('/api/tasks/' + b.dataset.mv, { method: 'PUT', body: { status: b.dataset.to } }); ctx.refresh(); });
    ctx.view.querySelectorAll('[data-h]').forEach(b => b.onclick = async () => { const h = parseFloat(await ask('Log hours', 'Hours to add', { value: '1', type: 'number' })); if (!h) return; const t = tasks.find(x => x.id === b.dataset.h); await api('/api/tasks/' + t.id, { method: 'PUT', body: { hours: t.hours + h } }); ctx.refresh(); });
    document.getElementById('nt').onclick = () => {
      const d = drawer('New task', `<form class="form" id="tf"><label>Task<input name="title" required></label><div class="row"><label>Client project<select name="orderId"><option value="">—</option>${orders.map(o => `<option value="${o.id}">${esc(o.title)}</option>`).join('')}</select></label><label>Due<input type="date" name="due"></label></div><button class="btn btn-ink">Add task</button></form>`);
      d.el.querySelector('#tf').onsubmit = async e => { e.preventDefault(); await api('/api/tasks', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); d.close(); ctx.refresh(); };
    };
  } },
  { id: 'orders', label: 'Client projects', icon: '◧', perm: 'orders', async render(ctx) {
    const orders = await api('/api/orders');
    ctx.view.innerHTML = orders.length ? `<div class="cards">${orders.map(o => `<button class="order-card" data-o="${o.id}"><h3>${esc(o.title)}</h3><span class="muted">${esc(o.clientName || '')} · ${esc(o.service)}</span><div class="progress"><span style="width:${o.progress}%"></span></div><span>${status(o.status)} <span class="muted">updated ${ago(o.updatedAt)} ago</span></span></button>`).join('')}</div>`
      : '<div class="empty-state">No client projects assigned to you yet. The admin assigns them.</div>';
    ctx.view.querySelectorAll('[data-o]').forEach(b => b.onclick = () => orderDetail(orders.find(o => o.id === b.dataset.o), ctx.me, { onChange: ctx.refresh }));
  } },
  { id: 'inquiries', label: 'My leads', icon: '☎', perm: 'inquiries', render: leadsSection },
  { id: 'messages', label: 'Chat', icon: '✉', perm: 'chat', async render(ctx) { const t = window.__openThread; window.__openThread = null; await chatView(ctx, { initialThread: t }); } },
  { id: 'projects', label: 'Website projects', icon: '▦', perm: 'projects.edit', render: projectsSection },
  { id: 'site', label: 'Site content', icon: '✎', perm: 'site.edit', render: siteSection },
  { id: 'settings', label: 'Account', icon: '⚙', async render(ctx) {
    await settingsSection(ctx);
    ctx.view.insertAdjacentHTML('afterbegin', `<div class="panel" style="max-width:520px"><h2>Your permissions</h2><p>${ctx.me.permissions.length ? ctx.me.permissions.map(p => `<span class="chip">${esc(p)}</span>`).join(' ') : 'None yet.'}</p><p class="muted">Only the admin can change these.</p></div>`);
  } },
];
const ctx = await portal({ role: 'employee', sections });
if (ctx) window.__portalGo = ctx.go;
