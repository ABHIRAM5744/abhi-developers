// Admin pages for the agency system. Every number shown comes from the database; nothing is sample data.
import { api, ask, esc, toast, fmtTime, ago, drawer, barChart } from './common.js';

const money = n => '₹' + Math.round(n || 0).toLocaleString('en-IN');
const short = n => n >= 1e7 ? '₹' + (n / 1e7).toFixed(1) + 'Cr' : n >= 1e5 ? '₹' + (n / 1e5).toFixed(1) + 'L' : money(n);
const SRC = s => !s ? '' : s.kind === 'ai' ? `<span class="src src-ai" title="${esc(s.provider || '')}">AI · ${esc(s.model || s.provider || '')}</span>` : s.kind === 'edited' ? `<span class="src src-ed">Edited by ${esc(s.provider || 'you')}</span>` : `<span class="src src-rules">Rules${s.provider && s.provider !== 'built-in rules' ? ' · ' + esc(s.provider) : ''}</span>`;
const PILL = st => `<span class="pill pill-${esc(st)}">${esc(String(st).replace(/_/g, ' '))}</span>`;
const go = id => window.__portalGo && window.__portalGo(id);
const STAGE = { new: 'New', contacted: 'Contacted', interested: 'Interested', requirements: 'Requirements collected', estimation: 'Estimation pending', proposal_generated: 'Proposal generated', proposal_sent: 'Proposal sent', negotiation: 'Negotiation', won: 'Won', lost: 'Lost' };
const jobRow = j => `<div class="ajob ajob-${esc(j.status)}"><b>${esc(j.workflow)}</b><span>${j.steps.map(s => `<i class="st st-${esc(s.status)}" title="${esc(s.label)}${s.error ? ': ' + esc(s.error) : ''}${s.source ? ' (' + esc(s.source) + ')' : ''}">${esc(s.label)}</i>`).join('')}</span><time>${ago(j.startedAt)} ago</time></div>`;
const modeBadge = ai => ai.mode === 'ollama' ? `<span class="mode mode-ai">AI: local Ollama${ai.picks && ai.picks.chat ? ' · ' + esc(ai.picks.chat) : ''}</span>` : ai.mode === 'hosted' ? '<span class="mode mode-ai">AI: hosted provider</span>' : '<span class="mode mode-rules">AI off: built-in rules</span>';

export async function agencyOverview(ctx) {
  const d = await api('/api/agency/overview'), T = d.totals;
  ctx.actions.innerHTML = modeBadge(d.ai);
  ctx.view.innerHTML = `<div class="kpis">
      <div class="kpi hot"><b>${T.leads}</b><span>Total leads</span></div><div class="kpi"><b>${T.qualified}</b><span>Qualified</span></div><div class="kpi"><b>${T.activeConversations}</b><span>Chats in last 24 h</span></div>
      <div class="kpi"><b>${T.pendingEstimates}</b><span>Estimates pending</span></div><div class="kpi"><b>${T.proposals}</b><span>Proposals (${T.proposalsAwaiting} to review)</span></div>
      <div class="kpi"><b>${T.won}</b><span>Won</span></div><div class="kpi"><b>${T.lost}</b><span>Lost</span></div><div class="kpi"><b>${short(T.pipeline)}</b><span>Open pipeline</span></div>
      <div class="kpi"><b>${T.activeProjects}</b><span>Active projects</span></div><div class="kpi"><b>${T.followupsDue}</b><span>Follow-ups due</span></div><div class="kpi"><b>${T.meetingsUpcoming}</b><span>Upcoming meetings</span></div><div class="kpi"><b>${T.prospects}</b><span>Researched prospects</span></div></div>
    <div class="grid-2e"><div class="panel"><h2>Pipeline by stage</h2>${barChart(d.byStage.map(x => ({ label: x.label, value: x.count })))}</div>
      <div class="panel"><h2>Notifications <button class="btn btn-xs" id="rd">Mark read</button></h2><div class="notices">${d.notices.map(n => `<button class="notice ${n.read ? '' : 'unread'}" data-go="${esc(n.link || '')}"><b>${esc(n.title)}</b><span>${esc(n.body || '')}</span><time>${ago(n.at)} ago</time></button>`).join('') || '<p class="muted">Nothing yet.</p>'}</div></div></div>
    <div class="panel"><h2>Agent monitor <small>live</small></h2><div class="ajobs" id="jobs">${d.jobs.map(jobRow).join('') || '<p class="muted">No agent runs yet. They start when a visitor asks for an estimate, a proposal is generated, or you run discovery.</p>'}</div></div>
    ${d.ai.mode === 'rules' ? `<p class="note-box">AI is not reachable from this server (${esc(d.ai.error || '')}). Everything keeps working with built-in rules; prices never depend on AI. ${!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) ? 'This is expected on Render: Ollama runs only on your PC.' : 'Start Ollama on this PC to switch AI on.'}</p>` : ''}`;
  ctx.view.querySelectorAll('[data-go]').forEach(b => b.onclick = () => b.dataset.go && go(b.dataset.go));
  document.getElementById('rd').onclick = async () => { await api('/api/agency/notices/read', { method: 'POST' }); ctx.refresh(); };
  const jobs = document.getElementById('jobs'), seen = new Map(d.jobs.map(j => [j.id, j]));
  ctx.cleanup = ctx.stream.on(x => { if (x.kind === 'agent.job') { seen.set(x.job.id, x.job); jobs.innerHTML = [...seen.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 25).map(jobRow).join(''); }
    if (x.kind === 'agency.notice') toast(x.notice.title); });
}

