// Panels inside the chat window: the preliminary estimate (editable project summary → contact → proposal request)
// and "talk to a person". Loaded only when opened.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n, sym = '₹') => sym + Math.round(n || 0).toLocaleString('en-IN');
async function post(url, body) { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Something went wrong. Try again.'); return d; }
const srcTag = s => s && s.kind === 'ai' ? `<span class="sh-tag ai">Read by AI · ${esc(s.model || '')}</span>` : '<span class="sh-tag">Read by built-in rules</span>';

export async function openSheet(el, kind, { onClose }) {
  el.hidden = false; el.innerHTML = '<div class="sh-load"><span class="typing"><i></i><i></i><i></i></span> Preparing…</div>';
  const close = () => { el.hidden = true; el.innerHTML = ''; onClose && onClose(); };
  if (kind === 'human') return human(el, close);
  let d; try { d = await post('/api/chat-agent/summary'); } catch (e) { el.innerHTML = `<div class="sh"><p class="sh-err">${esc(e.message)}</p><button type="button" class="sh-btn" data-x>Back to chat</button></div>`; el.querySelector('[data-x]').onclick = close; return; }
  const draw = () => {
    const s = d.srs, e = d.estimate;
    el.innerHTML = `<div class="sh"><header><strong>Your project summary</strong><button type="button" class="as-x" aria-label="Back to chat" data-x>✕</button></header>
      <div class="sh-est"><span>Preliminary estimate</span><b>${money(e.min, e.symbol)} – ${money(e.max, e.symbol)}</b><small>${esc(e.typeLabel)} · about ${esc(e.durationLabel)} · ${e.totalHours} hours · confidence ${e.confidence}%</small>
        ${e.budgetFit ? `<span class="sh-fit ${e.budgetFit.fits ? 'ok' : 'no'}">${esc(e.budgetFit.text)}</span>` : ''}
        <span class="sh-tag rules">Calculated by our pricing rules, not by AI. The team confirms the final quote.</span></div>
      <div class="sh-pk">${e.packages.map(p => `<div><b>${esc(p.label)}</b><span>${money(p.price, e.symbol)}</span><small>${p.weeks} wk</small></div>`).join('')}</div>
      <form class="sh-form" novalidate><p class="sh-h">Check the details ${srcTag(s.source)}</p>
        <label>What it should do<textarea name="objective" rows="2" maxlength="600">${esc(s.objective)}</textarea></label>
        <div class="sh-row"><label>Type<select name="projectType">${Object.entries(d.types).map(([k, v]) => `<option value="${k}" ${k === s.projectType ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
          <label>Pages / screens<input name="pages" type="number" min="1" max="200" value="${s.pages || ''}"></label></div>
        <fieldset><legend>Features</legend><div class="sh-feats">${Object.entries(d.featureLabels).map(([k, v]) => `<label><input type="checkbox" name="features" value="${k}" ${s.features.includes(k) ? 'checked' : ''}> ${esc(v)}</label>`).join('')}</div></fieldset>
        <fieldset><legend>Platforms</legend><div class="sh-feats">${[['web', 'Web'], ['android', 'Android'], ['ios', 'iPhone']].map(([k, v]) => `<label><input type="checkbox" name="platforms" value="${k}" ${s.platforms.includes(k) ? 'checked' : ''}> ${v}</label>`).join('')}</div></fieldset>
        <div class="sh-row"><label>Budget<input name="budget" value="${esc(s.budget)}" placeholder="₹1.5L"></label><label>Needed by<input name="deadline" value="${esc(s.deadline)}" placeholder="within 2 months"></label></div>
        <button type="button" class="sh-btn" data-recalc>Update estimate</button>
        ${s.questions && s.questions.length ? `<p class="sh-q">To sharpen the estimate: ${s.questions.map(esc).join(' ')}</p>` : ''}
        <p class="sh-h">Send it to the team</p>
        <div class="sh-row"><label>Name<input name="name" autocomplete="name" required></label><label>Company <small>(optional)</small><input name="company" autocomplete="organization"></label></div>
        <div class="sh-row"><label>Email<input name="email" type="email" autocomplete="email"></label><label>Phone / WhatsApp<input name="phone" type="tel" autocomplete="tel"></label></div>
        <label class="sh-consent"><input type="checkbox" name="consent"> I agree that ${'Abhi Developers'} stores this conversation and my details to reply about this project. You can ask us to delete them at any time.</label>
        <p class="sh-err" aria-live="polite"></p>
        <div class="sh-acts"><button type="button" class="sh-btn" data-send="0">Send summary</button><button type="button" class="sh-btn primary" data-send="1">Request a proposal</button></div>
      </form></div>`;
    el.querySelector('[data-x]').onclick = close;
    const f = el.querySelector('form'), err = el.querySelector('.sh-err');
    try { const n = localStorage.getItem('ad.visitorName'); if (n) f.name.value = n; } catch { /* ignore */ }
    const edits = () => { const fd = new FormData(f); return { objective: fd.get('objective'), projectType: fd.get('projectType'), pages: fd.get('pages'), features: fd.getAll('features'), platforms: fd.getAll('platforms'), budget: fd.get('budget'), deadline: fd.get('deadline') }; };
    el.querySelector('[data-recalc]').onclick = async b => { b.target.disabled = true; try { const x = await post('/api/chat-agent/recalc', { srs: edits() }); d = { ...d, ...x }; draw(); } catch (ex) { err.textContent = ex.message; b.target.disabled = false; } };
    el.querySelectorAll('[data-send]').forEach(b => b.onclick = async () => {
      err.textContent = ''; const fd = new FormData(f); b.disabled = true;
      try { const r = await post('/api/chat-agent/confirm', { srs: edits(), name: fd.get('name'), email: fd.get('email'), phone: fd.get('phone'), company: fd.get('company'), consent: fd.get('consent') === 'on', wantProposal: b.dataset.send === '1' });
        el.innerHTML = `<div class="sh sh-done"><h3>Sent</h3><p>${esc(r.message)}</p><p class="sh-q">Reference ${esc(r.ref)}${r.proposal ? ' · proposal ' + esc(r.proposal.ref) : ''}. Want to talk it through? <a href="/book">Book a call</a>.</p><button type="button" class="sh-btn" data-x>Back to chat</button></div>`;
        el.querySelector('[data-x]').onclick = close;
      } catch (ex) { err.textContent = ex.message; b.disabled = false; } });
  };
  draw();
}

function human(el, close) {
  el.innerHTML = `<div class="sh"><header><strong>Talk to a person</strong><button type="button" class="as-x" aria-label="Back to chat" data-x>✕</button></header>
    <p>Leave your details and someone from the team will contact you within one working day. Or reach us now:</p>
    <p class="sh-acts"><a class="sh-btn" id="h-wa" target="_blank" rel="noopener">WhatsApp</a><a class="sh-btn" id="h-tel">Call</a><a class="sh-btn" href="/book">Book a call</a></p>
    <form class="sh-form" novalidate><div class="sh-row"><label>Name<input name="name" autocomplete="name"></label><label>Phone / WhatsApp<input name="phone" type="tel" autocomplete="tel"></label></div>
      <label>Email<input name="email" type="email" autocomplete="email"></label>
      <label class="sh-consent"><input type="checkbox" name="consent"> I agree that you store these details and this conversation to contact me.</label>
      <p class="sh-err" aria-live="polite"></p><button class="sh-btn primary">Ask for a call back</button></form></div>`;
  el.querySelector('[data-x]').onclick = close;
  post('/api/chat-agent/human', {}).then(d => { if (d.whatsapp) { el.querySelector('#h-wa').href = d.whatsapp; el.querySelector('#h-tel').href = 'tel:' + d.phone.replace(/\s/g, ''); } }).catch(() => {});
  el.querySelector('form').onsubmit = async e => { e.preventDefault(); const fd = new FormData(e.target), err = el.querySelector('.sh-err'); err.textContent = '';
    if (fd.get('consent') !== 'on') { err.textContent = 'Please tick the box so we may contact you.'; return; }
    try { const r = await post('/api/chat-agent/human', { name: fd.get('name'), email: fd.get('email'), phone: fd.get('phone'), consent: true, call: true });
      if (r.needDetails) { err.textContent = 'Add your name and a phone number or email.'; return; }
      el.innerHTML = `<div class="sh sh-done"><h3>Done</h3><p>${esc(r.message)}</p><button type="button" class="sh-btn" data-x>Back to chat</button></div>`; el.querySelector('[data-x]').onclick = close;
    } catch (ex) { err.textContent = ex.message; } };
}
