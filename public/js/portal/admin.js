import { agencyOverview, discoverySection, conversationsSection, requirementsSection, proposalsSection, followupsSection, meetingsSection, pricingSection, aiSection, integrationsSection } from './agency.js';
import { leadsSection, insightsAdminSection } from './insights.js';
import { agentMonitor } from './agent.js';
import { siteSection } from './site-admin.js';
import { portal, api, esc, toast, fmtDate, fmtTime, ago, status, lineChart, barChart, donut, heatmap, drawer, upload, csv, chatView, orderDetail, can } from './common.js';

// ---------- project editor (shared with employees who have projects.edit) ----------
export function projectEditor(p, onSaved) {
  p = p || { category: 'personal', published: true, featured: false, tags: [], stack: [], images: [] };
  const d = drawer(p.id ? 'Edit project' : 'New project', `<form class="form" id="pf">
    <label>Title<input name="title" required value="${esc(p.title || '')}"></label>
    <div class="row"><label>Section<select name="category"><option value="personal" ${p.category === 'personal' ? 'selected' : ''}>Personal project</option><option value="client" ${p.category === 'client' ? 'selected' : ''}>Client project</option></select></label>
      <label>Client (client projects)<input name="client" list="client-dl" value="${esc(p.client || '')}" placeholder="Pick a client account or type a company name"><datalist id="client-dl"></datalist></label></div>
    <label>Short summary (cards)<textarea name="summary" style="min-height:80px">${esc(p.summary || '')}</textarea></label>
    <label>Full description<textarea name="body">${esc(p.body || '')}</textarea></label>
    <label>Demo video (upload or paste a URL)<div class="upload-row"><input type="text" name="video" value="${esc(p.video || '')}" placeholder="/uploads/demo.mp4 or https://…"><label class="btn btn-sm">Upload<input type="file" accept="video/*" data-up="video" hidden></label></div></label>
    <label>Cover image<div class="upload-row"><input type="text" name="poster" value="${esc(p.poster || '')}" placeholder="/uploads/cover.jpg"><label class="btn btn-sm">Upload<input type="file" accept="image/*" data-up="poster" hidden></label></div></label>
    <label>Screenshots<div class="upload-row"><label class="btn btn-sm">Add images<input type="file" accept="image/*" multiple data-up="images" hidden></label></div><div class="thumbs" id="thumbs"></div></label>
    <div class="row"><label>Live site URL (hyperlinked)<input type="url" name="live" value="${esc(p.live || '')}" placeholder="https://…"></label>
      <label>GitHub repo URL (hyperlinked)<input type="url" name="github" value="${esc(p.github || '')}" placeholder="https://github.com/…"></label></div>
    <div class="row"><label>Tags (comma separated)<input name="tags" value="${esc((p.tags || []).join(', '))}"></label><label>Tech stack (comma separated)<input name="stack" value="${esc((p.stack || []).join(', '))}"></label></div>
    <div class="row"><label>Year<input type="number" name="year" value="${esc(p.year || new Date().getFullYear())}"></label><label>Order (lower shows first)<input type="number" name="order" value="${esc(p.order || 10)}"></label></div>
    <div class="checks"><label class="switch"><input type="checkbox" name="published" ${p.published !== false ? 'checked' : ''}> Published on the website</label><label class="switch"><input type="checkbox" name="featured" ${p.featured ? 'checked' : ''}> Featured on the home page</label></div>
    <p class="form-error" aria-live="polite"></p>
    <div class="row-actions"><button class="btn btn-ink">${p.id ? 'Save changes' : 'Publish project'}</button>${p.id ? `<a class="btn" href="/project?id=${encodeURIComponent(p.id)}" target="_blank">View on site</a><button type="button" class="btn" id="del" style="--b:var(--hazard);color:var(--hazard)">Delete</button>` : ''}</div>
  </form>`);
  const f = d.el.querySelector('#pf'); let images = [...(p.images || [])];
  api('/api/admin/users').then(us => { const dl = d.el.querySelector('#client-dl'); if (dl) dl.innerHTML = us.filter(u => u.role === 'client').map(u => `<option value="${esc(u.company || u.name)}">${esc(u.name)}${u.company ? ' · ' + esc(u.company) : ''}</option>`).join(''); }).catch(() => {});
  f.category.onchange = () => { f.client.closest('label').style.opacity = f.category.value === 'client' ? 1 : .5; }; f.category.onchange();
  const drawThumbs = () => { d.el.querySelector('#thumbs').innerHTML = images.map((s, i) => `<figure><img src="${esc(s)}" alt=""><button type="button" data-rm="${i}" aria-label="Remove image">✕</button></figure>`).join('');
    d.el.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { images.splice(+b.dataset.rm, 1); drawThumbs(); }); };
  drawThumbs();
  d.el.querySelectorAll('[data-up]').forEach(inp => inp.onchange = async () => {
    const kind = inp.dataset.up; const files = [...inp.files]; if (!files.length) return;
    toast(`Uploading ${files.length} file(s)…`);
    try { for (const file of files) { const url = await upload(file); if (kind === 'images') images.push(url); else f[kind].value = url; } drawThumbs(); toast('Uploaded'); } catch (e) { toast(e.message); }
  });
  f.onsubmit = async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(f));
    const body = { ...fd, tags: fd.tags.split(',').map(s => s.trim()).filter(Boolean), stack: fd.stack.split(',').map(s => s.trim()).filter(Boolean), images,
      published: f.published.checked, featured: f.featured.checked, year: +fd.year, order: +fd.order };
    try { await api(p.id ? '/api/admin/projects/' + p.id : '/api/admin/projects', { method: p.id ? 'PUT' : 'POST', body }); toast(p.id ? 'Project saved — live on the website' : 'Project published'); d.close(); onSaved && onSaved(); }
    catch (ex) { f.querySelector('.form-error').textContent = ex.message; }
  };
  d.el.querySelector('#del')?.addEventListener('click', async () => { if (!confirm('Delete this project from the website?')) return; await api('/api/admin/projects/' + p.id, { method: 'DELETE' }); d.close(); onSaved && onSaved(); });
}

