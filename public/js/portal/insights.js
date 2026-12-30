// Leads pipeline (admin / employees with the inquiries permission) and team insights (ML) for admin and employees.
import { api, esc, toast, fmtTime, ago, status, lineChart, barChart, donut, drawer } from './common.js';

const GRADE = g => `<span class="grade grade-${esc(String(g || '').toLowerCase())}">${esc(g || '—')}</span>`;
const inr = n => '₹' + Math.round(n || 0).toLocaleString('en-IN');
const inrShort = n => n >= 1e7 ? '₹' + (n / 1e7).toFixed(1) + 'Cr' : n >= 1e5 ? '₹' + (n / 1e5).toFixed(1) + 'L' : inr(n);
const fc = e => e.forecast == null ? '—' : e.forecast;
const SRC = { contact: 'Contact form', call: 'Call request', assistant: 'Assistant chat', voice: 'Voice assistant', 'start-page': 'Quote page', embed: 'Website widget', api: 'API / integration', portal: 'Client portal' };
const STATUSES = ['new', 'contacted', 'interested', 'requirements', 'estimation', 'proposal_generated', 'proposal_sent', 'negotiation', 'won', 'lost'];
const ST_LABEL = { new: 'New', contacted: 'Contacted', interested: 'Interested', requirements: 'Requirements collected', estimation: 'Estimation pending', proposal_generated: 'Proposal generated', proposal_sent: 'Proposal sent', negotiation: 'Negotiation', won: 'Won', lost: 'Lost' };

