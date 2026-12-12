// Themes: one colour theme (accent + tinted surfaces) and one mode (light / dark / auto).
// The default is the original taxi yellow on black. Choices are saved in this browser.
// Everything coloured with var(--taxi) follows the theme, and 3D scenes recolour live via recolor3D().
export const PALETTES = [
  { id: 'taxi', name: 'Taxi', accent: '#FFC61A', dark: '#1A1B1F' },
  { id: 'ocean', name: 'Ocean', accent: '#38BDF8', dark: '#0E1B2E' },
  { id: 'emerald', name: 'Emerald', accent: '#34D399', dark: '#0D1F19' },
  { id: 'sunset', name: 'Sunset', accent: '#FF8A4C', dark: '#22130C' },
  { id: 'rose', name: 'Rose', accent: '#FF6B9A', dark: '#23101A' },
  { id: 'violet', name: 'Violet', accent: '#B197FC', dark: '#181328' },
  { id: 'mono', name: 'Mono', accent: '#E6E6E6', dark: '#161616' },
];
const MODES = ['light', 'dark', 'auto'];
const LABEL = {
  en: { theme: 'Theme', mode: 'Mode', colour: 'Colour', light: 'Light', dark: 'Dark', auto: 'Auto', reset: 'Back to default' },
  ar: { theme: 'المظهر', mode: 'الوضع', colour: 'اللون', light: 'فاتح', dark: 'داكن', auto: 'تلقائي', reset: 'العودة للافتراضي' },
  zh: { theme: '主题', mode: '模式', colour: '颜色', light: '浅色', dark: '深色', auto: '自动', reset: '恢复默认' },
  es: { theme: 'Tema', mode: 'Modo', colour: 'Color', light: 'Claro', dark: 'Oscuro', auto: 'Auto', reset: 'Volver al predeterminado' },
  te: { theme: 'థీమ్', mode: 'మోడ్', colour: 'రంగు', light: 'లైట్', dark: 'డార్క్', auto: 'ఆటో', reset: 'డిఫాల్ట్‌కు తిరిగి' },
  hi: { theme: 'थीम', mode: 'मोड', colour: 'रंग', light: 'लाइट', dark: 'डार्क', auto: 'ऑटो', reset: 'डिफ़ॉल्ट पर लौटें' },
  de: { theme: 'Design', mode: 'Modus', colour: 'Farbe', light: 'Hell', dark: 'Dunkel', auto: 'Auto', reset: 'Standard wiederherstellen' },
  fr: { theme: 'Thème', mode: 'Mode', colour: 'Couleur', light: 'Clair', dark: 'Sombre', auto: 'Auto', reset: 'Revenir au thème par défaut' },
  ja: { theme: 'テーマ', mode: 'モード', colour: 'カラー', light: 'ライト', dark: 'ダーク', auto: '自動', reset: 'デフォルトに戻す' },
};
const L = k => (LABEL[document.documentElement.lang] || LABEL.en)[k] || LABEL.en[k];
const store = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } };
const read = k => { try { return localStorage.getItem(k); } catch { return null; } };

export function getTheme() {
  const p = read('ad.palette'); const m = read('ad.theme');
  return { palette: PALETTES.some(x => x.id === p) ? p : 'taxi', mode: m === 'light' || m === 'dark' ? m : 'auto' };
}
export function isDark() {
  const m = getTheme().mode; return m === 'dark' || (m === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
}
export function applyTheme() {
  const r = document.documentElement, { palette, mode } = getTheme();
  if (palette === 'taxi') delete r.dataset.palette; else r.dataset.palette = palette;
  if (mode === 'auto') delete r.dataset.theme; else r.dataset.theme = mode;
  const meta = document.querySelector('meta[name="theme-color"]') || Object.assign(document.head.appendChild(document.createElement('meta')), { name: 'theme-color' });
  meta.content = PALETTES.find(p => p.id === palette).accent;
}
function changed() {
  applyTheme();
  document.documentElement.classList.add('theme-anim'); clearTimeout(changed.t); changed.t = setTimeout(() => document.documentElement.classList.remove('theme-anim'), 650);
  dispatchEvent(new CustomEvent('themechange', { detail: getTheme() }));
}
export function setPalette(id) { store('ad.palette', id === 'taxi' ? null : id); changed(); }
export function setMode(m) { store('ad.theme', m === 'auto' ? null : m); changed(); }
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (getTheme().mode === 'auto') dispatchEvent(new CustomEvent('themechange', { detail: getTheme() })); });
addEventListener('storage', e => { if (e.key === 'ad.palette' || e.key === 'ad.theme') changed(); }); // other tabs follow

// accent colour as a number for three.js
export function accentInt() {
  const v = getComputedStyle(document.documentElement).getPropertyValue('--taxi').trim() || '#FFC61A';
  return parseInt(v.replace('#', '').slice(0, 6), 16);
}