export async function projectsSection(ctx) {
  ctx.actions.innerHTML = `<button class="btn btn-taxi btn-sm" id="np">New project</button>`;
  const render = async () => {
    const list = await api('/api/admin/projects');
    ctx.view.innerHTML = `<div class="panel"><div class="table-wrap"><table class="data"><thead><tr><th>Project</th><th>Section</th><th>Media</th><th>Links</th><th>Views</th><th>Clicks</th><th>Status</th><th></th></tr></thead><tbody>
      ${list.map(p => `<tr><td><strong>${esc(p.title)}</strong><br><span class="muted">${esc((p.summary || '').slice(0, 80))}</span></td><td>${p.category === 'client' ? 'Client' : 'Personal'}${p.client ? `<br><span class="muted">${esc(p.client)}</span>` : ''}</td>
        <td>${p.video ? '🎬 video' : ''}${p.poster ? '<br>🖼 cover' : ''}${(p.images || []).length ? `<br>${p.images.length} screens` : ''}</td>
        <td>${p.live ? `<a href="${esc(p.live)}" target="_blank" rel="noopener">Live ↗</a>` : ''}${p.github ? `<br><a href="${esc(p.github)}" target="_blank" rel="noopener">GitHub ↗</a>` : ''}</td>
        <td>${p.views || 0}</td><td>${p.clicks || 0}</td><td>${p.published ? status('published') : status('draft')}${p.featured ? ' ★' : ''}</td>
        <td><button class="btn btn-xs" data-edit="${esc(p.id)}">Edit</button></td></tr>`).join('') || '<tr><td colspan="8">No projects yet.</td></tr>'}</tbody></table></div></div>`;
    ctx.view.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => projectEditor(list.find(p => p.id === b.dataset.edit), render));
  };
  document.getElementById('np').onclick = () => projectEditor(null, render);
  await render();
}

