// Studio agent: estimates, contracts (PDF), client replies, task planning and quote sending — for staff.
import { api, esc, toast, status, fmt } from './common.js';

const ACTIONS = [
  ['estimate', 'Estimate', 'Price and timeline from the brief'],
  ['summary', 'Summarise', 'Goal, features, risks, next step'],
  ['reply', 'Write client reply', 'A draft you can edit and send'],
  ['tasks', 'Plan tasks', 'Milestones to your task board'],
  ['contract', 'Contract PDF', 'Draft agreement + estimate PDFs'],
  ['send_quote', 'Send quote', 'Share quote and PDFs with the client'],
];
const inr = n => '₹' + Math.round(n).toLocaleString('en-IN');

export async function agentSection(ctx) {
  let orders = await api('/api/agent/orders');
  let current = orders[0]?.id || null;
  const log = [{ who: 'agent', html: `Hi ${esc(ctx.me.name.split(' ')[0])}. Pick a client project, then choose an action or just type what you need, for example “estimate this”, “write a reply asking for their logo” or “make the contract”.` }];
  ctx.view.innerHTML = `<div class="agent-wrap">
    <aside class="agent-list" aria-label="Client projects"></aside>
    <section class="agent-main">
      <div class="agent-head" id="ag-head"></div>
      <div class="agent-actions">${ACTIONS.map(([k, l, d]) => `<button class="agent-act" data-act="${k}" title="${esc(d)}"><b>${l}</b><span>${d}</span></button>`).join('')}</div>
      <div class="agent-log" id="ag-log" aria-live="polite"></div>
      <form class="agent-form" id="ag-form"><input name="q" type="text" autocomplete="off" placeholder="Ask the agent… e.g. “estimate this and write the reply”" aria-label="Message to the agent"><button class="btn btn-ink btn-sm">Run</button></form>
    </section></div>`;
  const listEl = ctx.view.querySelector('.agent-list'), logEl = ctx.view.querySelector('#ag-log');
  const drawList = () => {
    listEl.innerHTML = orders.length ? orders.map(o => `<button data-o="${o.id}" aria-current="${o.id === current}"><strong>${esc(o.title)}</strong>
      <span>${esc(o.clientName)} · ${esc(o.service || '')}</span>
      <span>${status(o.status)} ${o.estimate ? `<em>${inr(o.estimate.total)} · ${o.estimate.weeks}w</em>` : ''}</span></button>`).join('')
      : '<div class="empty-state">No client projects assigned to you yet. New client requests are estimated and assigned automatically.</div>';
    listEl.querySelectorAll('[data-o]').forEach(b => b.onclick = () => { current = b.dataset.o; drawList(); drawHead(); });
  };
  const drawHead = () => {
    const o = orders.find(x => x.id === current);
    ctx.view.querySelector('#ag-head').innerHTML = o ? `<div><small>Selected project</small><h2>${esc(o.title)}</h2><span class="muted">${esc(o.clientName)} · ${esc(o.budget || 'no budget given')}${o.deadline ? ' · due ' + esc(o.deadline) : ''}</span></div>
      ${o.estimate ? `<div class="agent-est"><b>${inr(o.estimate.total)}</b><span>${o.estimate.weeks} weeks · ${esc(o.estimate.budgetFit)}</span>${o.estimate.sharedWithClient ? '<span class="status delivered">sent to client</span>' : '<span class="status new">draft</span>'}</div>` : ''}` : '<div><h2>No project selected</h2></div>';
    ctx.view.querySelectorAll('.agent-act').forEach(b => b.disabled = !o);
  };
  const drawLog = () => {
    logEl.innerHTML = log.map((m, i) => `<div class="ag-msg ${m.who}">${m.html}${m.at ? `<span class="ag-time">${new Date(m.at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>` : ''}${m.draft !== undefined ? `<textarea data-draft="${i}" aria-label="Reply draft">${esc(m.draft)}</textarea><div class="row-actions"><button class="btn btn-taxi btn-xs" data-send="${i}">Send to client chat</button><button class="btn btn-xs" data-copy="${i}">Copy</button></div>` : ''}</div>`).join('');
    logEl.scrollTop = logEl.scrollHeight;
    logEl.querySelectorAll('[data-send]').forEach(b => b.onclick = async () => {
      const i = +b.dataset.send; const text = logEl.querySelector(`[data-draft="${i}"]`).value;
      try { await api('/api/agent/post-reply', { method: 'POST', body: { orderId: log[i].orderId, text } }); toast('Reply sent to the client chat'); b.disabled = true; b.textContent = 'Sent'; } catch (e) { toast(e.message); }
    });
    logEl.querySelectorAll('[data-copy]').forEach(b => b.onclick = () => { navigator.clipboard.writeText(logEl.querySelector(`[data-draft="${b.dataset.copy}"]`).value); toast('Copied'); });
  };
  async function run(action, message = '') {
    const o = orders.find(x => x.id === current);
    log.push({ who: 'me', html: esc(message || ACTIONS.find(a => a[0] === action)?.[1] || action) + (o ? ` <span class="muted">· ${esc(o.title)}</span>` : ''), at: new Date().toISOString() });
    log.push({ who: 'agent thinking', html: '<i></i><i></i><i></i>' }); drawLog();
    try {
      const r = await api('/api/agent/run', { method: 'POST', body: { orderId: o?.id, action, message } });
      log.pop();
      let html = fmt(r.text);
      if (r.estimate) html += `<table class="data ag-table"><tbody>${r.estimate.items.map(i => `<tr><td>${esc(i.label)}${i.source === 'from brief' ? ' <span class="muted">(from brief)</span>' : ''}</td><td style="text-align:right">${inr(i.cost)}</td></tr>`).join('')}
        <tr><td><b>Total</b> <span class="muted">(${inr(r.estimate.range[0])}–${inr(r.estimate.range[1])})</span></td><td style="text-align:right"><b>${inr(r.estimate.total)}</b></td></tr></tbody></table>
        ${r.estimate.assumptions.slice(-2).map(a => `<p class="muted" style="font-size:.8rem;margin:.3rem 0 0">${esc(a)}</p>`).join('')}`;
      if (r.links) html += `<div class="row-actions" style="margin-top:.5rem">${r.links.map(l => `<a class="btn btn-taxi btn-xs" href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join('')}</div>`;
      log.push(r.draft ? { who: 'agent', html: '<b>Draft reply</b> — edit it, then send it to the client chat:', draft: r.text, orderId: o?.id, at: new Date().toISOString() } : { who: 'agent', html, at: new Date().toISOString() });
      orders = await api('/api/agent/orders'); drawList(); drawHead();
    } catch (e) { log.pop(); log.push({ who: 'agent error', html: esc(e.message) }); }
    drawLog();
  }
  ctx.view.querySelectorAll('.agent-act').forEach(b => b.onclick = () => run(b.dataset.act));
  ctx.view.querySelector('#ag-form').onsubmit = e => { e.preventDefault(); const v = e.target.q.value.trim(); if (!v) return; e.target.q.value = ''; run('', v); };
  ctx.cleanup = ctx.stream.on(async d => { if (d.kind === 'orders.changed') { orders = await api('/api/agent/orders'); if (!current && orders[0]) current = orders[0].id; drawList(); drawHead(); } });
  // earlier work is saved on the server, so it is still here after a refresh or on another computer
  try {
    const runs = (await api('/api/agent/runs?limit=30')).reverse();
    if (runs.length) log.splice(1, 0, ...runs.flatMap(r => [
      { who: 'me', html: esc(r.input || ACTIONS.find(a => a[0] === r.action)?.[1] || r.action) + (r.orderTitle ? ` <span class="muted">· ${esc(r.orderTitle)}</span>` : ''), at: r.at },
      r.draft ? { who: 'agent', html: '<b>Draft reply</b>:', draft: r.text, orderId: r.orderId, at: r.at }
        : { who: 'agent', html: fmt(r.text) + ((r.links || []).length ? `<div class="row-actions" style="margin-top:.5rem">${r.links.map(l => `<a class="btn btn-taxi btn-xs" href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join('')}</div>` : ''), at: r.at }]),
      { who: 'agent sep', html: '<span class="muted">Earlier work above · new work below</span>' });
  } catch { /* history is optional */ }
  drawList(); drawHead(); drawLog();
}