function leadDrawer(q, team, isAdmin, onChange) {
  const L = q.lead || {}; const sec = q.sectorName || q.sector || '—';
  const d = drawer(`${q.name} · ${q.ref || ''}`, `
    <div class="lead-top">${GRADE(L.grade)}<b class="lead-score">${L.score ?? '—'}<small>/100</small></b><span>${esc(L.nextAction || '')}</span></div>
    <dl class="lead-dl"><dt>Contact</dt><dd>${q.email ? `<a href="mailto:${esc(q.email)}">${esc(q.email)}</a>` : ''}${q.phone ? `<br><a href="tel:${esc(q.phone)}">${esc(q.phone)}</a> · <a href="https://wa.me/${esc(q.phone.replace(/\D/g, ''))}" target="_blank" rel="noopener">WhatsApp</a>` : ''}</dd>
      <dt>Company</dt><dd>${esc(q.company || '—')}</dd><dt>Sector</dt><dd>${esc(sec)}${q.service ? ' · ' + esc(q.service) : ''}</dd>
      <dt>Budget · timeline</dt><dd>${esc(q.budget || '—')} · ${esc(q.timeline || '—')}</dd>
      <dt>Likely value</dt><dd>${L.value ? `${esc(L.value.label)} <span class="muted">(${esc(L.value.service)}, ${esc(L.value.budgetFit)})</span>` : '—'}</dd>
      <dt>Came from</dt><dd>${(q.sources || [q.source]).map(s => esc(SRC[s] || s)).join(', ')}${q.utm && Object.keys(q.utm).length ? `<br><span class="muted">${Object.entries(q.utm).map(([k, v]) => esc(k + ': ' + v)).join(' · ')}</span>` : ''}${q.touches > 1 ? `<br>${q.touches} contacts` : ''}</dd>
      <dt>Received</dt><dd>${fmtTime(q.createdAt)}${q.preferredTime ? `<br>Call: ${esc(q.preferredTime)}` : ''}</dd></dl>
    <h3>Why this score</h3><ul class="lead-why">${(L.signals || []).map(s => `<li><b>${s.points > 0 ? '+' : ''}${s.points}</b> ${esc(s.why)}</li>`).join('') || '<li class="muted">No signals</li>'}</ul>
    <h3>Message</h3><p class="lead-msg">${esc(q.message || '—')}</p>
    ${(q.notes || []).length ? `<h3>Notes</h3>${q.notes.map(n => `<p class="muted">${esc(n.by)}, ${ago(n.at)} ago: ${esc(n.text)}</p>`).join('')}` : ''}
    <form class="form" id="lf"><div class="row"><label>Status<select name="status">${STATUSES.map(s => `<option value="${s}" ${s === q.status ? 'selected' : ''}>${ST_LABEL[s]}</option>`).join('')}</select></label>
      ${isAdmin ? `<label>Assigned to<select name="assignedTo"><option value="">—</option>${team.map(u => `<option value="${u.id}" ${q.assignedTo === u.id ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>` : ''}</div>
      <label>Add a note<textarea name="note" style="min-height:70px" placeholder="Called, sending quote Friday"></textarea></label><button class="btn btn-ink">Save</button></form>`);
  d.el.querySelector('#lf').onsubmit = async e => { e.preventDefault(); const b = Object.fromEntries(new FormData(e.target)); if (!b.note) delete b.note;
    try { await api('/api/inquiries/' + q.id, { method: 'PUT', body: b }); toast('Saved'); d.close(); onChange(); } catch (ex) { toast(ex.message); } };
}

export async function leadsSection(ctx) {
  const isAdmin = ctx.me.role === 'admin';
  const [data, team] = await Promise.all([api(isAdmin ? '/api/admin/leads' : '/api/inquiries').then(x => Array.isArray(x) ? { leads: x, summary: null } : x), api('/api/team').catch(() => [])]);
  const names = Object.fromEntries(((data.summary && data.summary.sectors) || []).map(s => [s.id, s.name]));
  const leads = data.leads.map(q => ({ ...q, sectorName: names[q.sector] || q.sector || '' }));
  ctx.actions.innerHTML = isAdmin ? `<button class="btn btn-taxi btn-sm" id="cap">Capture links</button><a class="btn btn-sm" href="/api/admin/leads.csv" download>Export CSV</a>` : '';
  const S = data.summary;
  ctx.view.innerHTML = `${S ? `<div class="kpis"><div class="kpi hot"><b>${S.hot}</b><span>Hot leads open</span></div><div class="kpi"><b>${S.warm}</b><span>Warm</span></div><div class="kpi"><b>${S.cold}</b><span>Cold</span></div>
      <div class="kpi"><b>${inrShort(S.pipeline)}</b><span>Open pipeline (estimated)</span></div><div class="kpi"><b>${S.won}</b><span>Won</span></div></div>
    <div class="grid-2e"><div class="panel"><h2>Open leads by sector</h2>${donut(Object.fromEntries(Object.entries(S.bySector).map(([k, v]) => [names[k] || 'Not sure yet', v])))}</div>
      <div class="panel"><h2>Where leads come from</h2>${donut(Object.fromEntries(Object.entries(S.bySource).map(([k, v]) => [SRC[k] || k, v])))}</div></div>` : ''}
    <div class="toolbar"><input type="search" id="lq" placeholder="Search name, email, message" aria-label="Search leads">
      <select id="lg" aria-label="Grade"><option value="">All grades</option><option>Hot</option><option>Warm</option><option>Cold</option></select>
      <select id="ls" aria-label="Sector"><option value="">All sectors</option>${Object.entries(names).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select>
      <select id="lo" aria-label="Sort"><option value="new">Newest first</option><option value="score">Best score first</option></select><select id="lt" aria-label="Status"><option value="open">Open</option><option value="">All</option>${STATUSES.map(s => `<option value="${s}">${ST_LABEL[s]}</option>`).join('')}</select></div>
    <div class="panel"><div class="table-wrap"><table class="data"><thead><tr><th>Score</th><th>Lead</th><th>Sector · budget · timeline</th><th>Likely value</th><th>Next step</th><th>Source</th><th>Status</th></tr></thead><tbody id="lb"></tbody></table></div></div>`;
  const draw = () => {
    const q = document.getElementById('lq').value.toLowerCase(), g = document.getElementById('lg').value, sc = document.getElementById('ls').value, st = document.getElementById('lt').value;
    const so = document.getElementById('lo').value; try { localStorage.setItem('leads.sort', so); } catch { /* ignore */ }
    const when = x => x.lastContactAt || x.createdAt;
    const rows = leads.filter(x => (!q || JSON.stringify([x.name, x.email, x.phone, x.company, x.message]).toLowerCase().includes(q)) && (!g || (x.lead && x.lead.grade === g)) && (!sc || x.sector === sc)
      && (st === 'open' ? !['won', 'lost', 'closed'].includes(x.status) : !st || x.status === st)).sort((a, b) => so === 'score' ? ((b.lead ? b.lead.score : 0) - (a.lead ? a.lead.score : 0)) || when(b).localeCompare(when(a)) : when(b).localeCompare(when(a)));
    document.getElementById('lb').innerHTML = rows.map(x => `<tr data-l="${x.id}" class="row-link" tabindex="0"><td>${GRADE(x.lead && x.lead.grade)}<br><b>${x.lead ? x.lead.score : '—'}</b></td>
      <td><strong>${esc(x.name)}</strong>${x.status === 'new' && Date.now() - Date.parse(when(x)) < 864e5 ? ' <span class="status open">NEW</span>' : ''}${x.company ? `<br>${esc(x.company)}` : ''}${x.email ? `<br><a href="mailto:${esc(x.email)}">${esc(x.email)}</a>` : ''}${x.phone ? `<br><a href="tel:${esc(x.phone.replace(/\s/g, ''))}">${esc(x.phone)}</a>` : ''}${x.kind === 'call' && x.preferredTime ? `<br><span class="status open">Call: ${esc(x.preferredTime)}</span>` : ''}<br><span class="muted">${ago(x.createdAt)} ago</span></td>
      <td>${esc(x.sectorName || '—')}<br><span class="muted">${esc(x.budget || '—')} · ${esc(x.timeline || '—')}</span></td>
      <td>${x.lead && x.lead.value ? esc(x.lead.value.label) : '—'}</td><td style="max-width:200px">${esc(x.lead ? x.lead.nextAction : '')}</td>
      <td>${esc(SRC[x.source] || x.source || x.kind)}${x.touches > 1 ? `<br><span class="muted">${x.touches}×</span>` : ''}</td><td><span class="status ${esc(x.status)}">${esc(ST_LABEL[x.status] || x.status)}</span></td></tr>`).join('') || '<tr><td colspan="7">No leads match.</td></tr>';
    document.querySelectorAll('[data-l]').forEach(r => { const open = () => leadDrawer(leads.find(x => x.id === r.dataset.l), team, isAdmin, ctx.refresh); r.onclick = e => { if (!e.target.closest("a")) open(); }; r.onkeydown = e => { if (e.key === 'Enter') open(); }; });
  };
  try { const v = localStorage.getItem('leads.sort'); if (v) document.getElementById('lo').value = v; } catch { /* ignore */ }
  ['lq', 'lg', 'ls', 'lt', 'lo'].forEach(i => document.getElementById(i).addEventListener(i === 'lq' ? 'input' : 'change', draw)); draw();
  if (isAdmin) document.getElementById('cap').onclick = () => captureDrawer();
  ctx.cleanup = ctx.stream.on(d => { if (d.kind === 'lead') { toast(`New ${d.grade || ''} lead${d.name ? ': ' + d.name : ''}`); ctx.refresh(); } });
}

async function captureDrawer() {
  const c = await api('/api/admin/capture');
  const d = drawer('Capture leads from outside', `
    <p>Every route below lands in this list, scored and sorted. Duplicates from the same email or phone are merged.</p>
    <h3>1. Share link</h3><p class="muted">For Instagram bio, WhatsApp status, email signature, LinkedIn.</p>
    <div class="copy-row"><input readonly value="${esc(c.link)}" id="cl"><button class="btn btn-xs" data-copy="cl">Copy</button></div>
    <label>Tag the link by where you post it<input id="src" placeholder="instagram" pattern="[\\w-]+"></label>
    <h3>2. QR code</h3><p class="muted">For visiting cards, flyers and site boards.</p><div class="qr-box" id="qrb">${c.qr}</div><button class="btn btn-xs" id="qrd">Download QR (SVG)</button>
    <h3>3. Widget on any website</h3><p class="muted">Paste before &lt;/body&gt; on a client's or partner's site. Adds a "Get a quote" button.</p>
    <div class="copy-row"><input readonly value="${esc(c.embed)}" id="ce"><button class="btn btn-xs" data-copy="ce">Copy</button></div>
    <h3>4. Forms and tools</h3><p class="muted">Google Forms (Apps Script), Zapier, Make or n8n can POST JSON to this address: name, email or phone, message, plus optional sector, budget, timeline, company. Set LEAD_API_KEY in the server settings and send it as the X-Lead-Key header to skip rate limits.</p>
    <div class="copy-row"><input readonly value="${esc(c.api)}" id="ca"><button class="btn btn-xs" data-copy="ca">Copy</button></div>
    <h3>5. On this website</h3><p class="muted">The assistant and the voice agent ask for sector, budget, timeline and contact when someone wants a quote, and the contact form and client portal feed in too.</p>`);
  d.el.querySelectorAll('[data-copy]').forEach(b => b.onclick = async () => { try { await navigator.clipboard.writeText(d.el.querySelector('#' + b.dataset.copy).value); b.textContent = 'Copied'; } catch { d.el.querySelector('#' + b.dataset.copy).select(); } });
  d.el.querySelector('#src').oninput = async e => { const v = e.target.value.replace(/[^\w-]/g, ''); const x = await api('/api/admin/capture?src=' + encodeURIComponent(v)); d.el.querySelector('#cl').value = x.link; d.el.querySelector('#qrb').innerHTML = x.qr; };
  d.el.querySelector('#qrd').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([d.el.querySelector('#qrb').innerHTML], { type: 'image/svg+xml' })); a.download = 'abhi-developers-quote-qr.svg'; a.click(); };
}

// ---------- team insights ----------
const LEVEL = { alert: 'flag-alert', warn: 'flag-warn', good: 'flag-good' };
const flagList = fl => fl.length ? `<ul class="flags">${fl.map(f => `<li class="${LEVEL[f.level] || ''}">${esc(f.text)}</li>`).join('')}</ul>` : '<p class="muted">Nothing unusual this week.</p>';
const trendTxt = t => t > .5 ? `<span class="up">▲ ${t}/wk</span>` : t < -.5 ? `<span class="down">▼ ${Math.abs(t)}/wk</span>` : '<span class="muted">steady</span>';
const weekLabels = n => Array.from({ length: n }, (_, i) => `0000-${i === n - 1 ? 'now' : '−' + (n - 1 - i) + 'w'}`);
function trainLog(model) {
  return `<div class="train-log" aria-live="polite">${(model.log || []).map(l => l.step ? `<div>› ${esc(l.step)}</div>` : `<div class="muted">  iteration ${l.iteration}: inertia ${l.inertia}</div>`).join('')}
    <div>› Done in ${model.ms} ms · ${model.samples} samples · ${model.features.length} features</div></div>`;
}
function featureTable(me, avg, features) {
  return `<div class="table-wrap"><table class="data"><thead><tr><th>Measure</th><th>You (4-week avg)</th><th>This week</th><th>Team avg</th></tr></thead><tbody>${features.map(f =>
    `<tr><td>${esc(f.label)}</td><td><b>${f.key === 'afterHours' ? Math.round(me.last4[f.key] * 100) + '%' : me.last4[f.key]}</b></td><td>${f.key === 'afterHours' ? Math.round((me.thisWeek[f.key] || 0) * 100) + '%' : (me.thisWeek[f.key] ?? '—')}</td><td>${f.key === 'afterHours' ? Math.round(avg[f.key] * 100) + '%' : avg[f.key]}</td></tr>`).join('')}</tbody></table></div>`;
}

export async function insightsSelfSection(ctx) {
  let d = await api('/api/ml/me');
  ctx.actions.innerHTML = `<button class="btn btn-taxi btn-sm" id="tr">Train model now</button>`;
  const draw = () => {
    const me = d.me, m = d.model;
    if (!me) { ctx.view.innerHTML = '<div class="empty-state">Insights appear once you have some activity in the portal (tasks, chat replies, studio agent).</div>'; return; }
    ctx.view.innerHTML = `<p class="note-box">This model learns only from what you do inside this portal: tasks, hours you log, client chat replies, studio-agent runs and sign-ins. Nothing outside the website is tracked. A summary goes to the admin each time it trains.</p>
      <div class="kpis"><div class="kpi hot"><b>${me.score}</b><span>Output index this week (0–100)</span></div><div class="kpi"><b>${fc(me)}</b><span>${me.needsHistory ? 'Forecast after 3 active weeks' : 'Forecast next week'}</span></div>
        <div class="kpi"><b style="font-size:1.4rem">${trendTxt(me.trend)}</b><span>Trend, last 8 weeks</span></div><div class="kpi"><b style="font-size:1.3rem">${esc(me.style ? me.style.name : '—')}</b><span>Work style</span></div></div>
      <div class="grid-2e"><div class="panel"><h2>Output index, 12 weeks</h2>${lineChart([{ name: 'Output index', values: me.scores }], weekLabels(me.scores.length), { h: 190 })}</div>
        <div class="panel"><h2>This week</h2>${flagList(me.flags)}${me.style ? `<p class="muted">${esc(me.style.note)}</p>` : ''}${me.tips.length ? `<h3 style="margin-top:1rem">Suggestions</h3><ul>${me.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}</div></div>
      <div class="panel"><h2>What the model sees</h2>${featureTable(me, d.teamAvg, m.features)}</div>
      <div class="panel"><h2>Last training run <small>${fmtTime(m.trainedAt)} · ${esc(m.by)}</small></h2>${trainLog(m)}</div>`;
  };
  draw();
  document.getElementById('tr').onclick = async e => { e.target.disabled = true; e.target.textContent = 'Training…';
    try { d = await api('/api/ml/train', { method: 'POST' }); draw(); toast('Model trained. A report was sent to the admin.'); } catch (ex) { toast(ex.message); } finally { e.target.disabled = false; e.target.textContent = 'Train model now'; } };
}

export async function insightsAdminSection(ctx) {
  const d = await api('/api/admin/ml'); const m = d.model;
  ctx.actions.innerHTML = `<button class="btn btn-taxi btn-sm" id="tr">Train model now</button>`;
  const flags = d.employees.flatMap(e => e.flags.map(f => ({ ...f, name: e.name })));
  ctx.view.innerHTML = `<div class="kpis"><div class="kpi hot"><b>${d.employees.length}</b><span>Team members analysed</span></div><div class="kpi"><b>${flags.length}</b><span>Things to look at</span></div>
      <div class="kpi"><b>${m.samples}</b><span>Weekly samples</span></div><div class="kpi"><b>${d.clusters.length}</b><span>Work-style groups</span></div><div class="kpi"><b style="font-size:1.1rem">${ago(m.trainedAt)} ago</b><span>Last trained</span></div></div>
    ${flags.length ? `<div class="panel"><h2>Needs attention</h2><ul class="flags">${flags.map(f => `<li class="${LEVEL[f.level] || ''}"><b>${esc(f.name)}</b>: ${esc(f.text)}</li>`).join('')}</ul></div>` : ''}
    <div class="panel"><h2>Team <small>click a row for the full report</small></h2><div class="table-wrap"><table class="data"><thead><tr><th>Person</th><th>Output index</th><th>Trend</th><th>Forecast</th><th>Work style</th><th>Tasks (4-wk avg)</th><th>Reply time</th><th>Flags</th></tr></thead><tbody>
      ${d.employees.sort((a, b) => b.score - a.score).map(e => `<tr data-e="${e.id}" class="row-link" tabindex="0"><td><strong>${esc(e.name)}</strong><br><span class="muted">${esc(e.title || e.email)}</span></td><td><b>${e.score}</b></td><td>${trendTxt(e.trend)}</td><td>${fc(e)}</td>
        <td>${esc(e.style ? e.style.name : '—')}</td><td>${e.last4.tasksDone}</td><td>${e.last4.replyMins} min</td><td>${e.flags.length ? `<span class="status pending">${e.flags.length}</span>` : '—'}</td></tr>`).join('') || '<tr><td colspan="8">No employees yet. Add them under People.</td></tr>'}</tbody></table></div></div>
    <div class="grid-2e"><div class="panel"><h2>Work-style groups (k-means)</h2>${d.clusters.map(c => `<p><b>${esc(c.name)}</b> — ${esc(c.members.join(', ') || 'nobody')}<br><span class="muted">${esc(c.note)}</span></p>`).join('') || '<p class="muted">No data yet.</p>'}</div>
      <div class="panel"><h2>Training run <small>${esc(m.by)}</small></h2>${trainLog(m)}</div></div>
    <div class="panel"><h2>Reports <small>sent each time the model trains (daily, and when anyone presses Train)</small></h2><div id="reps">${d.reports.map(r => `<div class="report-line"><time>${fmtTime(r.at)}</time><span><b>${esc(r.by)}</b> — ${esc(r.summary)}</span></div>`).join('') || '<p class="muted">No reports yet.</p>'}</div></div>`;
  ctx.view.querySelectorAll('[data-e]').forEach(r => { const open = () => { const e = d.employees.find(x => x.id === r.dataset.e);
    drawer(`${e.name} — insights`, `<div class="kpis"><div class="kpi hot"><b>${e.score}</b><span>Output index</span></div><div class="kpi"><b>${fc(e)}</b><span>Forecast</span></div><div class="kpi"><b>${e.openTasks}</b><span>Open tasks</span></div></div>
      ${lineChart([{ name: 'Output index', values: e.scores }], weekLabels(e.scores.length), { h: 180 })}<h3>This week</h3>${flagList(e.flags)}
      ${e.tips.length ? `<h3>Suggestions to discuss</h3><ul>${e.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}<h3>Measures</h3>${featureTable(e, d.teamAvg, m.features)}`); };
    r.onclick = open; r.onkeydown = ev => { if (ev.key === 'Enter') open(); }; });
  document.getElementById('tr').onclick = async e => { e.target.disabled = true; e.target.textContent = 'Training…'; try { await api('/api/ml/train', { method: 'POST' }); toast('Model trained'); ctx.refresh(); } catch (ex) { toast(ex.message); e.target.disabled = false; } };
  ctx.cleanup = ctx.stream.on(x => { if (x.kind === 'ml.report') { const el = document.getElementById('reps'); if (el) el.insertAdjacentHTML('afterbegin', `<div class="report-line"><time>${fmtTime(x.report.at)}</time><span><b>${esc(x.report.by)}</b> — ${esc(x.report.summary)}</span></div>`); } });
}