const sections = [
  { id: 'overview', label: 'Overview', icon: '◎', async render(ctx) {
    const s = await api('/api/admin/stats'); const T = s.totals;
    ctx.view.innerHTML = `<div class="kpis">
      <div class="kpi hot"><b>${T.visitors}</b><span>Visitors registered</span></div><div class="kpi"><b>${T.pageviews}</b><span>Page views</span></div>
      <div class="kpi"><b>${T.clicks}</b><span>Clicks & link opens</span></div><div class="kpi"><b>${T.openInquiries}</b><span>Open inquiries</span></div>
      <div class="kpi"><b>${T.activeOrders}</b><span>Active client projects</span></div><div class="kpi"><b>${T.clients}</b><span>Clients</span></div>
      <div class="kpi"><b>${T.employees}</b><span>Employees</span></div><div class="kpi"><b>${T.applications}</b><span>Job applications</span></div><div class="kpi"><b>${T.assistant}</b><span>Assistant questions</span></div></div>
      <div class="grid-2"><div class="panel"><h2>Traffic, last 30 days</h2>${lineChart([{ name: 'Page views', values: s.pageviewSeries }, { name: 'Clicks', values: s.clickSeries }, { name: 'New visitors', values: s.visitorsSeries }], s.days)}</div>
        <div class="panel"><h2>Live activity <small>updates in real time</small></h2><div class="feed" id="feed"></div></div></div>
      <div class="grid-2e"><div class="panel"><h2>Project clicks and views</h2>${barChart(s.projectClicks.sort((a, b) => (b.clicks + b.views) - (a.clicks + a.views)).slice(0, 8).map(p => ({ label: p.title, value: p.clicks + p.views })))}</div>
        <div class="panel"><h2>Why visitors came</h2>${donut(s.purposes)}</div></div>
      <div class="grid-2e"><div class="panel"><h2>Inquiries by sector</h2>${donut(s.services)}</div><div class="panel"><h2>Client projects by status</h2>${donut(s.orderStatus)}</div></div>
      <div class="panel" id="sum"><h2>Last 24 hours <small>also emailed to you every evening (about 9 pm India time)</small></h2><div class="spinner"></div></div>`;
    api('/api/admin/summary').then(d => { const c = d.counts, box = ctx.view.querySelector('#sum'); if (!box) return;
      box.innerHTML = `<h2>Last 24 hours <small>${d.mailReady ? 'emailed to you every evening (about 9 pm India time) at ' + esc(d.sendsTo) : 'email is not set up yet, see Integrations'}</small></h2>
        <div class="kpis"><div class="kpi hot"><b>${c.clients}</b><span>New clients</span></div><div class="kpi"><b>${c.leads}</b><span>New leads</span></div><div class="kpi"><b>${c.meetings}</b><span>Calls booked</span></div><div class="kpi"><b>${c.staff}</b><span>Employee sign-ups</span></div><div class="kpi"><b>${c.applications}</b><span>Job applications</span></div></div>
        <details><summary>Show the full summary</summary><pre style="white-space:pre-wrap;font:inherit">${esc(d.text)}</pre></details>
        <div class="row-actions" style="margin-top:.6rem"><button class="btn btn-sm" id="sum-send" ${d.mailReady ? '' : 'disabled'}>Email me this summary now</button></div>`;
      box.querySelector('#sum-send').onclick = async () => { try { await api('/api/admin/summary/send', { method: 'POST' }); toast('Summary sent to your email'); } catch (e) { toast(e.message); } }; }).catch(() => {});
    const feed = ctx.view.querySelector('#feed');
    const line = e => `<div><time>${new Date(e.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time><span><b>${esc(e.type)}</b> ${esc(e.actor ? e.actor.name : (e.meta.name || 'Guest'))} ${esc(e.meta.target || e.meta.title || e.meta.page || '')}</span></div>`;
    feed.innerHTML = (await api('/api/admin/logs?limit=40')).map(line).join('');
    ctx.cleanup = ctx.stream.on(d => { if (d.kind === 'event') { feed.insertAdjacentHTML('afterbegin', line(d.event)); } });
  } },
  { id: 'agency', label: 'AI agency', icon: '✺', render: agencyOverview },
  { id: 'conversations', label: 'Conversations', icon: '❝', render: conversationsSection },
  { id: 'requirements', label: 'Requirements & estimates', icon: '▤', render: requirementsSection },
  { id: 'proposals', label: 'Proposals', icon: '✎', render: proposalsSection },
  { id: 'followups', label: 'Follow-ups', icon: '↻', render: followupsSection },
  { id: 'meetings', label: 'Meetings', icon: '◷', render: meetingsSection },
  { id: 'discovery', label: 'Client discovery', icon: '⌕', render: discoverySection },
  { id: 'agent', label: 'Agent activity', icon: '✧', render: agentMonitor },
  { id: 'projects', label: 'Website projects', icon: '▦', render: projectsSection },
  { id: 'orders', label: 'Client projects', icon: '◧', async render(ctx) {
    const [orders, team, users] = await Promise.all([api('/api/orders'), api('/api/team'), api('/api/admin/users')]);
    const clients = users.filter(u => u.role === 'client');
    ctx.actions.innerHTML = `<button class="btn btn-taxi btn-sm" id="no">Create for a client</button>`;
    ctx.view.innerHTML = `<div class="panel"><div class="table-wrap"><table class="data"><thead><tr><th>Project</th><th>Client</th><th>Service · budget</th><th>Team</th><th>Progress</th><th>Status</th><th>Updated</th></tr></thead><tbody>
      ${orders.map(o => `<tr data-o="${o.id}" style="cursor:pointer"><td><strong>${esc(o.title)}</strong></td><td>${esc(o.clientName || '—')}</td><td>${esc(o.service)}<br><span class="muted">${esc(o.budget)}</span></td>
        <td>${esc(o.assigneeNames.join(', ') || 'Unassigned')}</td><td style="min-width:120px"><div class="progress"><span style="width:${o.progress}%"></span></div><span class="muted">${o.progress}%</span></td><td>${status(o.status)}</td><td>${ago(o.updatedAt)}</td></tr>`).join('') || '<tr><td colspan="7">No client projects yet. Clients create them from their portal.</td></tr>'}</tbody></table></div></div>`;
    ctx.view.querySelectorAll('[data-o]').forEach(r => r.onclick = () => orderDetail(orders.find(o => o.id === r.dataset.o), ctx.me, { team, onChange: ctx.refresh }));
    document.getElementById('no').onclick = () => {
      const d = drawer('New client project', `<form class="form" id="nf"><label>Client<select name="clientId">${clients.map(c => `<option value="${c.id}">${esc(c.name)} (${esc(c.email)})</option>`).join('')}</select></label>
        <label>Title<input name="title" required></label><div class="row"><label>Service<input name="service"></label><label>Budget<input name="budget"></label></div><label>Deadline<input type="date" name="deadline"></label><label>Details<textarea name="details"></textarea></label><button class="btn btn-ink">Create</button></form>`);
      d.el.querySelector('#nf').onsubmit = async e => { e.preventDefault(); try { await api('/api/orders', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); d.close(); ctx.refresh(); } catch (ex) { toast(ex.message); } };
    };
  } },
  { id: 'inquiries', label: 'Leads (CRM)', icon: '☎', render: leadsSection },
  { id: 'insights', label: 'Team insights', icon: '◬', render: insightsAdminSection },
  { id: 'visitors', label: 'Visitors', icon: '◉', async render(ctx) {
    const list = await api('/api/admin/visitors');
    ctx.actions.innerHTML = `<button class="btn btn-sm" id="exp">Export CSV</button>`;
    document.getElementById('exp').onclick = () => csv(list, 'visitors.csv');
    ctx.view.innerHTML = `<div class="toolbar"><input type="search" id="vq" placeholder="Search name, email, company" aria-label="Search visitors"></div>
      <div class="panel"><div class="table-wrap"><table class="data"><thead><tr><th>Name</th><th>Contact</th><th>Company</th><th>Purpose</th><th>Pages</th><th>Clicks</th><th>First seen</th><th>Last seen</th><th>Where</th></tr></thead><tbody id="vt"></tbody></table></div></div>`;
    const draw = (q = '') => { document.getElementById('vt').innerHTML = list.filter(v => JSON.stringify(v).toLowerCase().includes(q.toLowerCase())).map(v => `<tr><td><strong>${esc(v.name)}</strong></td><td><a href="mailto:${esc(v.email)}">${esc(v.email)}</a><br>${esc(v.phone)}</td><td>${esc(v.company)}</td><td>${esc(v.purpose)}</td><td>${v.pages}</td><td>${v.clicks}</td><td>${fmtTime(v.firstSeen)}</td><td>${ago(v.lastSeen)} ago</td><td><span class="muted">${esc(v.country || '')}<br>${esc(v.ip || '')}</span></td></tr>`).join('') || '<tr><td colspan="9">No visitors yet.</td></tr>'; };
    draw(); document.getElementById('vq').oninput = e => draw(e.target.value);
  } },
  { id: 'team', label: 'People', icon: '☷', async render(ctx) {
    const [users, perms, site] = await Promise.all([api('/api/admin/users'), api('/api/permissions'), api('/api/admin/site')]);
    ctx.actions.innerHTML = `<button class="btn btn-taxi btn-sm" id="ne">Add employee</button><button class="btn btn-sm" id="nc">Add client</button>`;
    const PERM_LABEL = { 'site.edit': 'Edit website content (team, text, contact details)', 'projects.edit': 'Edit website projects', chat: 'Chat with clients', orders: 'Work on client projects', agent: 'Use the studio agent (estimates, contracts, replies)', inquiries: 'Handle inquiries & calls', careers: 'Post jobs & review applicants', 'visitors.view': 'See visitor list', 'logs.view': 'See activity logs' };
    const STARTER = ['chat', 'orders', 'agent'];
    const pending = users.filter(u => u.pending); const staff = users.filter(u => u.role !== 'client' && !u.pending); const clients = users.filter(u => u.role === 'client');
    ctx.view.innerHTML = `${pending.length ? `<div class="panel"><h2>Waiting for approval <small>${pending.length} sign-up request${pending.length > 1 ? 's' : ''}</small></h2>
      ${pending.map(u => `<div class="pending-card"><div><strong>${esc(u.name)}</strong> <span class="muted">${esc(u.email)}${u.phone ? ' · ' + esc(u.phone) : ''}</span><br>${u.title ? esc(u.title) + ' · ' : ''}<span class="muted">asked ${ago(u.createdAt)} ago</span></div>
        <div class="row-actions"><button class="btn btn-taxi btn-xs" data-ap="${u.id}">Review and approve</button><button class="btn btn-xs" data-rj="${u.id}">Reject</button></div></div>`).join('')}</div>` : ''}
      <div class="panel"><h2>Team <small>${staff.length} accounts</small></h2><div class="table-wrap"><table class="data"><thead><tr><th>Name</th><th>Role</th><th>Permissions</th><th>Sign-in security</th><th>Last sign-in</th><th>Status</th><th></th></tr></thead><tbody>
      ${staff.map(u => `<tr><td><strong>${esc(u.name)}</strong><br><span class="muted">${esc(u.email)}${u.title ? ' · ' + esc(u.title) : ''}</span></td><td>${esc(u.role)}</td><td style="max-width:320px">${u.role === 'admin' ? 'Everything' : (u.permissions.map(p => esc(PERM_LABEL[p] || p)).join(', ') || '<span class="muted">None</span>')}</td>
        <td>${u.mfa ? '<span class="status active">2-step on</span>' : '<span class="status pending">2-step at next sign-in</span>'}${u.microsoft ? ' <span class="status open">Microsoft</span>' : ''}</td>
        <td>${u.lastLogin ? fmtTime(u.lastLogin) : 'Never'}</td><td>${u.active ? status('active') : status('disabled')}</td><td class="row-actions"><button class="btn btn-xs" data-u="${u.id}">Edit</button><button class="btn btn-xs" data-stats="${u.id}">Stats</button></td></tr>`).join('')}</tbody></table></div>
      <p class="form-note">New team members can also ask for an account themselves on the sign-in page ("Joining our team?"). They can't sign in until you approve them here.</p></div>
      <div class="panel"><h2>Clients <small>${clients.length}</small></h2><div class="table-wrap"><table class="data"><thead><tr><th>Name</th><th>Email</th><th>Company</th><th>Joined</th><th>Status</th><th></th></tr></thead><tbody>
      ${clients.map(u => `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}${u.phone ? '<br><span class="muted">' + esc(u.phone) + '</span>' : ''}</td><td>${esc(u.company)}</td><td>${fmtDate(u.createdAt)}</td><td>${u.active ? status('active') : status('disabled')}</td><td class="row-actions"><button class="btn btn-xs" data-cu="${u.id}">Edit</button><button class="btn btn-xs" data-toggle="${u.id}" data-active="${u.active}">${u.active ? 'Disable' : 'Enable'}</button></td></tr>`).join('') || '<tr><td colspan="6">No clients yet.</td></tr>'}</tbody></table></div></div>`;
    const permBox = (sel) => `<fieldset style="border:1.5px solid var(--border);border-radius:12px;padding:.8rem 1rem"><legend style="font-weight:800">Permissions</legend><div class="checks">${perms.map(p => `<label><input type="checkbox" name="perm" value="${p}" ${sel.includes(p) ? 'checked' : ''}> ${esc(PERM_LABEL[p] || p)}</label>`).join('')}</div></fieldset>`;
    const groupOpts = `<datalist id="grp">${site.groups.map(g => `<option value="${esc(g.name)}">`).join('')}${['Developers', 'Designers', 'UI/UX designers', 'AI engineers', 'Video editors'].map(n => `<option value="${n}">`).join('')}</datalist>`;
    const credentials = (r) => { if (r.tempPassword) alert(`Account created.\n\nSend these sign-in details to ${r.user.name}:\nEmail: ${r.user.email}\nPassword: ${r.tempPassword}\nSign in at: ${location.origin}/login.html`); };
    const editor = (u) => {
      const d = drawer(u ? 'Edit ' + u.name : 'Add employee', `<form class="form" id="uf">
        <div class="row"><label>Name<input name="name" required value="${esc(u?.name || '')}"></label><label>Email<input name="email" type="email" required value="${esc(u?.email || '')}" ${u ? 'disabled' : ''}></label></div>
        <div class="row"><label>Job title<input name="title" value="${esc(u?.title || '')}" placeholder="UI/UX designer"></label>${u ? '' : `<label>Role<select name="role"><option value="employee">Employee</option><option value="admin">Admin</option></select></label>`}</div>
        <label>${u ? 'Reset password (leave empty to keep)' : 'Password (leave empty to generate one)'}<input name="password" type="text" minlength="12" autocomplete="new-password" placeholder="12+ characters: A-Z, a-z, 0-9 and a symbol"></label>
        ${permBox(u ? u.permissions : STARTER)}
        ${u ? '' : `<label class="switch"><input type="checkbox" name="team" checked> Also show on the About page</label><label>About page group<input name="group" list="grp" value="Developers"></label>${groupOpts}`}
        ${u && u.id !== ctx.me.id ? `<label class="switch"><input type="checkbox" name="active" ${u.active ? 'checked' : ''}> Account active</label>` : ''}
        <p class="form-error" aria-live="polite"></p><button class="btn btn-ink">${u ? 'Save' : 'Create account'}</button></form>
        ${u && u.mfa ? `<div class="panel" style="margin-top:1rem"><h2>Two-step sign-in</h2><p class="muted">Lost phone? Reset it: ${esc(u.name)} sets it up again at the next sign-in. All their devices are signed out.</p><button class="btn btn-sm" type="button" id="reset-mfa">Reset two-step sign-in</button></div>` : ''}`);
      d.el.querySelector('#reset-mfa')?.addEventListener('click', async () => { if (!confirm(`Reset two-step sign-in for ${u.name}?`)) return; await api('/api/admin/users/' + u.id + '/reset-mfa', { method: 'POST' }); toast('Reset. They will set it up at their next sign-in.'); d.close(); ctx.refresh(); });
      d.el.querySelector('#uf').onsubmit = async e => {
        e.preventDefault(); const f = e.target; const body = { name: f.name.value, title: f.title.value, permissions: [...f.querySelectorAll('[name=perm]:checked')].map(c => c.value) };
        if (f.password.value) body.password = f.password.value; if (f.active) body.active = f.active.checked;
        try {
          if (u) await api('/api/admin/users/' + u.id, { method: 'PUT', body });
          else {
            const r = await api('/api/admin/users', { method: 'POST', body: { ...body, email: f.email.value, role: f.role.value } });
            if (f.team.checked) await api('/api/admin/users/' + r.user.id + '/approve', { method: 'POST', body: { showOnTeam: true, group: f.group.value, permissions: body.permissions, title: body.title } });
            credentials(r);
          }
          d.close(); ctx.refresh();
        } catch (ex) { f.querySelector('.form-error').textContent = ex.message; }
      };
    };
    const clientEditor = (u) => {
      const d = drawer(u ? 'Edit ' + u.name : 'Add client', `<form class="form" id="cf">
        <div class="row"><label>Name<input name="name" required value="${esc(u?.name || '')}"></label><label>Email<input name="email" type="email" required value="${esc(u?.email || '')}" ${u ? 'disabled' : ''}></label></div>
        <div class="row"><label>Company<input name="company" value="${esc(u?.company || '')}"></label><label>Phone<input name="phone" type="tel" value="${esc(u?.phone || '')}"></label></div>
        <label>${u ? 'Reset password (leave empty to keep)' : 'Password (leave empty to generate one)'}<input name="password" type="text" minlength="12" autocomplete="new-password" placeholder="12+ characters: A-Z, a-z, 0-9 and a symbol"></label>
        <p class="form-note">The client signs in at ${esc(location.origin)}/login.html and lands in the client portal, where they can request projects, chat and book calls.</p>
        <p class="form-error" aria-live="polite"></p><button class="btn btn-ink">${u ? 'Save' : 'Create client account'}</button></form>`);
      d.el.querySelector('#cf').onsubmit = async e => {
        e.preventDefault(); const f = e.target; const body = { name: f.name.value, company: f.company.value, phone: f.phone.value };
        if (f.password.value) body.password = f.password.value;
        try { if (u) await api('/api/admin/users/' + u.id, { method: 'PUT', body }); else credentials(await api('/api/admin/users', { method: 'POST', body: { ...body, email: f.email.value, role: 'client' } })); d.close(); ctx.refresh(); }
        catch (ex) { f.querySelector('.form-error').textContent = ex.message; }
      };
    };
    const approver = (u) => {
      const d = drawer('Approve ' + u.name, `<form class="form" id="af"><p><strong>${esc(u.name)}</strong> · ${esc(u.email)}${u.phone ? ' · ' + esc(u.phone) : ''}</p>
        <label>Job title<input name="title" value="${esc(u.title || '')}" placeholder="UI/UX designer"></label>
        ${permBox(STARTER)}
        <label class="switch"><input type="checkbox" name="team" checked> Show on the About page</label>
        <label>About page group<input name="group" list="grp" value="${esc(/design/i.test(u.title) ? 'Designers' : /edit/i.test(u.title) ? 'Video editors' : /\bai\b|ml|machine/i.test(u.title) ? 'AI engineers' : 'Developers')}"></label>${groupOpts}
        <p class="form-error" aria-live="polite"></p><div class="row-actions"><button class="btn btn-ink">Approve account</button></div></form>`);
      d.el.querySelector('#af').onsubmit = async e => { e.preventDefault(); const f = e.target;
        try { await api(`/api/admin/users/${u.id}/approve`, { method: 'POST', body: { title: f.title.value, permissions: [...f.querySelectorAll('[name=perm]:checked')].map(c => c.value), showOnTeam: f.team.checked, group: f.group.value } });
          toast(`${u.name} can sign in now`); d.close(); ctx.refresh(); } catch (ex) { f.querySelector('.form-error').textContent = ex.message; } };
    };
    document.getElementById('ne').onclick = () => editor(null);
    document.getElementById('nc').onclick = () => clientEditor(null);
    ctx.view.querySelectorAll('[data-ap]').forEach(b => b.onclick = () => approver(users.find(u => u.id === b.dataset.ap)));
    ctx.view.querySelectorAll('[data-rj]').forEach(b => b.onclick = async () => { const u = users.find(x => x.id === b.dataset.rj); if (!confirm(`Reject the request from ${u.name}? Their sign-up is deleted.`)) return; await api(`/api/admin/users/${u.id}/reject`, { method: 'POST' }); ctx.refresh(); });
    ctx.view.querySelectorAll('[data-u]').forEach(b => b.onclick = () => editor(users.find(u => u.id === b.dataset.u)));
    ctx.view.querySelectorAll('[data-cu]').forEach(b => b.onclick = () => clientEditor(users.find(u => u.id === b.dataset.cu)));
    ctx.view.querySelectorAll('[data-toggle]').forEach(b => b.onclick = async () => { await api('/api/admin/users/' + b.dataset.toggle, { method: 'PUT', body: { active: b.dataset.active !== 'true' } }); ctx.refresh(); });
    ctx.view.querySelectorAll('[data-stats]').forEach(b => b.onclick = async () => {
      const u = users.find(x => x.id === b.dataset.stats); const s = await api(`/api/admin/users/${u.id}/stats`);
      drawer(u.name + ' — activity', `<div class="kpis"><div class="kpi hot"><b>${s.contributions}</b><span>Contributions (1y)</span></div><div class="kpi"><b>${s.tasks.done}/${s.tasks.total}</b><span>Tasks done</span></div><div class="kpi"><b>${s.tasks.hours}</b><span>Hours logged</span></div><div class="kpi"><b>${s.orders.active}</b><span>Active projects</span></div><div class="kpi"><b>${s.messages}</b><span>Messages sent</span></div></div>
        <div class="panel">${heatmap(s.heatmap)}</div><div class="panel"><h2>Weekly activity, last 8 weeks</h2>${barChart(s.weekly.map((v, i) => ({ label: i === 7 ? 'This week' : `${7 - i} weeks ago`, value: v })))}</div>`);
    });
  } },
  { id: 'site', label: 'Site content', icon: '✎', render: siteSection },
  { id: 'messages', label: 'Client chats', icon: '✉', async render(ctx) { const t = window.__openThread; window.__openThread = null; await chatView(ctx, { initialThread: t }); } },
  { id: 'careers', label: 'Careers', icon: '✦', async render(ctx) {
    const [jobs, apps] = await Promise.all([api('/api/admin/careers'), api('/api/admin/applications')]);
    ctx.actions.innerHTML = `<button class="btn btn-taxi btn-sm" id="nj">Post a job</button>`;
    ctx.view.innerHTML = `<div class="panel"><h2>Jobs <small>only admins (or staff with the careers permission) can post</small></h2><div class="table-wrap"><table class="data"><thead><tr><th>Title</th><th>Type</th><th>Applicants</th><th>Posted</th><th>Status</th><th></th></tr></thead><tbody>
      ${jobs.map(j => `<tr><td><strong>${esc(j.title)}</strong></td><td>${esc(j.type)} · ${esc(j.location)}</td><td>${apps.filter(a => a.jobId === j.id).length}</td><td>${fmtDate(j.createdAt)}</td><td>${j.open ? status('open') : status('closed')}</td><td class="row-actions"><button class="btn btn-xs" data-j="${j.id}">Edit</button><button class="btn btn-xs" data-jt="${j.id}">${j.open ? 'Close' : 'Reopen'}</button></td></tr>`).join('') || '<tr><td colspan="6">No jobs posted.</td></tr>'}</tbody></table></div></div>
      <div class="panel"><h2>Applications</h2><div class="table-wrap"><table class="data"><thead><tr><th>Applicant</th><th>Job</th><th>Links</th><th>Note</th><th>When</th><th>Status</th></tr></thead><tbody>
      ${apps.map(a => `<tr><td><strong>${esc(a.name)}</strong><br><a href="mailto:${esc(a.email)}">${esc(a.email)}</a><br>${esc(a.phone)}</td><td>${esc(a.jobTitle)}</td><td>${a.portfolio ? `<a href="${esc(a.portfolio)}" target="_blank" rel="noopener">Portfolio</a><br>` : ''}${a.github ? `<a href="${esc(a.github)}" target="_blank" rel="noopener">GitHub</a>` : ''}</td><td style="max-width:260px">${esc(a.note)}</td><td>${fmtDate(a.createdAt)}</td>
        <td><select data-a="${a.id}" aria-label="Status">${['received', 'shortlisted', 'interview', 'offer', 'rejected'].map(s => `<option ${s === a.status ? 'selected' : ''}>${s}</option>`).join('')}</select></td></tr>`).join('') || '<tr><td colspan="6">No applications yet.</td></tr>'}</tbody></table></div></div>`;
    const editor = (j) => {
      const d = drawer(j ? 'Edit job' : 'Post a job', `<form class="form" id="jf"><label>Title<input name="title" required value="${esc(j?.title || '')}"></label>
        <div class="row"><label>Type<input name="type" value="${esc(j?.type || 'Full-time')}"></label><label>Location<input name="location" value="${esc(j?.location || 'Remote')}"></label></div>
        <label>Description<textarea name="description">${esc(j?.description || '')}</textarea></label><label>Requirements (one per line)<textarea name="requirements">${esc((j?.requirements || []).join('\n'))}</textarea></label>
        <button class="btn btn-ink">${j ? 'Save' : 'Post job'}</button></form>`);
      d.el.querySelector('#jf').onsubmit = async e => { e.preventDefault(); const fd = Object.fromEntries(new FormData(e.target)); fd.requirements = fd.requirements.split('\n').map(s => s.trim()).filter(Boolean);
        await api(j ? '/api/admin/careers/' + j.id : '/api/admin/careers', { method: j ? 'PUT' : 'POST', body: fd }); d.close(); ctx.refresh(); };
    };
    document.getElementById('nj').onclick = () => editor(null);
    ctx.view.querySelectorAll('[data-j]').forEach(b => b.onclick = () => editor(jobs.find(j => j.id === b.dataset.j)));
    ctx.view.querySelectorAll('[data-jt]').forEach(b => b.onclick = async () => { const j = jobs.find(x => x.id === b.dataset.jt); await api('/api/admin/careers/' + j.id, { method: 'PUT', body: { open: !j.open } }); ctx.refresh(); });
    ctx.view.querySelectorAll('[data-a]').forEach(s => s.onchange = () => api('/api/admin/applications/' + s.dataset.a, { method: 'PUT', body: { status: s.value } }).then(() => toast('Updated')));
  } },
  { id: 'logs', label: 'Logs', icon: '≡', async render(ctx) {
    ctx.actions.innerHTML = `<button class="btn btn-sm" id="exp">Export CSV</button>`;
    ctx.view.innerHTML = `<div class="toolbar"><select id="lt" aria-label="Type"><option value="">All events</option><option value="track.">Visitor tracking</option><option value="auth.">Sign-ins</option><option value="project.">Projects</option><option value="order.">Client projects</option><option value="chat.">Chat</option><option value="inquiry.">Inquiries</option><option value="assistant.">Assistant questions</option><option value="user.">Users</option><option value="career.">Careers</option><option value="task.">Tasks</option><option value="agent.">Studio agent</option><option value="automation.">Automations</option><option value="document.">Documents</option><option value="file.">Uploads</option></select>
      <input type="search" id="lq" placeholder="Search" aria-label="Search logs"><span class="muted" id="lc"></span></div><div class="panel"><div class="table-wrap"><table class="data"><thead><tr><th>Time</th><th>Event</th><th>Who</th><th>Details</th><th>IP</th></tr></thead><tbody id="lb"></tbody></table></div></div>`;
    let rows = [];
    const WHO = { admin: 'Admin', employee: 'Employee', client: 'Client', visitor: 'Visitor', automation: 'Automatic', guest: 'Guest' };
    const row = (e, fresh) => { const a = e.actor || { name: 'Unknown', role: 'guest' };
      return `<tr class="${fresh ? 'log-new' : ''}"><td style="white-space:nowrap">${fmtTime(e.ts)}</td><td><code>${esc(e.type)}</code></td>
        <td><strong>${esc(a.name)}</strong> <span class="log-role ${esc(a.role)}">${WHO[a.role] || esc(a.role)}</span>${a.email ? `<br><span class="muted">${esc(a.email)}</span>` : ''}</td>
        <td style="max-width:420px;word-break:break-word"><span class="muted">${esc(JSON.stringify(e.meta))}</span></td><td>${esc(e.ip || '')}</td></tr>`; };
    const matches = e => { const t = document.getElementById('lt').value, q = document.getElementById('lq').value.toLowerCase(); return (!t || e.type.startsWith(t)) && (!q || JSON.stringify(e).toLowerCase().includes(q)); };
    // live: new activity appears at the top the moment it happens
    ctx.cleanup = ctx.stream.on(d => { if (d.kind !== 'event' || !matches(d.event)) return; rows.unshift(d.event); const lb = document.getElementById('lb'); if (!lb) return;
      lb.insertAdjacentHTML('afterbegin', row(d.event, true)); document.getElementById('lc').textContent = rows.length + ' events · live'; });
    const load = async () => { rows = await api(`/api/admin/logs?limit=1000&type=${encodeURIComponent(document.getElementById('lt').value)}&q=${encodeURIComponent(document.getElementById('lq').value)}`);
      document.getElementById('lc').textContent = rows.length + ' events · live';
      document.getElementById('lb').innerHTML = rows.map(row).join(''); };
    document.getElementById('lt').onchange = load; let tm; document.getElementById('lq').oninput = () => { clearTimeout(tm); tm = setTimeout(load, 250); };
    document.getElementById('exp').onclick = () => csv(rows.map(e => ({ time: e.ts, type: e.type, who: e.actor?.name || '', role: e.actor?.role || '', email: e.actor?.email || '', ip: e.ip, details: e.meta })), 'logs.csv');
    await load();
  } },
  { id: 'pricing', label: 'Pricing rules', icon: '₹', render: pricingSection },
  { id: 'ai', label: 'AI model settings', icon: '◈', render: aiSection },
  { id: 'integrations', label: 'Integrations', icon: '⇄', render: integrationsSection },
  { id: 'settings', label: 'Account', icon: '⚙', render: settingsSection },
];