// Admin view: watch what the studio agent did for each employee (read only — employees do the work).
const ACT_LABEL = Object.fromEntries([...ACTIONS.map(a => [a[0], a[1]]), ['chat', 'Question']]);
export async function agentMonitor(ctx) {
  let runs = await api('/api/agent/runs?limit=500');
  const people = [...new Map(runs.map(r => [r.by, r.byName])).entries()];
  ctx.view.innerHTML = `<p class="form-note" style="margin-top:0">Employees run the studio agent from their portal. Here you see everything it did: estimates, replies, task plans, contracts and quotes. Updates live.</p>
    <div class="kpis" id="am-k"></div>
    <div class="toolbar"><select id="am-p" aria-label="Employee"><option value="">Everyone</option>${people.map(([id, n]) => `<option value="${esc(id)}">${esc(n)}</option>`).join('')}</select>
      <select id="am-a" aria-label="Action"><option value="">All actions</option>${Object.entries(ACT_LABEL).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select>
      <input type="search" id="am-q" placeholder="Search project or text" aria-label="Search"><span class="muted" id="am-c"></span></div>
    <div class="run-list" id="am-l"></div>`;
  const draw = () => {
    const p = ctx.view.querySelector('#am-p').value, a = ctx.view.querySelector('#am-a').value, q = ctx.view.querySelector('#am-q').value.toLowerCase();
    const list = runs.filter(r => (!p || r.by === p) && (!a || r.action === a) && (!q || (r.orderTitle + ' ' + r.text + ' ' + r.input).toLowerCase().includes(q)));
    const today = new Date().toDateString();
    ctx.view.querySelector('#am-k').innerHTML = `<div class="kpi hot"><b>${runs.filter(r => new Date(r.at).toDateString() === today).length}</b><span>Agent runs today</span></div>
      <div class="kpi"><b>${runs.filter(r => r.action === 'estimate').length}</b><span>Estimates</span></div><div class="kpi"><b>${runs.filter(r => r.action === 'contract').length}</b><span>Contracts</span></div>
      <div class="kpi"><b>${runs.filter(r => r.action === 'reply').length}</b><span>Client replies drafted</span></div><div class="kpi"><b>${runs.filter(r => r.action === 'send_quote').length}</b><span>Quotes sent</span></div>`;
    ctx.view.querySelector('#am-c').textContent = list.length + ' runs';
    ctx.view.querySelector('#am-l').innerHTML = list.slice(0, 200).map(r => `<article class="run"><header><span class="act">${esc(ACT_LABEL[r.action] || r.action)}</span><b>${esc(r.orderTitle || 'General question')}</b>
      <span class="muted">by ${esc(r.byName)} · ${new Date(r.at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span></header>
      ${r.input ? `<p class="q">“${esc(r.input)}”</p>` : ''}${fmt(r.text)}${(r.links || []).length ? `<div class="row-actions" style="margin-top:.5rem">${r.links.map(l => `<a class="btn btn-xs" href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join('')}</div>` : ''}</article>`).join('')
      || '<div class="panel"><p class="muted">Nothing yet. When employees use the studio agent, every result shows up here.</p></div>';
  };
  ['am-p', 'am-a'].forEach(i => ctx.view.querySelector('#' + i).onchange = draw);
  ctx.view.querySelector('#am-q').oninput = draw;
  ctx.cleanup = ctx.stream.on(d => { if (d.kind === 'agent.run') { runs.unshift(d.run); draw(); } });
  draw();
}