export async function discoverySection(ctx) {
  const [cats, list] = await Promise.all([api('/api/agency/discovery/categories'), api('/api/agency/prospects')]);
  ctx.actions.innerHTML = `<button class="btn btn-sm" id="imp">Import CSV / add</button>`;
  ctx.view.innerHTML = `<div class="panel"><h2>Find businesses that may need us</h2><form class="form disc" id="df"><div class="row"><label>Type of business<select name="category">${cats.map(c => `<option value="${c}">${c.replace(/_/g, ' ')}</option>`).join('')}</select></label>
      <label>City or area<input name="city" required placeholder="Vijayawada"></label><label>How many<input name="limit" type="number" min="5" max="40" value="20"></label></div>
      <label class="consent"><input type="checkbox" name="checkSites"> Also open each business's public homepage once to check HTTPS, mobile-friendliness and contact options (slower)</label>
      <button class="btn btn-ink">Search OpenStreetMap</button><p class="form-note">Free, open data (© OpenStreetMap contributors, ODbL). Only public listings are used; nothing is sent to these businesses. Outreach drafts need your approval and you send them yourself.</p></form></div>
    <div class="toolbar"><input type="search" id="pq" placeholder="Search" aria-label="Search prospects"><select id="ps" aria-label="Status"><option value="">All</option><option>new</option><option>shortlisted</option><option>in_crm</option><option>dismissed</option></select></div>
    <div class="panel"><div class="table-wrap"><table class="data"><thead><tr><th>Score</th><th>Business</th><th>Why they may need us</th><th>Suggested services</th><th>Public contact</th><th></th></tr></thead><tbody id="pt"></tbody></table></div></div>`;
  const draw = () => { const q = document.getElementById('pq').value.toLowerCase(), st = document.getElementById('ps').value;
    document.getElementById('pt').innerHTML = list.filter(p => (!st || p.status === st) && (!q || JSON.stringify(p).toLowerCase().includes(q))).map(p => `<tr><td><b class="score">${p.score}</b></td>
      <td><strong>${esc(p.name)}</strong><br><span class="muted">${esc(p.category)} · ${esc(p.city || '')}</span>${p.website ? `<br><a href="${esc(/^https?:/.test(p.website) ? p.website : 'http://' + p.website)}" target="_blank" rel="noopener noreferrer">${esc(p.website.replace(/^https?:\/\//, '').slice(0, 40))}</a>` : '<br><span class="muted">no website</span>'}</td>
      <td style="max-width:260px">${p.reasons.map(esc).join('; ') || '—'}${p.note ? `<br><em>${esc(p.note.text)}</em> ${SRC(p.note.source)}` : ''}</td><td>${p.services.map(s => `<span class="chip">${esc(s)}</span>`).join(' ')}</td>
      <td>${esc(p.phone || '')}${p.email ? '<br>' + esc(p.email) : ''}<br><span class="muted" style="font-size:.75rem">${p.osm ? `<a href="${esc(p.osm)}" target="_blank" rel="noopener">OSM listing</a>` : esc(p.contactSource || '')} · ${fmtTime(p.researchedAt)}</span></td>
      <td class="row-actions">${PILL(p.status)}<button class="btn btn-xs" data-act="to_crm" data-p="${p.id}" ${p.leadId ? 'disabled' : ''}>Add to CRM</button><button class="btn btn-xs" data-act="outreach" data-p="${p.id}">Draft intro</button>${p.website ? `<button class="btn btn-xs" data-act="check" data-p="${p.id}">Check site</button>` : ''}<button class="btn btn-xs" data-act="dismiss" data-p="${p.id}">Dismiss</button></td></tr>`).join('') || '<tr><td colspan="6">No prospects yet. Run a search above.</td></tr>';
    document.querySelectorAll('[data-act]').forEach(b => b.onclick = async () => { b.disabled = true; const body = b.dataset.act === 'dismiss' ? { status: 'dismissed' } : { action: b.dataset.act };
      try { const p = await api('/api/agency/prospects/' + b.dataset.p, { method: 'PUT', body }); Object.assign(list.find(x => x.id === p.id), p); draw(); if (b.dataset.act === 'outreach') outreach(p); if (b.dataset.act === 'to_crm') toast('Added to Leads'); } catch (e) { toast(e.message); b.disabled = false; } }); };
  const outreach = p => { const d = drawer('Intro draft for ' + p.name, `<p>${SRC(p.outreach.source)} ${p.outreach.approved ? '<span class="pill pill-approved">approved</span>' : '<span class="pill pill-draft">needs your approval</span>'}</p>
      <textarea id="ot" rows="10" style="width:100%">${esc(p.outreach.text)}</textarea><p class="form-note">Nothing is sent automatically. After approving, copy it into your email or WhatsApp. Respect anyone who doesn't want to be contacted.</p>
      <div class="row-actions"><button class="btn btn-ink btn-sm" id="oa">Approve</button><button class="btn btn-sm" id="oc">Copy</button>${p.email ? `<a class="btn btn-sm" id="om" href="mailto:${esc(p.email)}">Open email</a>` : ''}${p.phone ? `<a class="btn btn-sm" target="_blank" rel="noopener" href="https://wa.me/${esc(p.phone.replace(/\D/g, ''))}">WhatsApp</a>` : ''}</div>`);
    d.el.querySelector('#oa').onclick = async () => { await api('/api/agency/prospects/' + p.id, { method: 'PUT', body: { action: 'approve_outreach' } }); toast('Approved'); d.close(); };
    d.el.querySelector('#oc').onclick = () => navigator.clipboard.writeText(d.el.querySelector('#ot').value).then(() => toast('Copied'));
    const om = d.el.querySelector('#om'); if (om) om.onclick = () => { om.href = `mailto:${p.email}?subject=${encodeURIComponent('Quick idea for ' + p.name)}&body=${encodeURIComponent(d.el.querySelector('#ot').value)}`; }; };
  draw(); ['pq', 'ps'].forEach(i => document.getElementById(i).addEventListener('input', draw));
  document.getElementById('df').onsubmit = async e => { e.preventDefault(); const fd = new FormData(e.target);
    try { const r = await api('/api/agency/discovery', { method: 'POST', body: { category: fd.get('category'), city: fd.get('city'), limit: +fd.get('limit'), checkSites: fd.get('checkSites') === 'on' } }); toast(r.message); } catch (ex) { toast(ex.message); } };
  document.getElementById('imp').onclick = () => { const d = drawer('Add prospects', `<p>Paste CSV with a header row: <code>name,website,phone,email,category,city,source</code>. Only add businesses whose details are public.</p><textarea id="csv" rows="10" style="width:100%"></textarea><button class="btn btn-ink" id="ci">Add</button>`);
    d.el.querySelector('#ci').onclick = async () => { const lines = d.el.querySelector('#csv').value.trim().split(/\r?\n/); const head = lines.shift().split(',').map(x => x.trim().toLowerCase());
      const rows = lines.map(l => { const c = l.match(/("([^"]|"")*"|[^,]*)(,|$)/g).map(x => x.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"').trim()); return Object.fromEntries(head.map((h, i) => [h, c[i] || ''])); });
      try { const r = await api('/api/agency/prospects', { method: 'POST', body: { rows } }); toast(`${r.added} added`); d.close(); ctx.refresh(); } catch (e) { toast(e.message); } }; };
  ctx.cleanup = ctx.stream.on(x => { if (x.kind === 'agency.notice' && /Discovery/.test(x.notice.title)) { toast(x.notice.title); ctx.refresh(); } });
}

export async function conversationsSection(ctx) {
  const list = await api('/api/agency/conversations');
  ctx.view.innerHTML = `<div class="panel"><div class="table-wrap"><table class="data"><thead><tr><th>Last message</th><th>Visitor</th><th>Messages</th><th>AI replies</th><th>Flags</th><th>Updated</th></tr></thead><tbody>
    ${list.map(c => `<tr class="row-link" data-c="${c.id}" tabindex="0"><td style="max-width:340px">${esc(c.last)}</td><td>${esc(c.lead || 'Anonymous')}</td><td>${c.count}</td><td>${c.ai}</td><td>${c.handoff ? '<span class="pill pill-alert">wants a person</span>' : ''}${c.consent ? '<span class="pill pill-approved">consent</span>' : ''}${c.requirementId ? '<span class="pill">estimate</span>' : ''}</td><td>${ago(c.updatedAt)} ago</td></tr>`).join('') || '<tr><td colspan="6">No conversations yet.</td></tr>'}</tbody></table></div></div>`;
  ctx.view.querySelectorAll('[data-c]').forEach(r => r.onclick = async () => { const c = await api('/api/agency/conversations/' + r.dataset.c);
    const d = drawer('Conversation', `<div class="transcript">${c.messages.map(m => `<div class="tr-${m.role}"><b>${m.role === 'user' ? 'Visitor' : 'Assistant'}</b> ${m.role === 'assistant' ? SRC({ kind: m.source || 'rules', model: m.model }) : ''}<p>${esc(m.text)}</p><time>${fmtTime(m.at)}</time></div>`).join('')}</div>
      <p class="form-note">${c.consent ? 'Visitor consented ' + fmtTime(c.consentAt) : 'No consent given: do not use for outreach.'}</p><button class="btn btn-sm" id="del">Delete conversation (privacy request)</button>`);
    d.el.querySelector('#del').onclick = async e => { if (!e.target.dataset.armed) { e.target.dataset.armed = 1; e.target.textContent = 'Click again to delete permanently'; return; } await api('/api/agency/conversations/' + c.id, { method: 'DELETE' }); d.close(); ctx.refresh(); }; });
}

function estimateHtml(e) {
  return `<div class="est-top"><div><span>Expected</span><b>${money(e.expected)}</b></div><div><span>Range</span><b>${money(e.min)} – ${money(e.max)}</b></div><div><span>Hours</span><b>${e.totalHours}</b></div><div><span>Duration</span><b>${esc(e.durationLabel)}</b></div><div><span>Confidence</span><b>${e.confidence}%</b></div></div>
    <p>${SRC(e.source)} <span class="muted">Deterministic: same inputs, same numbers. Change the rules under Pricing.</span></p>
    <div class="grid-2e"><div><h3>Hours by phase</h3><table class="data"><tbody>${e.phases.map(p => `<tr><td>${esc(p.label)}</td><td>${p.hours} h</td><td>${money(p.cost)}</td></tr>`).join('')}
      ${e.urgency ? `<tr><td>Priority delivery</td><td></td><td>${money(e.urgency)}</td></tr>` : ''}<tr><td>Contingency ${e.contingencyPct}%</td><td></td><td>${money(e.contingency)}</td></tr>${e.tax ? `<tr><td>${esc(e.taxLabel)} ${e.taxPct}%</td><td></td><td>${money(e.tax)}</td></tr>` : ''}<tr><th>Total</th><th>${e.totalHours} h</th><th>${money(e.expected)}</th></tr></tbody></table></div>
      <div><h3>Packages</h3>${e.packages.map(p => `<p><b>${esc(p.label)}</b> ${money(p.price)} · ${p.weeks} wk<br><span class="muted">${esc(p.features.join(', ') || 'Core build')}</span></p>`).join('')}
      <h3>Where the hours come from</h3><ul>${e.lines.map(l => `<li>${esc(l.label)}: ${l.hours} h</li>`).join('')}</ul></div></div>
    <div class="grid-2e"><div><h3>Risks</h3><ul>${e.risks.map(r => `<li>${esc(r)}</li>`).join('') || '<li>None flagged</li>'}</ul></div><div><h3>Milestones</h3><ul>${e.milestones.map(m => `<li>${esc(m.name)} — week ${m.week}</li>`).join('')}</ul></div></div>`;
}
export async function requirementsSection(ctx) {
  const [list, leads] = await Promise.all([api('/api/agency/requirements'), api('/api/admin/leads')]);
  ctx.actions.innerHTML = `<button class="btn btn-sm" id="fl">Analyse a lead</button>`;
  ctx.view.innerHTML = `<div class="panel"><div class="table-wrap"><table class="data"><thead><tr><th>Lead</th><th>Project</th><th>Estimate</th><th>Read by</th><th>Status</th><th>Proposal</th><th>Updated</th></tr></thead><tbody>
    ${list.map(r => `<tr class="row-link" data-r="${r.id}" tabindex="0"><td>${esc(r.lead)}</td><td><b>${esc(r.type || '')}</b><br><span class="muted">${esc((r.objective || '').slice(0, 90))}</span></td><td>${r.expected ? money(r.min) + ' – ' + money(r.max) : '—'}</td><td>${SRC(r.source)}</td><td>${PILL(r.status)}</td><td>${esc(r.proposal || '—')}</td><td>${ago(r.updatedAt)} ago</td></tr>`).join('') || '<tr><td colspan="7">No requirements yet. They appear when a visitor taps "See estimate" in the chat, or when you analyse a lead.</td></tr>'}</tbody></table></div></div>`;
  ctx.view.querySelectorAll('[data-r]').forEach(row => row.onclick = () => openRequirement(row.dataset.r, ctx, leads.leads));
  document.getElementById('fl').onclick = () => { const d = drawer('Analyse a lead', `<p>Turns a lead's message into requirements and an estimate.</p><select id="ll" style="width:100%">${leads.leads.map(l => `<option value="${l.id}">${esc(l.name)} — ${esc((l.message || '').slice(0, 60))}</option>`).join('')}</select><p><button class="btn btn-ink" id="go">Analyse</button></p>`);
    d.el.querySelector('#go').onclick = async e => { e.target.disabled = true; e.target.textContent = 'Analysing…'; try { const r = await api('/api/agency/requirements/from-lead/' + d.el.querySelector('#ll').value, { method: 'POST' }); d.close(); openRequirement(r.id, ctx, leads.leads); } catch (x) { toast(x.message); e.target.disabled = false; } }; };
}
async function openRequirement(rid, ctx, leads) {
  const r = await api('/api/agency/requirements/' + rid), s = r.srs;
  const d = drawer('Requirements and estimate', `<p>${SRC(s.source)} ${s.questions && s.questions.length ? `<br><b>Still unknown:</b> ${s.questions.map(esc).join(' ')}` : ''}</p>
    <form class="form" id="sf"><label>Objective<textarea name="objective" rows="2">${esc(s.objective)}</textarea></label><label>Audience<input name="audience" value="${esc(s.audience || '')}"></label>
      <div class="row"><label>Type<select name="projectType">${Object.entries(r.types).map(([k, v]) => `<option value="${k}" ${k === s.projectType ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label><label>Pages<input name="pages" type="number" value="${s.pages || ''}"></label>
      <label>Complexity<select name="complexity">${['simple', 'standard', 'complex'].map(k => `<option ${k === s.complexity ? 'selected' : ''}>${k}</option>`).join('')}</select></label><label>Urgency<select name="urgency">${['normal', 'soon', 'urgent'].map(k => `<option ${k === s.urgency ? 'selected' : ''}>${k}</option>`).join('')}</select></label></div>
      <fieldset class="fs-feats"><legend>Features</legend>${Object.entries(r.featureLabels).map(([k, v]) => `<label><input type="checkbox" name="features" value="${k}" ${s.features.includes(k) ? 'checked' : ''}> ${esc(v)}</label>`).join('')}</fieldset>
      <fieldset class="fs-feats"><legend>Platforms</legend>${['web', 'android', 'ios'].map(k => `<label><input type="checkbox" name="platforms" value="${k}" ${s.platforms.includes(k) ? 'checked' : ''}> ${k}</label>`).join('')}</fieldset>
      <div class="row"><label>Frontend<input name="frontend" value="${esc(s.frontend || '')}"></label><label>Backend<input name="backend" value="${esc(s.backend || '')}"></label></div>
      <div class="row"><label>Database<input name="database" value="${esc(s.database || '')}"></label><label>Authentication<input name="authentication" value="${esc(s.authentication || '')}"></label></div>
      <div class="row"><label>Security<input name="security" value="${esc(s.security || '')}"></label><label>Hosting<input name="hosting" value="${esc(s.hosting || '')}"></label></div>
      <div class="row"><label>Budget<input name="budget" value="${esc(s.budget || '')}"></label><label>Deadline<input name="deadline" value="${esc(s.deadline || '')}"></label></div>
      <label>User roles (comma separated)<input name="roles" value="${esc((s.roles || []).join(', '))}"></label><label>Integrations (comma separated)<input name="integrations" value="${esc((s.integrations || []).join(', '))}"></label>
      ${!r.leadId ? `<label>Link to lead<select name="leadId"><option value="">—</option>${leads.map(l => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select></label>` : ''}
      <div class="row-actions"><button class="btn btn-ink">Save and recalculate</button><button class="btn" type="button" id="gp" ${r.leadId ? '' : 'disabled title="Link a lead first"'}>Generate proposal</button></div></form>
    <h3>Estimate</h3><div id="est">${estimateHtml(r.estimate)}</div>`);
  const f = d.el.querySelector('#sf');
  f.onsubmit = async e => { e.preventDefault(); const fd = new FormData(f); const srs = { ...Object.fromEntries(['objective', 'audience', 'projectType', 'pages', 'complexity', 'urgency', 'frontend', 'backend', 'database', 'authentication', 'security', 'hosting', 'budget', 'deadline'].map(k => [k, fd.get(k)])),
    features: fd.getAll('features'), platforms: fd.getAll('platforms'), roles: String(fd.get('roles')).split(',').map(x => x.trim()).filter(Boolean), integrations: String(fd.get('integrations')).split(',').map(x => x.trim()).filter(Boolean) };
    try { const x = await api('/api/agency/requirements/' + rid, { method: 'PUT', body: { srs, leadId: fd.get('leadId') || undefined } }); d.el.querySelector('#est').innerHTML = estimateHtml(x.estimate); toast('Recalculated'); if (x.leadId) d.el.querySelector('#gp').disabled = false; } catch (ex) { toast(ex.message); } };
  d.el.querySelector('#gp').onclick = async e => { e.target.disabled = true; e.target.textContent = 'Writing…'; try { const p = await api('/api/agency/proposals', { method: 'POST', body: { requirementId: rid } }); toast('Proposal ' + p.ref + ' drafted'); d.close(); go('proposals'); } catch (x) { toast(x.message); e.target.disabled = false; } };
}

export async function proposalsSection(ctx) {
  const list = await api('/api/agency/proposals');
  ctx.view.innerHTML = `<div class="panel"><div class="table-wrap"><table class="data"><thead><tr><th>Ref</th><th>Project</th><th>Client</th><th>Price</th><th>Text by</th><th>Status</th><th>Client response</th><th>Updated</th></tr></thead><tbody>
    ${list.map(p => `<tr class="row-link" data-p="${p.id}" tabindex="0"><td><b>${esc(p.ref)}</b></td><td>${esc(p.title)}</td><td>${esc(p.client.name)}</td><td>${money(p.expected)}<br><span class="muted">${money(p.min)}–${money(p.max)}</span></td><td>${SRC(p.textSource)}</td><td>${PILL(p.status)}${p.projectId ? ' ' + PILL('project') : ''}</td>
      <td>${p.clientResponse ? PILL(p.clientResponse.action) : '—'}</td><td>${ago(p.updatedAt)} ago</td></tr>`).join('') || '<tr><td colspan="8">No proposals yet. Visitors can request one from the chat estimate, or generate one from Requirements.</td></tr>'}</tbody></table></div></div>`;
  ctx.view.querySelectorAll('[data-p]').forEach(r => r.onclick = () => openProposal(r.dataset.p, ctx));
}
async function openProposal(pid, ctx) {
  const p = await api('/api/agency/proposals/' + pid), e = p.estimate;
  const d = drawer(`${p.ref} · ${p.title}`, `<p>${PILL(p.status)} Text: ${SRC(p.textSource)} · Prices: ${SRC(e.source)} ${p.approvedBy ? `· approved by ${esc(p.approvedBy)}` : ''}</p>
    ${p.clientResponse ? `<p class="note-box"><b>Client ${esc(p.clientResponse.action)}</b>${p.clientResponse.package ? ' (' + esc(p.clientResponse.package) + ' package)' : ''} ${ago(p.clientResponse.at)} ago${p.clientResponse.note ? ': ' + esc(p.clientResponse.note) : ''}</p>` : ''}
    <div class="row-actions"><a class="btn btn-sm" href="/api/agency/proposals/${p.id}/pdf" target="_blank" rel="noopener">Preview PDF</a>
      ${['draft', 'rejected'].includes(p.status) ? '<button class="btn btn-ink btn-sm" data-a="approve">Approve</button><button class="btn btn-sm" data-a="reject">Reject</button>' : ''}<button class="btn btn-sm" data-a="regenerate">Regenerate</button>
      ${['approved', 'sent'].includes(p.status) ? '<button class="btn btn-taxi btn-sm" id="snd">Send to client</button>' : ''}</div>
    <form class="form" id="pf"><label>Title<input name="title" value="${esc(p.title)}"></label><label>Overview<textarea name="overview" rows="4">${esc(p.sections.overview)}</textarea></label>
      <label>Proposed solution<textarea name="solution" rows="6">${esc(p.sections.solution)}</textarea></label><label>Why us<textarea name="whyUs" rows="2">${esc(p.sections.whyUs)}</textarea></label><button class="btn btn-sm">Save text</button></form>
    <h3>Cost (pricing rules)</h3>${estimateHtml(e)}
    ${['approved', 'sent'].includes(p.status) && !p.projectId ? `<div class="panel start-proj"><h3>Start the project</h3><p>Only after the client signed the agreement and the advance payment is in your account.</p>
      <label class="consent"><input type="checkbox" id="ag"> Agreement signed</label><label class="consent"><input type="checkbox" id="pv"> Advance payment verified</label><button class="btn btn-ink btn-sm" id="sp">Create project, tasks and milestones</button></div>` : p.projectId ? '<p class="note-box">Project created. See Client projects.</p>' : ''}
    <p class="form-note">Client link (works only after approval): <code>${esc(p.link)}</code></p>`);
  d.el.querySelectorAll('[data-a]').forEach(b => b.onclick = async () => { b.disabled = true; const note = b.dataset.a === 'reject' ? (await ask('Reject', 'Reason (optional)', { required: false })) || '' : '';
    try { await api('/api/agency/proposals/' + pid, { method: 'PUT', body: { action: b.dataset.a, note } }); toast(b.dataset.a === 'regenerate' ? 'Regenerated' : 'Done'); d.close(); ctx.refresh(); openProposal(pid, ctx); } catch (x) { toast(x.message); b.disabled = false; } });
  d.el.querySelector('#pf').onsubmit = async ev => { ev.preventDefault(); const fd = new FormData(ev.target); await api('/api/agency/proposals/' + pid, { method: 'PUT', body: { title: fd.get('title'), sections: { overview: fd.get('overview'), solution: fd.get('solution'), whyUs: fd.get('whyUs') } } }); toast('Saved'); };
  const snd = d.el.querySelector('#snd'); if (snd) snd.onclick = () => sendDialog(p, ctx, d);
  const sp = d.el.querySelector('#sp'); if (sp) sp.onclick = async () => { try { const r = await api(`/api/agency/proposals/${pid}/start-project`, { method: 'POST', body: { agreementSigned: d.el.querySelector('#ag').checked, paymentVerified: d.el.querySelector('#pv').checked } });
    d.close(); drawer('Project created', `<p><b>${esc(r.order.title)}</b> with ${r.tasks} phase tasks and ${r.order.milestones.length} milestones. Assign the team in Client projects.</p>${r.clientAccount.tempPassword ? `<p class="note-box">New client account <b>${esc(r.clientAccount.email)}</b>. Temporary password (shown once): <code>${esc(r.clientAccount.tempPassword)}</code>. Share it privately; they must change it at first sign-in.</p>` : `<p>The client already has an account (${esc(r.clientAccount.email)}) and sees the project in their portal.</p>`}`); } catch (x) { toast(x.message); } };
}
function sendDialog(p, ctx, parent) {
  const d = drawer('Send ' + p.ref, `<p>Approved proposals only. ${p.client.email ? 'To ' + esc(p.client.email) : 'No client email on file.'}</p><textarea id="msg" rows="7" style="width:100%" placeholder="Leave empty for the standard message with the link"></textarea>
    <div class="row-actions"><button class="btn btn-ink btn-sm" data-ch="email">Send by email</button><button class="btn btn-sm" data-ch="manual">I'll send it myself (mark as sent)</button></div><div id="out"></div>`);
  d.el.querySelectorAll('[data-ch]').forEach(b => b.onclick = async () => { try { const r = await api(`/api/agency/proposals/${p.id}/send`, { method: 'POST', body: { channel: b.dataset.ch, message: d.el.querySelector('#msg').value } });
    d.el.querySelector('#out').innerHTML = `<p class="note-box">Marked as sent. Follow-ups scheduled for 3 and 7 days.${b.dataset.ch === 'manual' ? ' Send it now:' : ' Email sent.'}</p>${b.dataset.ch === 'manual' ? `<div class="row-actions">${r.mailto ? `<a class="btn btn-sm" href="${esc(r.mailto)}">Open email</a>` : ''}${r.whatsapp ? `<a class="btn btn-sm" target="_blank" rel="noopener" href="${esc(r.whatsapp)}">WhatsApp</a>` : ''}<button class="btn btn-sm" id="cp">Copy link</button></div>` : ''}`;
    const cp = d.el.querySelector('#cp'); if (cp) cp.onclick = () => navigator.clipboard.writeText(r.link).then(() => toast('Copied')); parent.close(); } catch (x) { toast(x.message); } });
}

export async function followupsSection(ctx) {
  const [list, leads, fs] = await Promise.all([api('/api/agency/followups'), api('/api/admin/leads'), api('/api/agency/followups/settings').catch(() => ({ autoEmail: false, emailReady: false }))]);
  ctx.actions.innerHTML = `<button class="btn btn-sm" id="nf">New reminder</button>`;
  const autoBox = `<div class="panel"><label class="consent"><input type="checkbox" id="fa" ${fs.autoEmail ? 'checked' : ''} ${fs.emailReady ? '' : 'disabled'}> <b>Send follow-up emails automatically</b></label>
    <p class="form-note">${fs.emailReady ? 'When a reminder is due, the lead gets a short, polite email by itself: new leads with no reply after a day are asked if they want a call; proposal leads get a check-in after 3 and 7 days. It is skipped if the lead has already moved on (you contacted them, they replied, won or lost), and a lead never gets more than one every 2 days. You get a pop-up for each one. If it is off, you get a pop-up and an email reminding you to follow up yourself.' : 'Email is not set up yet, so follow-ups are reminders only.'}</p></div>`;
  const due = f => Date.parse(f.dueAt) <= Date.now();
  ctx.view.innerHTML = autoBox + `<div class="panel"><div class="table-wrap"><table class="data"><thead><tr><th>Due</th><th>Lead</th><th>Reason</th><th>Draft</th><th>Status</th><th></th></tr></thead><tbody>
    ${list.map(f => `<tr class="${f.status === 'pending' && due(f) ? 'due' : ''}"><td>${fmtTime(f.dueAt)}${f.status === 'pending' && due(f) ? '<br><b class="hot-t">due</b>' : ''}</td><td>${f.lead ? `<b>${esc(f.lead.name)}</b><br><span class="muted">${esc(STAGE[f.lead.status] || f.lead.status)}</span>` : '—'}</td><td>${esc(f.reason.replace('_', ' '))}</td>
      <td style="max-width:300px">${f.draft ? esc(f.draft.text.slice(0, 140)) + '… ' + SRC(f.draft.source) : '<span class="muted">No draft yet</span>'}</td><td>${PILL(f.status)}</td>
      <td class="row-actions"><button class="btn btn-xs" data-f="${f.id}">Open</button></td></tr>`).join('') || '<tr><td colspan="6">No follow-ups. They are created when you send a proposal and when a new lead waits more than a day.</td></tr>'}</tbody></table></div></div>`;
  ctx.view.querySelectorAll('[data-f]').forEach(b => b.onclick = async () => { let f = list.find(x => x.id === b.dataset.f);
    const d = drawer('Follow-up: ' + (f.lead ? f.lead.name : ''), `<p>${PILL(f.status)} due ${fmtTime(f.dueAt)} · ${f.lead ? esc(f.lead.email || '') + ' ' + esc(f.lead.phone || '') : ''}</p><div id="dr">${f.draft ? SRC(f.draft.source) : ''}</div>
      <textarea id="ft" rows="9" style="width:100%" placeholder="Click Write draft">${esc(f.draft ? f.draft.text : '')}</textarea>
      <div class="row-actions"><button class="btn btn-sm" id="wd">${f.draft ? 'Rewrite draft' : 'Write draft'}</button><button class="btn btn-sm" id="sv">Save</button>${f.lead && f.lead.email ? '<a class="btn btn-sm" id="ml">Open email</a>' : ''}${f.lead && f.lead.phone ? '<a class="btn btn-sm" id="wa" target="_blank" rel="noopener">WhatsApp</a>' : ''}<button class="btn btn-sm" id="em">Send by email</button><button class="btn btn-ink btn-sm" id="dn">Mark done</button><button class="btn btn-sm" id="sz">Snooze 3 days</button></div>
      <p class="form-note">If automatic follow-ups are on, this is emailed by itself when it is due (if you wrote or edited a draft, your text is used). Otherwise nothing is sent unless you click Send by email.</p>`);
    const ta = d.el.querySelector('#ft'), put = body => api('/api/agency/followups/' + f.id, { method: 'PUT', body });
    const links = () => { const ml = d.el.querySelector('#ml'), wa = d.el.querySelector('#wa'); if (ml) ml.href = `mailto:${f.lead.email}?subject=${encodeURIComponent('Following up')}&body=${encodeURIComponent(ta.value)}`; if (wa) wa.href = `https://wa.me/${f.lead.phone.replace(/\D/g, '')}?text=${encodeURIComponent(ta.value)}`; };
    ta.oninput = links; links();
    d.el.querySelector('#wd').onclick = async e => { e.target.disabled = true; e.target.textContent = 'Writing…'; try { f = { ...f, ...(await api(`/api/agency/followups/${f.id}/draft`, { method: 'POST' })) }; ta.value = f.draft.text; d.el.querySelector('#dr').innerHTML = SRC(f.draft.source); links(); } catch (x) { toast(x.message); } e.target.disabled = false; e.target.textContent = 'Rewrite draft'; };
    d.el.querySelector('#sv').onclick = async () => { await put({ text: ta.value }); toast('Saved'); };
    d.el.querySelector('#em').onclick = async () => { try { await put({ text: ta.value }); await put({ send: 'email' }); toast('Sent'); d.close(); ctx.refresh(); } catch (x) { toast(x.message); } };
    d.el.querySelector('#dn').onclick = async () => { await put({ text: ta.value || undefined, status: 'done' }); d.close(); ctx.refresh(); };
    d.el.querySelector('#sz').onclick = async () => { await put({ snoozeDays: 3 }); d.close(); ctx.refresh(); }; });
  document.getElementById('fa').onchange = async e => { await api('/api/agency/followups/settings', { method: 'PUT', body: { autoEmail: e.target.checked } }); toast(e.target.checked ? 'Automatic follow-up emails on' : 'Automatic follow-up emails off'); };
  document.getElementById('nf').onclick = () => { const d = drawer('New follow-up', `<form class="form" id="nff"><label>Lead<select name="leadId">${leads.leads.map(l => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select></label><label>Due<input type="datetime-local" name="dueAt" required></label><label>Reason<select name="reason"><option value="general">General</option><option value="no_reply">No reply</option><option value="proposal">Proposal</option></select></label><button class="btn btn-ink">Add</button></form>`);
    d.el.querySelector('#nff').onsubmit = async e => { e.preventDefault(); const fd = Object.fromEntries(new FormData(e.target)); fd.dueAt = new Date(fd.dueAt).toISOString(); await api('/api/agency/followups', { method: 'POST', body: fd }); d.close(); ctx.refresh(); }; };
}

export async function meetingsSection(ctx) {
  const [list, av, leads] = await Promise.all([api('/api/agency/meetings'), api('/api/agency/settings/availability'), api('/api/inquiries').catch(() => [])]);
  const DAYS = [['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday']];
  const fmt = iso => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  ctx.actions.innerHTML = `<a class="btn btn-sm" href="/book" target="_blank" rel="noopener">Open booking page</a>`;
  const TZ = { timeZone: 'Asia/Kolkata' }, dayKey = d => new Date(d).toLocaleDateString('en-CA', TZ);
  const t = iso => new Date(iso).toLocaleTimeString('en-IN', { ...TZ, hour: '2-digit', minute: '2-digit' });
  const today = dayKey(Date.now()), tomorrow = dayKey(Date.now() + 864e5);
  const dayName = k => k === today ? 'Today' : k === tomorrow ? 'Tomorrow' : new Date(k + 'T12:00:00+05:30').toLocaleDateString('en-IN', { ...TZ, weekday: 'long', day: 'numeric', month: 'long' });
  const until = iso => { const m = Math.round((Date.parse(iso) - Date.now()) / 60000); if (m < -1) return 'started ' + Math.abs(m) + ' min ago'; if (m < 1) return 'starting now'; if (m < 60) return 'in ' + m + ' min'; const h = Math.floor(m / 60); return h < 24 ? `in ${h} h ${m % 60} min` : (d => `in ${d} day${d > 1 ? 's' : ''}`)(Math.round(h / 24)); };
  const tel = p => String(p || '').replace(/[^\d+]/g, ''), wa = p => tel(p).replace(/^\+/, '');
  const contact = (ph, em) => `<span class="mt-contact">${ph ? `<a class="btn btn-xs" href="tel:${esc(tel(ph))}">Call ${esc(ph)}</a><a class="btn btn-xs" href="https://wa.me/${esc(wa(ph))}" target="_blank" rel="noopener">WhatsApp</a>` : ''}${em ? `<a class="btn btn-xs" href="mailto:${esc(em)}">${esc(em)}</a>` : ''}</span>`;
  const upcoming = list.filter(m => ['requested', 'confirmed'].includes(m.status) && Date.parse(m.end || m.start) > Date.now() - 30 * 60000).sort((x, y) => Date.parse(x.start) - Date.parse(y.start));
  const byDay = {}; upcoming.forEach(m => (byDay[dayKey(m.start)] = byDay[dayKey(m.start)] || []).push(m));
  const mins = m => m.end ? Math.round((Date.parse(m.end) - Date.parse(m.start)) / 60000) : av.slotMinutes;
  const callbacks = leads.filter(q => q.kind === 'call' && q.status === 'new');
  const next = upcoming[0];
  const schedule = `<div class="panel mt-sched"><h2>Upcoming calls <small>${upcoming.length} booked · times in India time (IST)</small></h2>
    ${next ? `<div class="mt-next"><div><span class="muted">Next call · ${dayName(dayKey(next.start))}</span><b class="mt-big">${t(next.start)} – ${t(next.end || next.start)}</b><span class="mt-until">${until(next.start)}</span></div>
      <div><b>${esc(next.name)}</b> ${PILL(next.status)}<p>${esc(next.purpose || '')}</p>${contact(next.phone, next.email)}${next.meetLink ? ` <a class="btn btn-xs btn-ink" href="${esc(next.meetLink)}" target="_blank" rel="noopener">Join video call</a>` : ''}</div></div>` : '<p class="empty-state">No calls booked. People book on the Book a call page; new bookings appear here straight away.</p>'}
    ${Object.entries(byDay).map(([k, ms]) => `<h3 class="mt-day">${dayName(k)} <small>${ms.length} call${ms.length > 1 ? 's' : ''}</small></h3><ul class="mt-list">${ms.map(m => `<li><span class="mt-time">${t(m.start)} – ${t(m.end || m.start)}<small>${mins(m)} min · ${until(m.start)}</small></span>
      <span><b>${esc(m.name)}</b> ${PILL(m.status)}<br><span class="muted">${esc(m.purpose || '')}</span></span>${contact(m.phone, m.email)}</li>`).join('')}</ul>`).join('')}</div>
    <div class="panel"><h2>Call-back requests <small>people who asked you to call them, not yet contacted</small></h2>
    ${callbacks.length ? `<ul class="mt-list">${callbacks.map(q => `<li><span class="mt-time">${esc(q.preferredTime || 'Any time')}<small>asked ${esc(ago(q.createdAt))}</small></span><span><b>${esc(q.name)}</b><br><span class="muted">${esc(String(q.message || '').slice(0, 120))}</span></span>${contact(q.phone, q.email)}<button class="btn btn-xs btn-ink" data-cb="${q.id}">Mark as called</button></li>`).join('')}</ul>` : '<p class="muted">None waiting.</p>'}</div>`;
  ctx.view.innerHTML = schedule + `<div class="panel"><h2>All bookings</h2><div class="table-wrap"><table class="data"><thead><tr><th>When (IST)</th><th>Who</th><th>Purpose</th><th>Status</th><th></th></tr></thead><tbody>
    ${list.map(m => `<tr><td>${fmt(m.start)}</td><td><b>${esc(m.name)}</b><br><span class="muted">${esc(m.email)} ${esc(m.phone)}</span></td><td style="max-width:260px">${esc(m.purpose)}${m.notes ? '<br><span class="muted">' + esc(m.notes) + '</span>' : ''}</td><td>${PILL(m.status)}</td>
      <td class="row-actions">${m.status === 'requested' ? `<button class="btn btn-ink btn-xs" data-m="${m.id}" data-s="confirmed">Confirm</button>` : ''}${['requested', 'confirmed'].includes(m.status) ? `<button class="btn btn-xs" data-m="${m.id}" data-s="cancelled">Cancel</button><button class="btn btn-xs" data-link="${m.id}">Add call link</button>` : ''}${m.status === 'confirmed' && Date.parse(m.start) < Date.now() ? `<button class="btn btn-xs" data-m="${m.id}" data-s="done">Done</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5">No bookings yet.</td></tr>'}</tbody></table></div></div>
    <div class="panel"><h2>Availability <small>visitors only ever see these openings</small></h2><form class="form" id="avf">
      <label class="consent"><input type="checkbox" name="published" ${av.published ? 'checked' : ''}> Booking page is open</label>
      <div class="av-grid">${DAYS.map(([k, n]) => `<label>${n}<input name="${k}" value="${esc((av.weekly[k] || []).map(r => r.join('-')).join(', '))}" placeholder="closed"></label>`).join('')}</div>
      <div class="row"><label>Slot length (min)<input name="slotMinutes" type="number" value="${av.slotMinutes}"></label><label>Buffer (min)<input name="bufferMinutes" type="number" value="${av.bufferMinutes}"></label><label>Minimum notice (hours)<input name="minNoticeHours" type="number" value="${av.minNoticeHours}"></label><label>Days ahead<input name="horizonDays" type="number" value="${av.horizonDays}"></label></div>
      <label>Blocked dates (YYYY-MM-DD, comma separated)<input name="blocked" value="${esc((av.blocked || []).join(', '))}"></label>
      <p class="form-note">Format: 10:00-13:00, 15:00-18:00. Times are IST.</p><button class="btn btn-ink">Save availability</button></form></div>`;
  ctx.view.querySelectorAll('[data-cb]').forEach(b => b.onclick = async () => { await api('/api/inquiries/' + b.dataset.cb, { method: 'PUT', body: { status: 'contacted' } }); toast('Marked as called'); ctx.refresh(); });
  ctx.view.querySelectorAll('[data-s]').forEach(b => b.onclick = async () => { await api('/api/agency/meetings/' + b.dataset.m, { method: 'PUT', body: { status: b.dataset.s } }); toast('Updated'); ctx.refresh(); });
  ctx.view.querySelectorAll('[data-link]').forEach(b => b.onclick = async () => { const l = await ask('Video call link', 'Link for the call (Google Meet, Zoom, Teams…)', { type: 'url', placeholder: 'https://meet.google.com/…' }); if (l) { await api('/api/agency/meetings/' + b.dataset.link, { method: 'PUT', body: { meetLink: l } }); toast('Saved'); } });
  document.getElementById('avf').onsubmit = async e => { e.preventDefault(); const fd = new FormData(e.target);
    const weekly = Object.fromEntries(DAYS.map(([k]) => [k, String(fd.get(k) || '').split(',').map(x => x.trim().split('-').map(y => y.trim().padStart(5, '0'))).filter(x => x.length === 2 && x[0] && x[1])]));
    try { await api('/api/agency/settings/availability', { method: 'PUT', body: { weekly, published: fd.get('published') === 'on', slotMinutes: +fd.get('slotMinutes'), bufferMinutes: +fd.get('bufferMinutes'), minNoticeHours: +fd.get('minNoticeHours'), horizonDays: +fd.get('horizonDays'), blocked: String(fd.get('blocked')).split(',').map(x => x.trim()).filter(Boolean) } }); toast('Saved'); } catch (x) { toast(x.message); } };
}

export async function pricingSection(ctx) {
  const d = await api('/api/agency/settings/pricing'); let P = d.pricing; const PH = d.phases;
  ctx.actions.innerHTML = `<button class="btn btn-sm" id="rs">Reset to defaults</button>`;
  const hrsTable = (grp) => `<div class="table-wrap"><table class="data hrs"><thead><tr><th>${grp === 'types' ? 'Project type' : 'Feature'}</th>${PH.map(p => `<th>${esc(d.phaseLabels[p].replace(' development', ''))}</th>`).join('')}<th>Total h</th></tr></thead><tbody>
    ${Object.entries(P[grp]).map(([k, v]) => `<tr><td>${esc(v.label)}</td>${PH.map(p => `<td><input type="number" min="0" step="1" data-g="${grp}" data-k="${k}" data-p="${p}" value="${v.hours[p]}"></td>`).join('')}<td><b>${PH.reduce((s, p) => s + v.hours[p], 0)}</b></td></tr>`).join('')}</tbody></table></div>`;
  ctx.view.innerHTML = `<p class="note-box">Every price, hour and timeline comes from these rules. The AI never sets numbers. Estimates stay preliminary until you approve a proposal.</p>
    <form class="form" id="prf"><div class="panel"><h2>Rates</h2><div class="row"><label>Currency<input name="currency" value="${esc(P.currency)}"></label><label>Symbol<input name="symbol" value="${esc(P.symbol)}"></label><label>Hourly rate<input name="hourlyRate" type="number" value="${P.hourlyRate}"></label><label>Minimum project charge<input name="minimumCharge" type="number" value="${P.minimumCharge}"></label></div>
      <div class="row"><label>Contingency %<input name="contingencyPct" type="number" value="${P.contingencyPct}"></label><label>Tax %<input name="taxPct" type="number" value="${P.taxPct}"></label><label>Tax label<input name="taxLabel" value="${esc(P.taxLabel)}"></label><label>Hours per week per developer<input name="hoursPerWeek" type="number" value="${P.hoursPerWeek}"></label></div>
      <div class="row"><label>Complexity: simple ×<input name="cx_simple" type="number" step=".05" value="${P.complexity.simple}"></label><label>standard ×<input name="cx_standard" type="number" step=".05" value="${P.complexity.standard}"></label><label>complex ×<input name="cx_complex" type="number" step=".05" value="${P.complexity.complex}"></label></div>
      <div class="row"><label>Urgency: soon +<input name="ur_soon" type="number" step=".05" value="${P.urgency.soon}"></label><label>urgent +<input name="ur_urgent" type="number" step=".05" value="${P.urgency.urgent}"></label><label>Maintenance / month (website)<input name="mt_website" type="number" value="${P.maintenanceMonthly.website}"></label><label>Maintenance / month (other)<input name="mt_default" type="number" value="${P.maintenanceMonthly.default}"></label></div>
      <label>Payment schedule (label:percent, one per line)<textarea name="payments" rows="3">${esc(P.payments.map(x => `${x.label}:${x.pct}`).join('\n'))}</textarea></label></div>
    <div class="panel"><h2>Base hours by project type</h2>${hrsTable('types')}</div><div class="panel"><h2>Extra hours per feature</h2>${hrsTable('features')}</div>
    <p class="form-error" aria-live="polite"></p><button class="btn btn-ink">Save pricing rules</button></form>
    <div class="panel"><h2>Try it</h2><textarea id="tt" rows="3" style="width:100%" placeholder="Describe a project, e.g. Booking website for a salon with payments and WhatsApp reminders"></textarea><button class="btn btn-sm" id="tb">Estimate</button><div id="to"></div></div>`;
  const f = document.getElementById('prf');
  f.onsubmit = async e => { e.preventDefault(); const fd = new FormData(f), n = k => +fd.get(k);
    const next = { ...P, currency: fd.get('currency'), symbol: fd.get('symbol'), hourlyRate: n('hourlyRate'), minimumCharge: n('minimumCharge'), contingencyPct: n('contingencyPct'), taxPct: n('taxPct'), taxLabel: fd.get('taxLabel'), hoursPerWeek: n('hoursPerWeek'),
      complexity: { simple: n('cx_simple'), standard: n('cx_standard'), complex: n('cx_complex') }, urgency: { normal: 0, soon: n('ur_soon'), urgent: n('ur_urgent') }, maintenanceMonthly: { website: n('mt_website'), default: n('mt_default') },
      payments: String(fd.get('payments')).split('\n').map(l => l.split(':')).filter(x => x.length === 2).map(([l, p]) => ({ label: l.trim(), pct: +p })), types: structuredClone(P.types), features: structuredClone(P.features) };
    f.querySelectorAll('[data-g]').forEach(i => { next[i.dataset.g][i.dataset.k].hours[i.dataset.p] = +i.value || 0; });
    try { P = (await api('/api/agency/settings/pricing', { method: 'PUT', body: { pricing: next } })).pricing; f.querySelector('.form-error').textContent = ''; toast('Pricing saved'); } catch (x) { f.querySelector('.form-error').textContent = x.message; } };
  document.getElementById('rs').onclick = async e => { if (!e.target.dataset.armed) { e.target.dataset.armed = 1; e.target.textContent = 'Click again to reset'; return; } await api('/api/agency/settings/pricing', { method: 'PUT', body: { reset: true } }); ctx.refresh(); };
  document.getElementById('tb').onclick = async () => { const r = await api('/api/agency/estimate-preview', { method: 'POST', body: { text: document.getElementById('tt').value } }); document.getElementById('to').innerHTML = estimateHtml(r.estimate); };
}

export async function aiSection(ctx) {
  const s = await api('/api/agency/ai/status?force=1'), O = s.ollama, names = O.models.map(m => m.name);
  ctx.actions.innerHTML = `<button class="btn btn-sm" id="rc">Check again</button>`;
  ctx.view.innerHTML = `<div class="grid-2e"><div class="panel"><h2>Local AI (Ollama) ${O.reachable ? '<span class="pill pill-approved">connected</span>' : '<span class="pill pill-alert">not available</span>'}</h2>
      ${O.reachable ? `<table class="data"><thead><tr><th>Installed model</th><th>Size</th><th>In GPU now</th></tr></thead><tbody>${O.models.map(m => `<tr><td>${esc(m.name)}</td><td>${m.sizeGB} GB</td><td>${O.loaded.includes(m.name) ? 'yes' : ''}</td></tr>`).join('')}</tbody></table>`
        : `<p>${esc(O.error || '')}</p><p class="form-note">Everything still works: the free AI (no key) answers instead, then the built-in rules. ${!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) ? 'On Render this is expected: Ollama runs only on your PC and is never exposed to the internet.' : 'Install Ollama (ollama.com), run <code>ollama pull qwen2.5:7b</code>, and keep it running.'}</p>`}
      <p class="form-note">The server talks to Ollama only at the address in OLLAMA_URL (default http://127.0.0.1:11434). Browsers never see that address, and remote addresses are refused unless OLLAMA_ALLOW_REMOTE=true.</p></div>
    <div class="panel"><h2>Hosted AI (optional)</h2><p>${s.hosted.keySet ? 'API key is set on the server.' : 'No API key set (AI_API_KEY). Keys are only read from the server environment, never stored here.'}</p></div></div>
    <form class="form" id="aif"><div class="panel"><h2>Which model each agent uses</h2><p class="form-note">"auto" picks the best installed model and reuses the one already in GPU memory, so your 8 GB GPU never loads two models at once. Pick different models only if you know they fit.</p>
      <table class="data"><thead><tr><th>Agent</th><th>Model</th><th>Will use now</th></tr></thead><tbody>${s.agents.map(a => `<tr><td>${esc(a.label)}</td><td><select name="m_${a.id}"><option value="auto">auto</option>${names.map(n => `<option ${O.settings.models[a.id] === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}${O.settings.models[a.id] && O.settings.models[a.id] !== 'auto' && !names.includes(O.settings.models[a.id]) ? `<option selected>${esc(O.settings.models[a.id])} (not installed)</option>` : ''}</select></td><td>${esc(O.picks[a.id] || 'rules')}</td></tr>`).join('')}</tbody></table>
      <div class="row"><label class="consent"><input type="checkbox" name="o_enabled" ${O.settings.enabled ? 'checked' : ''}> Use Ollama</label><label>Keep model loaded for<input name="keepAlive" value="${esc(O.settings.keepAlive)}"></label><label>Timeout (ms)<input name="timeoutMs" type="number" value="${O.settings.timeoutMs}"></label><label>Context<select name="numCtx">${[2048, 4096, 8192].map(n => `<option ${n === O.settings.numCtx ? 'selected' : ''}>${n}</option>`).join('')}</select></label></div></div>
    <div class="panel"><h2>Provider order</h2><select name="order"><option value="ollama,hosted" ${s.order.join() === 'ollama,hosted' ? 'selected' : ''}>Local Ollama first, then hosted</option><option value="hosted,ollama" ${s.order.join() === 'hosted,ollama' ? 'selected' : ''}>Hosted first, then local Ollama</option><option value="ollama" ${s.order.join() === 'ollama' ? 'selected' : ''}>Local Ollama only</option></select>
      <p class="form-note">Built-in rules always come last, so the site never stops working.</p>
      <h3>Hosted provider</h3><div class="row"><label class="consent"><input type="checkbox" name="h_enabled" ${s.hosted.enabled ? 'checked' : ''}> Enabled</label><label>Type<select name="h_kind">${[['openrouter', 'OpenRouter — free models (free key, rate limited)'], ['gemini', 'Google Gemini — AI Studio (free key, small daily quota)'], ['groq', 'Groq (free tier)'], ['openai', 'OpenAI (paid)'], ['custom', 'Other OpenAI-compatible URL'], ['anthropic', 'Anthropic (paid)'], ['assemblyai', 'AssemblyAI LLM gateway']].map(([k, n]) => `<option value="${k}" ${s.hosted.kind === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label></div>
      <div class="row"><label>Base URL (OpenAI-compatible)<input name="h_base" value="${esc(s.hosted.baseUrl || '')}"></label><label>Model<input name="h_model" value="${esc(s.hosted.model || '')}" placeholder="empty = provider default"></label></div>
      <p class="form-note">Free setup: create a free key at openrouter.ai (or aistudio.google.com), put it in AI_API_KEY in Render → Environment (and in .env on your PC), pick the provider here and save. Leave Model empty for a sensible default; free models change, so check the provider's list if a test fails. Base URL is only used for "Other OpenAI-compatible URL".</p></div>
    <button class="btn btn-ink">Save AI settings</button></form>
    <div class="panel"><h2>Test</h2><div class="row-actions">${s.agents.map(a => `<button class="btn btn-xs" data-t="${a.id}">${esc(a.label)}</button>`).join('')}</div><pre id="tout" class="train-log" style="white-space:pre-wrap">Pick an agent to send a test prompt.</pre></div>`;
  document.getElementById('rc').onclick = () => ctx.refresh();
  document.getElementById('aif').onsubmit = async e => { e.preventDefault(); const fd = new FormData(e.target);
    const body = { order: String(fd.get('order')).split(','), ollama: { enabled: fd.get('o_enabled') === 'on', keepAlive: fd.get('keepAlive'), timeoutMs: +fd.get('timeoutMs'), numCtx: +fd.get('numCtx'), models: Object.fromEntries(s.agents.map(a => [a.id, String(fd.get('m_' + a.id)).replace(/ \(not installed\)$/, '')])) },
      hosted: { enabled: fd.get('h_enabled') === 'on', kind: fd.get('h_kind'), baseUrl: fd.get('h_base'), model: fd.get('h_model') } };
    try { await api('/api/agency/settings/ai', { method: 'PUT', body }); toast('Saved'); ctx.refresh(); } catch (x) { toast(x.message); } };
  ctx.view.querySelectorAll('[data-t]').forEach(b => b.onclick = async () => { const o = document.getElementById('tout'); o.textContent = 'Asking ' + b.textContent + '…';
    const r = await api('/api/agency/ai/test', { method: 'POST', body: { agent: b.dataset.t } }); o.textContent = r.ok ? `✓ ${r.source.provider} · ${r.source.model} · ${r.ms} ms\n${r.text}` : `✗ No AI available, this agent would use built-in rules.\n${(r.tried || []).join('\n')}`; });
}

export async function integrationsSection(ctx) {
  const [list, tokens] = await Promise.all([api('/api/agency/integrations'), api('/api/admin/tokens')]);
  ctx.view.innerHTML = `<div class="integ">${list.map(i => `<div class="panel"><h2>${esc(i.name)} <span class="pill pill-${/^(connected|configured|always on|available|links only|built-in|on your PC only)$/.test(i.status) ? 'approved' : 'draft'}">${esc(i.status)}</span></h2><p>${esc(i.detail || '')}</p><p class="form-note">${i.free ? 'Free. ' : 'Paid service, optional. '}${esc(i.how)}</p></div>`).join('')}</div>
    <div class="panel"><h2>Agent CLI tokens <small>for cli/abhidev.py and AI agents (Claude Code, Cursor)</small></h2>
      <p class="form-note">A token lets the command-line tool act as you (admin). It expires, can be revoked here, and cannot create other tokens. Keep it like a password.</p>
      <table class="data"><thead><tr><th>Name</th><th>Created</th><th>Expires</th><th>Last used</th><th></th></tr></thead><tbody>${tokens.map(t => `<tr><td>${esc(t.name)}</td><td>${fmtTime(t.createdAt)}</td><td>${fmtTime(t.expires)}</td><td>${t.lastUsed ? ago(t.lastUsed) + ' ago' : 'never'}</td><td><button class="btn btn-xs" data-rv="${t.id}">Revoke</button></td></tr>`).join('') || '<tr><td colspan="5">No tokens.</td></tr>'}</tbody></table>
      <form class="form" id="tkf"><div class="row"><label>Name<input name="name" value="Agent CLI"></label><label>Valid for (days)<input name="days" type="number" min="1" max="180" value="90"></label></div><button class="btn btn-ink btn-sm">Create token</button></form><div id="tko"></div></div>`;
  ctx.view.querySelectorAll('[data-rv]').forEach(b => b.onclick = async () => { await api('/api/admin/tokens/' + b.dataset.rv, { method: 'DELETE' }); toast('Revoked'); ctx.refresh(); });
  document.getElementById('tkf').onsubmit = async e => { e.preventDefault(); const fd = Object.fromEntries(new FormData(e.target));
    try { const t = await api('/api/admin/tokens', { method: 'POST', body: fd }); document.getElementById('tko').innerHTML = `<p class="note-box">Copy it now, it is shown only once:<br><code id="tkv">${esc(t.token)}</code> <button class="btn btn-xs" id="tkc">Copy</button><br>Then run: <code>python cli/abhidev.py config --url ${esc(location.origin)} --token &lt;token&gt;</code></p>`;
      document.getElementById('tkc').onclick = () => navigator.clipboard.writeText(t.token).then(() => toast('Copied')); } catch (x) { toast(x.message); } };
}