// Menu order and groups: the everyday work first, the rest folded under headings.
const GROUPS = { overview: 'Main', inquiries: 'Main', orders: 'Main', messages: 'Main', meetings: 'Main', team: 'Main', settings: 'Main',
  projects: 'Website', site: 'Website', careers: 'Website',
  proposals: 'Sales helpers', followups: 'Sales helpers', requirements: 'Sales helpers', conversations: 'Sales helpers',
  agency: 'More tools', discovery: 'More tools', agent: 'More tools', insights: 'More tools', visitors: 'More tools', logs: 'More tools', pricing: 'More tools', ai: 'More tools', integrations: 'More tools' };
// One line under each title: what the page is for and where its data comes from.
const HELP = {
  overview: 'Today at a glance. Numbers come from every other page.',
  inquiries: 'Everyone who contacted you: Contact form, Get a quote, Book a call, call-back requests and the website chatbot. Set a status, give a lead to an employee, add notes.',
  orders: 'Real client work. Created when a client asks for a project in their portal, or by you with "New project". Assign the client and employees here; they see it in their portal.',
  messages: 'Chats with clients and employees from their portals.',
  meetings: 'Calls booked on the Book a call page, with the time and the person\'s details. With AI calls on, the AI phones them at the booked time and emails you a report.',
  team: 'Employee and client accounts. New employee sign-ups wait here for your approval.',
  settings: 'Your password and two-step sign-in.',
  projects: 'The projects shown on the public Projects page.',
  site: 'Text, team cards and contact details on the public website.',
  careers: 'Job openings on the Careers page and the applications sent to them.',
  proposals: 'Price proposals for a lead. Made from "Requirements & estimates". When you send one, two follow-up reminders are added (3 and 7 days later).',
  followups: 'Reminders to contact a lead again. Added by themselves when you send a proposal (after 3 and 7 days) and when a new lead waits more than a day with no reply, or by you with "New reminder". With automatic emails on, the lead is emailed by itself when one is due.',
  requirements: 'What a lead wants built and a price range. Made from a chatbot conversation, or from a lead with "Requirements".',
  conversations: 'Every chat a visitor had with the website chatbot.',
  agency: 'Summary of the chatbot, requirements and proposals.',
  discovery: 'Find local businesses that may need a website (from OpenStreetMap), to contact later.',
  agent: 'What the AI helper did, step by step.',
  insights: 'Work patterns of employees. "Train model" updates it from their logged hours; only useful once you have several employees.',
  visitors: 'How many people visited and from which country.',
  logs: 'Security record of sign-ins and changes.',
  pricing: 'Base prices the estimates and proposals use.',
  ai: 'Which AI answers the chatbot. The free AI works with no setup.',
  integrations: 'Email, WhatsApp and other connections, and whether each is set up.' };
