// Shared formatting for the website and portals:
//  fmt()          — turns agent / chat text into clean HTML (bold, lists, headings, links, line breaks). Always escapes first.
//  formatPhone()  — one international phone format everywhere: +91 93927 47366, +971 52 881 3637
//  autoFormat()   — tidies phone and email fields when the person leaves the field, and shows what is wrong
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function fmt(text) {
  const lines = esc(String(text ?? '').replace(/\r/g, '')).split('\n');
  const inline = s => s
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[\s(])\*([^*\s][^*]*)\*(?=[\s).,!?:;]|$)/g, '$1<i>$2</i>')
    .replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '<a href="$1" target="_blank" rel="noopener">$1</a>')
    .replace(/(^|[\s(])(\/api\/orders\/[\w-]+\/(?:contract|estimate)\.pdf)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
  let out = '', list = null;
  const close = () => { if (list) { out += `</${list}>`; list = null; } };
  for (const raw of lines) {
    const l = raw.trimEnd();
    let m;
    if ((m = l.match(/^\s*(?:[-*•])\s+(.*)$/))) { if (list !== 'ul') { close(); out += '<ul>'; list = 'ul'; } out += `<li>${inline(m[1])}</li>`; continue; }
    if ((m = l.match(/^\s*(\d+)[.)]\s+(.*)$/))) { if (list !== 'ol') { close(); out += `<ol start="${m[1]}">`; list = 'ol'; } out += `<li>${inline(m[2])}</li>`; continue; }
    close();
    if ((m = l.match(/^#{1,6}\s+(.*)$/))) { out += `<p class="fh">${inline(m[1])}</p>`; continue; }
    if (!l.trim()) { out += '<span class="fgap"></span>'; continue; }
    out += `<p>${inline(l)}</p>`;
  }
  close();
  return `<div class="fmt">${out}</div>`;
}

// ---------- phone numbers ----------
const CC = ['971', '966', '974', '965', '968', '973', '880', '977', '94', '92', '91', '86', '81', '65', '61', '60', '49', '44', '39', '34', '33', '7', '1'];
export function formatPhone(s) {
  let d = String(s || '').replace(/[\s().\- ]/g, '');
  if (!d) return '';
  if (d.startsWith('00')) d = '+' + d.slice(2);
  if (!d.startsWith('+')) {
    if (/^[6-9]\d{9}$/.test(d)) d = '+91' + d; else if (/^0[6-9]\d{9}$/.test(d)) d = '+91' + d.slice(1);
    else if (/^05\d{8}$/.test(d)) d = '+971' + d.slice(1); else return null;
  }
  if (!/^\+[1-9]\d{7,14}$/.test(d)) return null;
  const n = d.slice(1), cc = CC.find(c => n.startsWith(c)) || n.slice(0, 2), r = n.slice(cc.length);
  if ((cc === '91' && r.length !== 10) || (cc === '971' && r.length !== 9)) return null;
  const g = cc === '91' ? [r.slice(0, 5), r.slice(5)] : cc === '971' ? [r.slice(0, 2), r.slice(2, 5), r.slice(5)] : cc === '1' && r.length === 10 ? [r.slice(0, 3), r.slice(3, 6), r.slice(6)] : r.match(/.{1,4}(?=(.{4})*$)|.{1,4}/g).filter(Boolean);
  return `+${cc} ${g.join(' ')}`;
}
const EMAIL = /^[a-z0-9](?:[a-z0-9._%+-]{0,63})@[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)*\.[a-z]{2,24}$/i;
export const isEmail = s => EMAIL.test(s) && !/\.\./.test(s);

function note(input, msg) {
  let n = input.parentElement.querySelector(':scope > .field-note');
  if (!msg) { input.removeAttribute('aria-invalid'); n?.remove(); input.setCustomValidity(''); return; }
  input.setAttribute('aria-invalid', 'true'); input.setCustomValidity(msg);
  if (!n) { n = document.createElement('small'); n.className = 'field-note'; n.setAttribute('role', 'alert'); input.insertAdjacentElement('afterend', n); }
  n.textContent = msg;
}
// Country code picker beside every phone box: the visitor picks the country and types the number;
// the box then holds the full international number (+971 52 881 3637), so forms and the server need no change.
const COUNTRIES = [['+91', 'India'], ['+971', 'UAE'], ['+966', 'Saudi Arabia'], ['+974', 'Qatar'], ['+965', 'Kuwait'], ['+968', 'Oman'], ['+973', 'Bahrain'],
  ['+1', 'USA / Canada'], ['+44', 'UK'], ['+61', 'Australia'], ['+65', 'Singapore'], ['+60', 'Malaysia'], ['+49', 'Germany'], ['+33', 'France'], ['+39', 'Italy'],
  ['+34', 'Spain'], ['+31', 'Netherlands'], ['+353', 'Ireland'], ['+27', 'South Africa'], ['+234', 'Nigeria'], ['+254', 'Kenya'], ['+20', 'Egypt'], ['+94', 'Sri Lanka'],
  ['+977', 'Nepal'], ['+880', 'Bangladesh'], ['+92', 'Pakistan'], ['+86', 'China'], ['+81', 'Japan'], ['+82', 'South Korea'], ['+64', 'New Zealand'], ['+55', 'Brazil'], ['+52', 'Mexico']];
const guessCc = () => { try { const z = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  return { 'Asia/Dubai': '+971', 'Asia/Riyadh': '+966', 'Asia/Qatar': '+974', 'Asia/Kuwait': '+965', 'Asia/Muscat': '+968', 'Asia/Bahrain': '+973', 'Europe/London': '+44', 'Asia/Singapore': '+65',
    'Australia/Sydney': '+61', 'Australia/Melbourne': '+61', 'Europe/Berlin': '+49', 'Europe/Paris': '+33' }[z] || (/^America\/(New_York|Chicago|Denver|Los_Angeles|Toronto|Phoenix)/.test(z) ? '+1' : '+91'); } catch { return '+91'; } };
const ccOf = v => { const d = String(v || '').replace(/[^\d+]/g, ''); if (!d.startsWith('+')) return ''; return COUNTRIES.map(c => c[0]).sort((a, b) => b.length - a.length).find(c => d.startsWith(c)) || ''; };
function addPicker(el) {
  if (el.dataset.cc || el.name === 'phoneLocal' || el.previousElementSibling?.tagName === 'SELECT' || el.closest('.cc-wrap')) return;
  el.dataset.cc = '1';
  const sel = document.createElement('select'); sel.className = 'cc-pick'; sel.setAttribute('aria-label', 'Country code');
  sel.innerHTML = COUNTRIES.map(([c, n]) => `<option value="${c}" title="${n}">${c} ${n}</option>`).join('');
  sel.value = ccOf(el.value) || guessCc();
  const wrap = document.createElement('span'); wrap.className = 'cc-wrap'; el.before(wrap); wrap.append(sel, el);
  el.placeholder = sel.value === '+971' ? '52 881 3637' : sel.value === '+91' ? '93927 47366' : 'Phone number';
  el.__cc = sel;
  sel.addEventListener('change', () => { const v = el.value.trim(); const old = ccOf(v);
    if (v) el.value = formatPhone(sel.value + v.replace(/[^\d+]/g, '').slice(old ? old.length : 0).replace(/^0+/, '')) || el.value;
    el.placeholder = sel.value === '+971' ? '52 881 3637' : sel.value === '+91' ? '93927 47366' : 'Phone number'; });
}
// the number in the box with the chosen country code in front (unless the visitor typed their own +code)
function withCc(el) { const v = el.value.trim(); if (!v || v.startsWith('+') || v.startsWith('00') || !el.__cc) return v;
  return el.__cc.value + v.replace(/[^\d]/g, '').replace(/^0+/, ''); }
// One listener for the whole page: works for forms added later too (portals, drawers, popups).
export function autoFormat(root = document) {
  if (root.__autoFormat) return; root.__autoFormat = true;
  const prep = el => {
    if (el.matches('input[type=tel], input[name=phone]')) { el.type = 'tel'; el.inputMode = 'tel'; el.autocomplete = el.autocomplete || 'tel'; if (!el.placeholder) el.placeholder = '+91 93927 47366'; el.maxLength = 22; addPicker(el); }
    if (el.matches('input[type=email]')) { el.autocapitalize = 'off'; el.spellcheck = false; el.maxLength = 120; }
  };
  root.querySelectorAll('input').forEach(prep);
  new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType === 1) { if (n.matches('input')) prep(n); n.querySelectorAll?.('input').forEach(prep); } }))).observe(root.body || root, { childList: true, subtree: true });
  root.addEventListener('input', e => { const el = e.target; if (el.matches?.('input[type=tel]')) el.value = el.value.replace(/[^\d+\s()\-]/g, ''); if (el.getAttribute?.('aria-invalid')) note(el, ''); });
  root.addEventListener('submit', e => { e.target.querySelectorAll?.('input[type=tel]').forEach(el => { if (el.__cc && el.value.trim()) { const f = formatPhone(withCc(el)); if (f) el.value = f; } }); }, true);
  root.addEventListener('focusout', e => {
    const el = e.target; if (!el.matches) return;
    if (el.matches('input[type=tel]')) { const v = withCc(el); if (!v) return note(el, ''); const f = formatPhone(v); if (f && el.__cc) { const c = ccOf(f); if (c) el.__cc.value = c; }
      if (f) { el.value = f; note(el, ''); } else note(el, 'Use the country code, for example +91 93927 47366 or +971 52 881 3637'); }
    if (el.matches('input[type=email]')) { el.value = el.value.trim().toLowerCase(); if (el.value && !isEmail(el.value)) note(el, 'Enter a valid email, for example name@company.com'); else note(el, ''); }
  });
}
