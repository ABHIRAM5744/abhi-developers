// Loading screen: full intro on the first page of a visit, a quick wipe on later pages.
// First page of a visit: the logo intro always plays (about 2 s). Later pages: a quick wipe only if loading is slow.
// The counter follows real progress (fonts, page, 3D libraries) and leaves when the page is ready.
const html = document.documentElement;
let resolveFinished; export const finished = new Promise(r => { resolveFinished = r; });
addEventListener('loader:leaving', () => resolveFinished(), { once: true });
document.getElementById('loader')?.remove(); const el = null; // the intro loading screen is switched off (owner decision, Jan 2027): pages show at once
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const quick = html.classList.contains('quick-load');
const t0 = performance.now();
let shown = 0, target = 0, ready = false, leaving = false;
const pct = el && el.querySelector('.ld-pct'), bar = el && el.querySelector('.ld-bar i');

const intro = !quick && !reduce; // first page of a visit: always play the logo intro
const MIN_INTRO = 1900; // ms: long enough for the logo to draw, fill and the name to rise
const APPEAR = quick ? 250 : 450; // ms before the loading screen becomes visible (same as --ld-appear in site.css)
function finishNow() { // ready before the loading screen ever showed: no curtain, no wait
  if (leaving || !el) return; leaving = true;
  try { sessionStorage.setItem('ad.loaded', '1'); } catch { /* ignore */ }
  el.remove(); html.classList.remove('is-loading');
  dispatchEvent(new Event('loader:leaving')); dispatchEvent(new Event('loader:done'));
}
function finish() {
  if (leaving || !el) return; leaving = true;
  el.classList.add('out'); dispatchEvent(new Event('loader:leaving')); // popups can start while the curtain lifts
  try { sessionStorage.setItem('ad.loaded', '1'); } catch { /* ignore */ }
  setTimeout(() => { html.classList.remove('is-loading'); dispatchEvent(new Event('loader:done')); }, reduce || quick ? 0 : 200);
  setTimeout(() => el.remove(), reduce ? 0 : quick ? 400 : 550);
}
function tick() {
  if (!el || leaving) return;
  const elapsed = performance.now() - t0;
  // creep towards 90% while loading, then run to 100% once ready
  target = intro ? Math.min(ready ? 1 : .9, elapsed / MIN_INTRO) : ready ? 1 : Math.min(.9, .25 + elapsed / 900 * .65);
  shown += (target - shown) * (ready ? .4 : .06);
  if (pct) pct.textContent = Math.round(shown * 100);
  if (bar) bar.style.transform = `scaleX(${shown.toFixed(3)})`;
  if (!intro && ready && elapsed < APPEAR - 40) return finishNow();
  // once the page is ready the screen leaves at once: visitors (and speed tests) see the content without an extra wait
  if (ready && shown > .95 && (!intro || elapsed >= MIN_INTRO)) { if (pct) pct.textContent = '100'; return finish(); }
  requestAnimationFrame(tick);
}

export function done() {
  if (!el) { html.classList.remove('is-loading'); dispatchEvent(new Event('loader:leaving')); dispatchEvent(new Event('loader:done')); return; }
  // ready = page built (fonts, images and 3D keep loading in the background; text shows in a fallback font meanwhile)
  ready = true;
  if (intro) return; // the intro leaves by itself once the page is ready and the logo has played
  if (quick || reduce || performance.now() - t0 < APPEAR - 40) return performance.now() - t0 < APPEAR - 40 ? finishNow() : finish();
}
if (el) { if (quick || reduce) el.classList.add('quick'); requestAnimationFrame(tick); }
else { html.classList.remove('is-loading'); resolveFinished(); setTimeout(() => { dispatchEvent(new Event('loader:leaving')); dispatchEvent(new Event('loader:done')); }, 0); }