const ORDER = Object.keys(GROUPS);
sections.sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id)).forEach(s => { s.group = GROUPS[s.id]; s.help = HELP[s.id]; });
sections.find(s => s.id === 'inquiries').label = 'Leads & calls';

export async function settingsSection(ctx) {
  const sec = await api('/api/me/security');
  const fmt = d => d ? new Date(d).toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  const METHOD = { password: 'Password', 'password+authenticator': 'Password + authenticator app', 'password+recovery-code': 'Password + recovery code', microsoft: 'Microsoft account', 'sign-up': 'New sign-up' };
  ctx.view.innerHTML = `<div class="grid-2e">
    <div class="panel"><h2>Change password</h2>${sec.mustChangePw ? '<p class="warn-note">You are using a temporary or starter password. Choose your own now.</p>' : ''}
      <form class="form" id="pw"><label>Current password<input type="password" name="current" required autocomplete="current-password"></label>
      <label>New password<span class="pw-wrap"><input type="password" name="next" required minlength="12" autocomplete="new-password"><button type="button" class="pw-eye" aria-label="Show password">Show</button></span></label>
      <p class="form-note">At least 12 characters with an upper-case letter, a lower-case letter, a number and a symbol. Your other devices are signed out when you change it.</p>
      <p class="form-error" aria-live="polite"></p><button class="btn btn-ink">Update password</button></form></div>
    <div class="panel"><h2>Two-step sign-in ${sec.mfa ? '<span class="status active">on</span>' : '<span class="status disabled">off</span>'}</h2>
      <div id="mfa-box">${sec.mfa
        ? `<p>Your account asks for a 6-digit code from your authenticator app (for example Microsoft Authenticator) after your password.</p>
           <p class="muted">Turned on ${fmt(sec.enrolledAt)} · ${sec.recoveryLeft} recovery code${sec.recoveryLeft === 1 ? '' : 's'} left</p>
           <div class="row-actions"><button class="btn btn-sm" id="mfa-rec">New recovery codes</button>${sec.required ? '' : '<button class="btn btn-sm" id="mfa-off">Turn off</button>'}</div>
           ${sec.required ? '<p class="form-note">Required for team accounts. Lost your phone? Use a recovery code, or ask the admin to reset it.</p>' : ''}`
        : `<p>Add a second check to your account: after your password, enter a code from Microsoft Authenticator or any authenticator app.</p><button class="btn btn-ink" id="mfa-on">Turn on two-step sign-in</button>`}</div></div>
    ${sec.microsoftAvailable || sec.microsoft ? `<div class="panel"><h2>Microsoft account ${sec.microsoft ? '<span class="status active">linked</span>' : ''}</h2>
      ${sec.microsoft ? '<p>You can sign in with your Microsoft account. Microsoft checks your identity, including its own multi-factor sign-in.</p><button class="btn btn-sm" id="ms-unlink">Unlink Microsoft account</button>'
        : '<p>Use your work Microsoft account to sign in. It must use the same email as this account.</p><a class="btn btn-sm" href="/api/auth/microsoft">Link Microsoft account</a>'}</div>` : ''}
    <div class="panel"><h2>Signed-in devices</h2><ul class="dev-list">${sec.sessions.map(s => `<li><b>${s.current ? 'This device' : 'Another device'}</b><span class="muted">${METHOD[s.method] || esc(s.method)} · signed in ${fmt(s.created)} · last active ${fmt(s.seen)}${s.ip ? ' · ' + esc(s.ip) : ''}</span></li>`).join('')}</ul>
      ${sec.sessions.length > 1 ? '<button class="btn btn-sm" id="out-others">Sign out other devices</button>' : '<p class="muted">Only this device is signed in.</p>'}</div>
  </div>`;
  const $ = q => ctx.view.querySelector(q);
  ctx.view.querySelectorAll('.pw-eye').forEach(b => b.onclick = () => { const i = b.previousElementSibling, show = i.type === 'password'; i.type = show ? 'text' : 'password'; b.textContent = show ? 'Hide' : 'Show'; });
  $('#pw').onsubmit = async e => { e.preventDefault(); try { await api('/api/auth/password', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); toast('Password updated. Other devices were signed out.'); if (sec.mustChangePw) location.reload(); else settingsSection(ctx); } catch (ex) { e.target.querySelector('.form-error').textContent = ex.message; } };
  const showCodes = codes => { const d = drawer('Your recovery codes', `<p>Each code works once if you lose your phone. Save them now: they will not be shown again.</p><ul class="rec-codes">${codes.map(c => `<li><code>${esc(c)}</code></li>`).join('')}</ul>
      <div class="row-actions"><button class="btn btn-sm" id="rc-copy">Copy</button><button class="btn btn-sm" id="rc-dl">Download</button><button class="btn btn-ink btn-sm" id="rc-done">I saved them</button></div>`);
    d.el.querySelector('#rc-copy').onclick = () => navigator.clipboard.writeText(codes.join('\n')).then(() => toast('Copied'));
    d.el.querySelector('#rc-dl').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([codes.join('\n') + '\n'], { type: 'text/plain' })); a.download = 'abhi-developers-recovery-codes.txt'; a.click(); };
    d.el.querySelector('#rc-done').onclick = () => { d.close(); settingsSection(ctx); }; };
  const askCode = (title, then) => { const d = drawer(title, `<form class="form" id="cf"><label>6-digit code from your authenticator app<input name="code" class="otp" inputmode="numeric" maxlength="7" autocomplete="one-time-code" required></label><p class="form-error" aria-live="polite"></p><button class="btn btn-ink">Confirm</button></form>`);
    d.el.querySelector('#cf').onsubmit = async e => { e.preventDefault(); try { await then(e.target.code.value, d); } catch (ex) { e.target.querySelector('.form-error').textContent = ex.message; } }; };
  $('#mfa-on')?.addEventListener('click', async () => {
    const r = await api('/api/me/mfa/setup', { method: 'POST' });
    const d = drawer('Turn on two-step sign-in', `<ol class="setup-steps"><li>Install Microsoft Authenticator (or any authenticator app) on your phone.</li>
      <li>In the app, add an account and scan this code.<div class="qr-box">${r.qr}</div><details class="manual"><summary>Can’t scan? Enter this key in the app</summary><code class="key">${esc(r.manual)}</code></details></li>
      <li>Type the 6-digit code the app shows.<form class="form" id="sf"><input name="code" class="otp" inputmode="numeric" maxlength="7" autocomplete="one-time-code" required aria-label="6-digit code"><p class="form-error" aria-live="polite"></p><button class="btn btn-ink">Turn on</button></form></li></ol>`);
    d.el.querySelector('#sf').onsubmit = async e => { e.preventDefault(); try { const x = await api('/api/me/mfa/confirm', { method: 'POST', body: { code: e.target.code.value } }); d.close(); toast('Two-step sign-in is on'); showCodes(x.recovery); } catch (ex) { e.target.querySelector('.form-error').textContent = ex.message; } };
  });
  $('#mfa-rec')?.addEventListener('click', () => askCode('New recovery codes', async (code, d) => { const x = await api('/api/me/mfa/recovery', { method: 'POST', body: { code } }); d.close(); showCodes(x.recovery); }));
  $('#mfa-off')?.addEventListener('click', () => askCode('Turn off two-step sign-in', async (code, d) => { await api('/api/me/mfa/disable', { method: 'POST', body: { code } }); d.close(); toast('Two-step sign-in is off'); settingsSection(ctx); }));
  $('#ms-unlink')?.addEventListener('click', async () => { if (!confirm('Unlink your Microsoft account? You can still sign in with your password.')) return; await api('/api/me/microsoft/unlink', { method: 'POST' }); settingsSection(ctx); });
  $('#out-others')?.addEventListener('click', async () => { await api('/api/me/sessions/revoke-others', { method: 'POST' }); toast('Other devices were signed out'); settingsSection(ctx); });
}

if (document.body.dataset.portal === 'admin') {
  const ctx = await portal({ role: 'admin', sections });
  if (ctx) {
    window.__portalGo = ctx.go;
    // automation: tell the admin the moment someone asks for a team account
    ctx.stream.on(d => { if (d.kind === 'users.pending') ctx.notify && ctx.notify('New employee sign-up', `${d.name} (${d.email}) is waiting for approval`, 'team'); });
  }
}
