// Admin → Site content: team groups and members (About page), contact details, and any website text.
import { api, ask, esc, toast, drawer, upload } from './common.js';
import { DICT, LANGS, loadAllLangs } from '../i18n.js';
import { SITE } from '../site-config.js';

const GROUP_IDEAS = ['Leadership', 'Developers', 'Designers', 'UI/UX designers', 'AI engineers', 'Video editors', 'Marketing', 'Interns'];
const initials = n => String(n || '').trim().split(/\s+/).filter(Boolean).map(w => w[0]).filter((c, i, a) => i === 0 || i === a.length - 1).join('').toUpperCase();
const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export async function siteSection(ctx) {
  let tab = sessionStorage.getItem('ad.siteTab') || 'team';
  ctx.actions.innerHTML = `<a class="btn btn-sm" href="/about" target="_blank" rel="noopener">View About page ↗</a>`;
  const [site] = await Promise.all([api('/api/admin/site'), loadAllLangs()]); // the text editor needs every language
  ctx.view.innerHTML = `<div class="tabs" role="tablist">${[['team', 'Team'], ['contact', 'Contact details'], ['text', 'Website text']].map(([k, l]) => `<button role="tab" class="tab ${k === tab ? 'on' : ''}" data-tab="${k}" aria-selected="${k === tab}">${l}</button>`).join('')}</div><div id="site-body"></div>`;
  const body = ctx.view.querySelector('#site-body');
  const show = k => { tab = k; sessionStorage.setItem('ad.siteTab', k); ctx.view.querySelectorAll('[data-tab]').forEach(b => { b.classList.toggle('on', b.dataset.tab === k); b.setAttribute('aria-selected', b.dataset.tab === k); });
    ({ team: teamTab, contact: contactTab, text: textTab })[k](body, site); };
  ctx.view.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => show(b.dataset.tab));
  show(tab);
}

