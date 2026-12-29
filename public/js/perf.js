// Shared speed settings for the 3D scenes. Phones and weaker devices get a lighter version:
// 1x pixels instead of 2-3x, no anti-aliasing or bloom, fewer particles and at most 30 frames a second.
const q = new URLSearchParams(location.search).get('quality'); // ?quality=low|high to test either way
const conn = navigator.connection || {};
const auto = matchMedia('(max-width: 900px)').matches || matchMedia('(pointer: coarse)').matches
  || (navigator.hardwareConcurrency || 4) <= 4 || (navigator.deviceMemory || 8) <= 4 || !!conn.saveData;
export const LOW = q === 'low' ? true : q === 'high' ? false : auto;
export const DPR = LOW ? 1 : Math.min(devicePixelRatio || 1, 2);
export const FPS = LOW ? 30 : 60;

// Wraps a render function so it runs at most FPS times a second. Returns true when it drew.
export function limiter(fps = FPS) {
  const gap = 1000 / fps - 1; let last = 0;
  return now => { if (now - last < gap) return false; last = now; return true; };
}

// Runs loop(now) only while the canvas is on screen and the tab is visible; no work at all otherwise.
export function runWhileVisible(canvas, loop, fps = FPS) {
  const due = limiter(fps); let onScreen = false, raf = 0;
  const tick = now => { raf = 0; if (!onScreen || document.hidden) return; raf = requestAnimationFrame(tick); if (due(now)) loop(now); };
  const wake = () => { if (onScreen && !document.hidden && !raf) raf = requestAnimationFrame(tick); };
  new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; wake(); }, { rootMargin: '100px' }).observe(canvas);
  document.addEventListener('visibilitychange', wake);
}