// Recolour a three.js scene when the theme changes: anything that used the old accent gets the new one.
export function recolor3D(root, THREE) {
  let cur = accentInt();
  const near = (c, hex) => Math.abs(c.getHex() - hex) === 0 || c.getHexString() === new THREE.Color(hex).getHexString();
  const swap = (from, to) => {
    const t = new THREE.Color(to), f = new THREE.Color(from);
    root.traverse(o => {
      for (const m of [].concat(o.material || [])) {
        if (m.color && near(m.color, from)) m.color.set(t);
        if (m.emissive && near(m.emissive, from)) m.emissive.set(t);
        if (m.uniforms) for (const u of Object.values(m.uniforms)) if (u.value && u.value.isColor && near(u.value, from)) u.value.set(t);
      }
      if (o.isLight && near(o.color, from)) o.color.set(t);
      const col = o.geometry?.attributes?.color;
      if (col) { let hit = false; for (let i = 0; i < col.count; i++) if (Math.abs(col.getX(i) - f.r) < .01 && Math.abs(col.getY(i) - f.g) < .01 && Math.abs(col.getZ(i) - f.b) < .01) { col.setXYZ(i, t.r, t.g, t.b); hit = true; } if (hit) col.needsUpdate = true; }
    });
  };
  const on = () => requestAnimationFrame(() => { const next = accentInt(); if (next !== cur) { swap(cur, next); cur = next; } });
  addEventListener('themechange', on);
  return () => removeEventListener('themechange', on);
}

// ---------- the picker (header on the website, sidebar in the portals) ----------
export function mountPicker(btn, { placement = 'below' } = {}) {
  if (!btn || btn.__picker) return; btn.__picker = true;
  btn.setAttribute('aria-haspopup', 'dialog'); btn.setAttribute('aria-expanded', 'false');
  let pop = null;
  const close = () => { if (!pop) return; pop.remove(); pop = null; btn.setAttribute('aria-expanded', 'false'); removeEventListener('pointerdown', outside, true); removeEventListener('keydown', esc); };
  const outside = e => { if (pop && !pop.contains(e.target) && !btn.contains(e.target)) close(); };
  const esc = e => { if (e.key === 'Escape') { close(); btn.focus(); } };
  const draw = () => {
    const { palette, mode } = getTheme();
    pop.innerHTML = `<p class="tp-h">${L('mode')}</p>
      <div class="tp-mode" role="radiogroup" aria-label="${L('mode')}">${MODES.map(m => `<button type="button" role="radio" aria-checked="${m === mode}" data-mode="${m}"><span aria-hidden="true">${m === 'light' ? '☀' : m === 'dark' ? '☾' : '◐'}</span>${L(m)}</button>`).join('')}</div>
      <p class="tp-h">${L('colour')}</p>
      <div class="tp-sw" role="radiogroup" aria-label="${L('colour')}">${PALETTES.map(p => `<button type="button" role="radio" aria-checked="${p.id === palette}" data-pal="${p.id}" title="${p.name}">
        <i style="--a:${p.accent};--d:${p.dark}" aria-hidden="true"></i><span>${p.name}</span></button>`).join('')}</div>
      ${palette !== 'taxi' || mode !== 'auto' ? `<button type="button" class="tp-reset" data-reset>${L('reset')}</button>` : ''}`;
    pop.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { setMode(b.dataset.mode); draw(); });
    pop.querySelectorAll('[data-pal]').forEach(b => b.onclick = () => { setPalette(b.dataset.pal); draw(); });
    pop.querySelector('[data-reset]')?.addEventListener('click', () => { setPalette('taxi'); setMode('auto'); draw(); });
    pop.querySelectorAll('[role=radiogroup]').forEach(g => g.addEventListener('keydown', e => { // arrow keys move between options
      const items = [...g.querySelectorAll('[role=radio]')], i = items.indexOf(document.activeElement); if (i < 0) return;
      const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault();
      const n = items[(i + d + items.length) % items.length]; n.click(); pop.querySelector(`[data-${n.dataset.mode ? 'mode' : 'pal'}="${n.dataset.mode || n.dataset.pal}"]`)?.focus(); }));
  };
  btn.addEventListener('click', e => {
    e.stopPropagation(); if (pop) return close();
    pop = document.createElement('div'); pop.className = `theme-pop ${placement}`; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', L('theme'));
    document.body.appendChild(pop); draw();
    const r = btn.getBoundingClientRect(), w = Math.min(300, innerWidth - 16);
    pop.style.width = w + 'px';
    pop.style.left = Math.max(8, Math.min(innerWidth - w - 8, (placement === 'above' ? r.left : r.right - w))) + 'px';
    if (placement === 'above') pop.style.bottom = (innerHeight - r.top + 8) + 'px'; else pop.style.top = (r.bottom + 8) + 'px';
    btn.setAttribute('aria-expanded', 'true');
    setTimeout(() => { addEventListener('pointerdown', outside, true); addEventListener('keydown', esc); pop?.querySelector('[aria-checked=true]')?.focus(); });
  });
  addEventListener('langchange', () => { if (pop) draw(); });
}