// ---------- team ----------
function teamTab(body, site) {
  let { groups, members } = JSON.parse(JSON.stringify({ groups: site.groups, members: site.members }));
  let timer;
  const persist = () => { clearTimeout(timer); timer = setTimeout(async () => {
    try { const r = await api('/api/admin/site/team', { method: 'PUT', body: { groups, members } }); site.groups = r.groups; site.members = r.members; toast('Saved. The About page is updated.'); }
    catch (e) { toast(e.message); } }, 500); };
  const draw = () => {
    groups.sort((a, b) => a.order - b.order);
    body.innerHTML = `<div class="panel"><h2>Team groups <small>shown on the About page in this order</small></h2>
      <div class="group-list">${groups.map((g, i) => `<div class="group-pill"><b>${esc(g.name)}</b><span class="muted">${members.filter(m => m.group === g.id).length}</span>
        <button class="btn btn-xs" data-gup="${i}" aria-label="Move ${esc(g.name)} up" ${i === 0 ? 'disabled' : ''}>↑</button><button class="btn btn-xs" data-gdown="${i}" aria-label="Move ${esc(g.name)} down" ${i === groups.length - 1 ? 'disabled' : ''}>↓</button>
        <button class="btn btn-xs" data-gren="${i}">Rename</button><button class="btn btn-xs" data-gdel="${i}" ${groups.length < 2 ? 'disabled' : ''}>Delete</button></div>`).join('')}</div>
      <form class="inline-form" id="gadd"><input name="name" list="gideas" placeholder="New group, for example Designers" required aria-label="New group name"><datalist id="gideas">${GROUP_IDEAS.filter(n => !groups.some(g => g.name.toLowerCase() === n.toLowerCase())).map(n => `<option value="${esc(n)}">`).join('')}</datalist><button class="btn btn-taxi btn-sm">Add group</button></form></div>
      ${groups.map(g => `<div class="panel"><h2>${esc(g.name)} <small>${members.filter(m => m.group === g.id).length} people</small><button class="btn btn-taxi btn-xs" data-madd="${esc(g.id)}">Add person</button></h2>
        <div class="member-admin">${members.filter(m => m.group === g.id).sort((a, b) => a.order - b.order).map(m => `<article class="m-card ${m.visible === false ? 'hidden-m' : ''}">
          <div class="m-photo">${m.photo ? `<img src="${esc(m.photo)}" alt="">` : `<span>${esc(initials(m.name))}</span>`}</div>
          <div><strong>${esc(m.name)}</strong><br><span class="muted">${esc(m.role)}</span>${m.visible === false ? '<br><span class="muted">Hidden from the website</span>' : ''}</div>
          <button class="btn btn-xs" data-medit="${esc(m.id)}">Edit</button></article>`).join('') || '<p class="muted">Nobody in this group yet.</p>'}</div></div>`).join('')}`;
    body.querySelector('#gadd').onsubmit = e => { e.preventDefault(); const name = e.target.name.value.trim(); if (!name) return;
      if (groups.some(g => g.name.toLowerCase() === name.toLowerCase())) return toast('That group already exists');
      groups.push({ id: slug(name) || 'g' + Date.now(), name, order: groups.length + 1 }); draw(); persist(); };
    const swap = (i, j) => { [groups[i].order, groups[j].order] = [groups[j].order, groups[i].order]; draw(); persist(); };
    groups.forEach((g, i) => g.order = i + 1);
    body.querySelectorAll('[data-gup]').forEach(b => b.onclick = () => swap(+b.dataset.gup, +b.dataset.gup - 1));
    body.querySelectorAll('[data-gdown]').forEach(b => b.onclick = () => swap(+b.dataset.gdown, +b.dataset.gdown + 1));
    body.querySelectorAll('[data-gren]').forEach(b => b.onclick = async () => { const g = groups[+b.dataset.gren]; const n = await ask('Rename group', 'Group name', { value: g.name }); if (n && n.trim()) { g.name = n.trim(); draw(); persist(); } });
    body.querySelectorAll('[data-gdel]').forEach(b => b.onclick = () => { const g = groups[+b.dataset.gdel]; const n = members.filter(m => m.group === g.id).length;
      const to = groups.find(x => x !== g);
      if (!confirm(n ? `Delete "${g.name}"? Its ${n} people move to "${to.name}".` : `Delete "${g.name}"?`)) return;
      members.forEach(m => { if (m.group === g.id) m.group = to.id; }); groups = groups.filter(x => x !== g); draw(); persist(); });
    body.querySelectorAll('[data-madd]').forEach(b => b.onclick = () => editMember(null, b.dataset.madd));
    body.querySelectorAll('[data-medit]').forEach(b => b.onclick = () => editMember(members.find(m => m.id === b.dataset.medit)));
  };
  const editMember = (m, groupId) => {
    const isNew = !m; m = m || { id: 'm_' + Date.now().toString(36), name: '', role: '', group: groupId, photo: '', order: members.length + 1, visible: true };
    const d = drawer(isNew ? 'Add person' : 'Edit ' + m.name, `<form class="form" id="mf">
      <div class="m-photo big" id="mph">${m.photo ? `<img src="${esc(m.photo)}" alt="">` : `<span>${esc(initials(m.name) || '?')}</span>`}</div>
      <div class="row-actions"><label class="btn btn-sm">Upload photo<input type="file" accept="image/*" id="mup" hidden></label><button type="button" class="btn btn-sm" id="mrm" ${m.photo ? '' : 'hidden'}>Remove photo</button></div>
      <p class="form-note">No photo? The card shows the person's initials instead.</p>
      <label>Name<input name="name" required value="${esc(m.name)}"></label>
      <label>Role or title<input name="role" required value="${esc(m.role)}" placeholder="UI/UX designer"></label>
      <div class="row"><label>Group<select name="group">${groups.map(g => `<option value="${esc(g.id)}" ${g.id === m.group ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></label>
        <label>Order (lower shows first)<input type="number" name="order" value="${esc(m.order)}"></label></div>
      <label>LinkedIn (optional)<input type="url" name="linkedin" value="${esc(m.linkedin || '')}" placeholder="https://linkedin.com/in/…"></label>
      <label class="switch"><input type="checkbox" name="visible" ${m.visible !== false ? 'checked' : ''}> Show on the website</label>
      <p class="form-error" aria-live="polite"></p>
      <div class="row-actions"><button class="btn btn-ink">${isNew ? 'Add to team' : 'Save'}</button>${isNew ? '' : '<button type="button" class="btn" id="mdel" style="color:var(--hazard)">Remove from team</button>'}</div></form>`);
    const f = d.el.querySelector('#mf'); let photo = m.photo;
    const ph = () => { d.el.querySelector('#mph').innerHTML = photo ? `<img src="${esc(photo)}" alt="">` : `<span>${esc(initials(f.name.value) || '?')}</span>`; d.el.querySelector('#mrm').hidden = !photo; };
    f.name.oninput = () => { if (!photo) ph(); };
    d.el.querySelector('#mup').onchange = async e => { const file = e.target.files[0]; if (!file) return; toast('Uploading photo…'); try { photo = await upload(file); ph(); } catch (ex) { toast(ex.message); } };
    d.el.querySelector('#mrm').onclick = () => { photo = ''; ph(); };
    f.onsubmit = e => { e.preventDefault();
      Object.assign(m, { name: f.name.value.trim(), role: f.role.value.trim(), group: f.group.value, order: +f.order.value || 1, linkedin: f.linkedin.value.trim(), visible: f.visible.checked, photo });
      if (isNew) members.push(m); d.close(); draw(); persist(); };
    d.el.querySelector('#mdel')?.addEventListener('click', () => { if (!confirm(`Remove ${m.name} from the About page?`)) return; members = members.filter(x => x !== m); d.close(); draw(); persist(); });
  };
  draw();
}

// ---------- contact ----------
function contactTab(body, site) {
  const c = site.contact || {};
  const F = [['brand', 'Business name', SITE.brand], ['email', 'Email', SITE.email], ['phone', 'Phone', SITE.phone], ['whatsapp', 'WhatsApp link', SITE.whatsapp], ['github', 'GitHub', SITE.github], ['linkedin', 'LinkedIn', ''], ['instagram', 'Instagram', ''], ['address', 'Address', ''], ['copyright', 'Copyright name (footer ©)', SITE.copyright], ['designer', 'Main designer (footer)', SITE.designer]];
  body.innerHTML = `<div class="panel" style="max-width:720px"><h2>Contact details <small>used in the header, footer, contact page and assistant</small></h2><form class="form" id="cf">
    ${F.map(([k, l, def]) => `<label>${l}<input name="${k}" value="${esc(c[k] || '')}" placeholder="${esc(def || '')}"></label>`).join('')}
    <p class="form-note">Leave a field empty to keep the value shown in grey.</p><p class="form-error" aria-live="polite"></p><button class="btn btn-ink">Save contact details</button></form></div>`;
  body.querySelector('#cf').onsubmit = async e => { e.preventDefault();
    try { site.contact = await api('/api/admin/site/contact', { method: 'PUT', body: Object.fromEntries(new FormData(e.target)) }); toast('Saved. The website shows the new details.'); }
    catch (ex) { e.target.querySelector('.form-error').textContent = ex.message; } };
}

// ---------- website text ----------
const AREAS = [['', 'All pages'], ['nav.', 'Menu'], ['hero.', 'Home: top'], ['home.', 'Home: sections'], ['svc.', 'Services'], ['proc.', 'Process'], ['show.', 'Showcase'], ['sec.', 'Security section'], ['tag.line', 'Tagline'], ['faq.', 'FAQ'], ['about.', 'About'], ['projects.', 'Projects'], ['proj.', 'Project page'], ['careers.', 'Careers'], ['contact.', 'Contact'], ['gate.', 'Visitor form'], ['as.', 'Assistant'], ['login.', 'Sign in'], ['footer.', 'Footer'], ['form.', 'Form labels'], ['load.', 'Loading screen']];
function textTab(body, site) {
  const lang = sessionStorage.getItem('ad.textLang') || 'en';
  body.innerHTML = `<div class="toolbar"><select id="tl" aria-label="Language">${LANGS.map(l => `<option value="${l.code}" ${l.code === lang ? 'selected' : ''}>${l.name}</option>`).join('')}</select>
    <select id="ta" aria-label="Area">${AREAS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select><input type="search" id="tq" placeholder="Search text" aria-label="Search text"><span class="muted" id="tc"></span></div>
    <div class="panel"><p class="form-note" style="margin-top:0">Change any text and click outside the box to save. Changes go live straight away. Edited lines are marked in yellow; <b>Reset</b> brings back the original.</p><div id="tlist" class="text-list"></div></div>`;
  const keys = Object.keys(DICT.en).filter(k => !/^comp\.|^tag\.(hello|water|stretch|posture)$/.test(k));
  const draw = () => {
    const L = body.querySelector('#tl').value, area = body.querySelector('#ta').value, q = body.querySelector('#tq').value.toLowerCase();
    sessionStorage.setItem('ad.textLang', L);
    const ovr = (site.text || {})[L] || {};
    const rows = keys.filter(k => (!area || k.startsWith(area)) && (!q || k.includes(q) || (ovr[k] || DICT[L]?.[k] || DICT.en[k] || '').toLowerCase().includes(q)));
    body.querySelector('#tc').textContent = rows.length + ' lines';
    body.querySelector('#tlist').innerHTML = rows.slice(0, 300).map(k => { const orig = DICT[L]?.[k] || DICT.en[k] || ''; const cur = ovr[k] ?? orig;
      return `<div class="text-row ${ovr[k] ? 'edited' : ''}" data-k="${esc(k)}"><code>${esc(k)}</code><textarea rows="${Math.min(4, Math.ceil(cur.length / 70) || 1)}" dir="${L === 'ar' ? 'rtl' : 'ltr'}" aria-label="${esc(k)}">${esc(cur)}</textarea><button class="btn btn-xs" data-reset ${ovr[k] ? '' : 'hidden'}>Reset</button></div>`; }).join('') || '<p class="muted">No text matches.</p>';
    body.querySelectorAll('.text-row').forEach(row => { const k = row.dataset.k, ta = row.querySelector('textarea');
      const saveV = async value => { try { await api('/api/admin/site/text', { method: 'PUT', body: { lang: L, key: k, value } }); site.text = site.text || {}; site.text[L] = site.text[L] || {};
        if (value) site.text[L][k] = value; else delete site.text[L][k]; toast(value ? 'Saved. Live on the website.' : 'Reset to the original text'); draw(); } catch (e) { toast(e.message); } };
      ta.onchange = () => { const orig = DICT[L]?.[k] || DICT.en[k] || ''; const v = ta.value.trim(); saveV(v === orig ? '' : v); };
      row.querySelector('[data-reset]').onclick = () => saveV(''); });
  };
  ['tl', 'ta'].forEach(i => body.querySelector('#' + i).onchange = draw);
  let tm; body.querySelector('#tq').oninput = () => { clearTimeout(tm); tm = setTimeout(draw, 200); };
  draw();
}
