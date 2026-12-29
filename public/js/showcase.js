// Home page showcase: three live demos that explain how we build.
//  X-ray     — a lens over a sample site reveals the code and structure underneath
//  Explain 3D — an app pulled apart into its layers (Three.js), drag to rotate, tap a layer
//  What if   — switches that change the same sample site live (phone, dark, Arabic, AI, bookings)
// Runs on its own: tabs advance automatically while the section is on screen, until the visitor touches it.
import { t, applyI18n } from './i18n.js';
import { LOW, DPR, limiter } from './perf.js';

const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const TABS = ['xray', 'explain', 'whatif'];

const site = (variant) => `
  <div class="ms ${variant}">
    <div class="ms-nav" data-x="&lt;Navbar /&gt;"><b class="ms-logo">☀ Sunrise Clinic</b><span class="ms-links"><i data-ar="الأطباء">Doctors</i><i data-ar="الأسعار">Prices</i><i data-ar="اتصل">Contact</i></span></div>
    <div class="ms-hero" data-x="&lt;Hero /&gt;">
      <div><p class="ms-h" data-x="h1 · 40px" data-ar="احجز طبيبك في ٣٠ ثانية">Book a doctor in 30 seconds</p><p data-ar="مواعيد اليوم نفسه، بدون مكالمات." data-x="p · text">Same-day slots, no phone calls.</p>
        <span class="ms-btn" data-x="onClick → POST /api/book" data-ar="احجز الآن">Book now</span></div>
      <div class="ms-pic" data-x="&lt;img lazy /&gt;"></div></div>
    <div class="ms-cards" data-x="doctors.map(&lt;Card /&gt;)">
      <div class="ms-card" data-x="GET /api/doctors"><em>🦷</em><span data-ar="أسنان">Dentist</span></div>
      <div class="ms-card" data-x="db.doctors"><em>✨</em><span data-ar="جلدية">Skin</span></div>
      <div class="ms-card" data-x="cache · 60s"><em>🧸</em><span data-ar="أطفال">Kids</span></div></div>
    <div class="ms-book" aria-hidden="true"><b data-ar="اختر موعدًا">Pick a time</b><div>${['9:30', '11:00', '14:15', '16:45'].map((s, i) => `<span style="--i:${i}">${s}</span>`).join('')}</div></div>
    <div class="ms-ai" aria-hidden="true"><span class="ms-ai-q" data-ar="هل يوجد طبيب أطفال اليوم؟">Is a kids doctor free today?</span><span class="ms-ai-a"><i></i><i></i><i></i><b data-ar="نعم، الساعة ٤:٤٥. هل أحجز لك؟">Yes, 4:45 pm. Shall I book it?</b></span></div>
  </div>`;

const SRC = `<span class="c">// Sunrise Clinic — home page (React + Node API)</span>
<span class="k">export default function</span> Home() {
  <span class="k">const</span> doctors = useQuery(<span class="s">'/api/doctors'</span>);   <span class="c">// cached 60s</span>
  <span class="k">return</span> (
    <span class="tg">&lt;Navbar</span> links={[<span class="s">'Doctors'</span>, <span class="s">'Prices'</span>, <span class="s">'Contact'</span>]} <span class="tg">/&gt;</span>
    <span class="tg">&lt;Hero&gt;</span>
      <span class="tg">&lt;h1&gt;</span>Book a doctor in 30 seconds<span class="tg">&lt;/h1&gt;</span>
      <span class="tg">&lt;Button</span> onClick={() =&gt; book(slot)}<span class="tg">&gt;</span>Book now<span class="tg">&lt;/Button&gt;</span>
      <span class="tg">&lt;Image</span> src=<span class="s">"/hero.webp"</span> loading=<span class="s">"lazy"</span> <span class="tg">/&gt;</span>
    <span class="tg">&lt;/Hero&gt;</span>
    {doctors.map(d =&gt; <span class="tg">&lt;Card</span> key={d.id} {...d} <span class="tg">/&gt;</span>)}
  );
}
<span class="k">async function</span> book(slot) {
  <span class="k">const</span> res = <span class="k">await</span> fetch(<span class="s">'/api/book'</span>, { method: <span class="s">'POST'</span>, body: slot });
  <span class="k">if</span> (res.ok) toast(<span class="s">'Booked for '</span> + slot.time);   <span class="c">// + SMS reminder</span>
}
<span class="c">// server: POST /api/book → validate → db.bookings.insert → notify doctor</span>`;

export function initShowcase(root) {
  if (!root) return;
  root.innerHTML = `
    <div class="sc-tabs" role="tablist" aria-label="Demos">${TABS.map((k, i) => `<button role="tab" id="sct-${k}" aria-controls="scp-${k}" aria-selected="${i === 0}" data-sc="${k}"><span data-i18n="show.${k}"></span><i class="sc-prog" aria-hidden="true"></i></button>`).join('')}</div>
    <p class="sc-hint" id="sc-hint" aria-live="polite"></p>
    <div class="sc-stage">
      <div class="sc-panel on" role="tabpanel" id="scp-xray" aria-labelledby="sct-xray">
        <div class="xr" tabindex="0" aria-label="Sample website. Move the pointer over it to reveal the code underneath.">${site('xr-site')}<div class="xr-under" aria-hidden="true"><pre class="xr-src">${SRC}</pre>${site('xr-code')}</div><div class="xr-lens" aria-hidden="true"><span>X-RAY</span></div></div></div>
      <div class="sc-panel" role="tabpanel" id="scp-explain" aria-labelledby="sct-explain" hidden>
        <div class="ex"><canvas class="ex-canvas" aria-label="An app split into five layers in 3D" role="img"></canvas><div class="ex-labels"></div>
          <aside class="ex-info" aria-live="polite"><small>Layer <span class="ex-n">1</span> / 5</small><b class="ex-t"></b><p class="ex-d"></p></aside></div></div>
      <div class="sc-panel" role="tabpanel" id="scp-whatif" aria-labelledby="sct-whatif" hidden>
        <div class="wi"><div class="wi-ctrls"><b class="wi-lead" data-i18n="show.whatif"></b>
          ${['phone', 'dark', 'arabic', 'ai', 'book'].map(k => `<label class="wi-sw"><input type="checkbox" data-wi="${k}"><span class="wi-track" aria-hidden="true"></span><span data-i18n="show.wi.${k}"></span></label>`).join('')}
          <button class="btn btn-sm wi-play" type="button" data-i18n="show.pause"></button></div>
          <div class="wi-view"><div class="wi-frame"><div class="wi-chrome" aria-hidden="true"><i></i><i></i><i></i><span>sunrise-clinic.com</span></div>${site('wi-site')}</div></div></div></div>
    </div>`;
  applyI18n(root);
  const hint = root.querySelector('#sc-hint');
  const tabs = [...root.querySelectorAll('[data-sc]')];
  let active = 'xray', touched = false, inView = false, cycle = 0, last = performance.now();
  const DUR = 9000;
  const panels = { xray: xray(root.querySelector('.xr')), explain: explain(root.querySelector('.ex')), whatif: whatif(root.querySelector('.wi'), () => touch()) };

  function select(k, byUser) {
    active = k; cycle = 0; last = performance.now();
    tabs.forEach(b => { const on = b.dataset.sc === k; b.setAttribute('aria-selected', on); b.style.setProperty('--p', 0); });
    root.querySelectorAll('.sc-panel').forEach(p => { const on = p.id === 'scp-' + k; p.hidden = !on; requestAnimationFrame(() => p.classList.toggle('on', on)); });
    hint.dataset.i18n = `show.${k}.d`; hint.textContent = t(hint.dataset.i18n);
    Object.entries(panels).forEach(([n, p]) => p.active(n === k && inView));
    if (byUser) touch();
  }
  function touch() { touched = true; root.classList.add('touched'); tabs.forEach(b => b.style.setProperty('--p', 0)); }
  tabs.forEach(b => b.addEventListener('click', () => select(b.dataset.sc, true)));
  root.addEventListener('keydown', e => { if (!e.target.matches('[role=tab]') || !/Arrow(Left|Right)/.test(e.key)) return;
    const i = (TABS.indexOf(active) + (e.key === 'ArrowRight' ? 1 : 2)) % 3; select(TABS[i], true); tabs[i].focus(); });
  root.querySelector('.sc-stage').addEventListener('pointerdown', touch);

  let loopRaf = 0;
  new IntersectionObserver(([e]) => { inView = e.isIntersecting; Object.entries(panels).forEach(([n, p]) => p.active(n === active && inView)); last = performance.now(); if (inView && !loopRaf) loopRaf = requestAnimationFrame(loop); }, { threshold: .25 }).observe(root);
  function loop(now) { // automation: rotate through the demos while nobody is interacting; stops off screen
    loopRaf = 0; if (!inView) return;
    if (!touched && !reduce) { cycle += now - last; const tab = tabs[TABS.indexOf(active)]; tab.style.setProperty('--p', Math.min(1, cycle / DUR));
      if (cycle >= DUR) select(TABS[(TABS.indexOf(active) + 1) % 3]); }
    last = now; loopRaf = requestAnimationFrame(loop);
  }
  addEventListener('langchange', () => { applyI18n(root); hint.textContent = t(hint.dataset.i18n); panels.explain.lang(); });
  select('xray');
}

// ---------- X-ray ----------
function xray(el) {
  let on = false, raf = 0, user = 0, x = .5, y = .5, tx = .5, ty = .5;
  const set = () => { el.style.setProperty('--x', (x * 100).toFixed(2) + '%'); el.style.setProperty('--y', (y * 100).toFixed(2) + '%'); };
  const move = e => { const r = el.getBoundingClientRect(); tx = (e.clientX - r.left) / r.width; ty = (e.clientY - r.top) / r.height; user = performance.now(); el.classList.add('live'); };
  el.addEventListener('pointermove', move); el.addEventListener('pointerdown', move);
  el.addEventListener('pointerleave', () => { user = performance.now() - 1500; });
  el.addEventListener('keydown', e => { const d = { ArrowLeft: [-.06, 0], ArrowRight: [.06, 0], ArrowUp: [0, -.08], ArrowDown: [0, .08] }[e.key]; if (!d) return; e.preventDefault();
    tx = Math.min(1, Math.max(0, tx + d[0])); ty = Math.min(1, Math.max(0, ty + d[1])); user = performance.now(); });
  const frame = now => {
    if (now - user > 2200) { const s = now / 1000; tx = .5 + .36 * Math.sin(s * .7); ty = .48 + .3 * Math.sin(s * 1.13 + 1); el.classList.remove('live'); } // idle sweep
    x += (tx - x) * .12; y += (ty - y) * .12; set(); raf = on ? requestAnimationFrame(frame) : 0;
  };
  set();
  return { active(a) { on = a && !reduce; if (on && !raf) raf = requestAnimationFrame(frame); if (reduce) { el.style.setProperty('--x', '62%'); el.style.setProperty('--y', '45%'); } } };
}

// ---------- Explain in 3D ----------
function explain(el) {
  let api = null, wanted = false;
  const LAYERS = [1, 2, 3, 4, 5];
  const info = el.querySelector('.ex-info');
  const showInfo = i => { info.querySelector('.ex-n').textContent = i + 1; info.querySelector('.ex-t').textContent = t(`show.l${i + 1}`); info.querySelector('.ex-d').textContent = t(`show.l${i + 1}.d`);
    info.classList.remove('pop'); void info.offsetWidth; info.classList.add('pop'); };
  const labels = el.querySelector('.ex-labels');
  labels.innerHTML = LAYERS.map((n, i) => `<button type="button" class="ex-label" data-i="${i}"><i>${n}</i><span data-i18n="show.l${n}"></span></button>`).join('');
  applyI18n(labels); showInfo(0);
  const boot = async () => {
    const THREE = await import('three');
    const canvas = el.querySelector('canvas');
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: !LOW, alpha: true }); renderer.setPixelRatio(DPR);
    const scene = new THREE.Scene(); const cam = new THREE.PerspectiveCamera(34, 1, .1, 100); cam.position.set(6.2, 4.6, 7.4); cam.lookAt(0, .2, 0);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x222222, 1.6)); const dl = new THREE.DirectionalLight(0xffffff, 2.2); dl.position.set(4, 8, 5); scene.add(dl);
    const { accentInt, recolor3D } = await import('./theme.js');
    const group = new THREE.Group(); scene.add(group); recolor3D(scene, THREE);
    const YEL = accentInt();
    const slabs = LAYERS.map((n, i) => {
      const g = new THREE.Group();
      const geo = new THREE.BoxGeometry(3.4, .16, 2.3);
      const mat = new THREE.MeshStandardMaterial({ color: i === 0 ? YEL : 0x141414, roughness: .45, metalness: .25, transparent: true, opacity: 1 });
      const mesh = new THREE.Mesh(geo, mat); mesh.userData.i = i; g.add(mesh);
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: i === 0 ? 0x000000 : YEL, transparent: true })); g.add(edges);
      // a little detail per layer so they read differently
      const det = new THREE.Group(); const dm = new THREE.MeshStandardMaterial({ color: i === 0 ? 0x000000 : YEL, roughness: .5 });
      if (i === 0) for (let k = 0; k < 3; k++) { const c = new THREE.Mesh(new THREE.BoxGeometry(.8, .05, .55), dm); c.position.set(-1.05 + k * 1.05, .11, .45); det.add(c); }
      if (i === 1) for (let k = 0; k < 4; k++) { const c = new THREE.Mesh(new THREE.CylinderGeometry(.09, .09, .12, 16), dm); c.position.set(-1.2 + k * .8, .14, -.5); det.add(c); }
      if (i === 2) for (let k = 0; k < 3; k++) { const c = new THREE.Mesh(new THREE.CylinderGeometry(.3, .3, .08, 28), dm); c.position.set(0, .12 + k * .1, 0); det.add(c); }
      if (i === 3) { const c = new THREE.Mesh(new THREE.IcosahedronGeometry(.32, 1), new THREE.MeshStandardMaterial({ color: YEL, emissive: YEL, emissiveIntensity: .5, flatShading: true })); c.position.set(0, .45, 0); det.add(c); g.userData.spin = c; }
      if (i === 4) for (let k = 0; k < 5; k++) { const c = new THREE.Mesh(new THREE.BoxGeometry(.28, .26, .9), dm); c.position.set(-1.2 + k * .6, .2, 0); det.add(c); }
      g.add(det); group.add(g); return { g, mat, edges, det };
    });
    // data packets travelling through the stack
    const pk = new THREE.InstancedMesh(new THREE.SphereGeometry(.05, 10, 10), new THREE.MeshBasicMaterial({ color: YEL }), 18); group.add(pk);
    const seeds = [...Array(18)].map(() => ({ x: (Math.random() - .5) * 2.6, z: (Math.random() - .5) * 1.7, o: Math.random() }));
    const M = new THREE.Matrix4();
    let rotY = -.5, rotX = 0, vel = .0025, drag = null, sel = 0, selAt = performance.now(), userAt = -1e9, explode = 0;
    const ray = new THREE.Raycaster(), ptr = new THREE.Vector2();
    const pick = i => { sel = i; selAt = performance.now(); showInfo(i); labels.querySelectorAll('.ex-label').forEach(b => b.classList.toggle('on', +b.dataset.i === i)); };
    canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, rotY, rotX, moved: false }; canvas.setPointerCapture(e.pointerId); userAt = performance.now(); });
    canvas.addEventListener('pointermove', e => { if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
      rotY = drag.rotY + dx * .008; rotX = Math.max(-.35, Math.min(.35, drag.rotX + dy * .004)); userAt = performance.now(); });
    canvas.addEventListener('pointerup', e => { if (drag && !drag.moved) { const r = canvas.getBoundingClientRect(); ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ptr, cam); const hit = ray.intersectObjects(slabs.map(s => s.g.children[0]))[0]; if (hit) pick(hit.object.userData.i); } drag = null; });
    labels.querySelectorAll('.ex-label').forEach(b => b.onclick = () => { pick(+b.dataset.i); userAt = performance.now(); });
    pick(0);
    const v = new THREE.Vector3();
    const resize = () => { const w = el.clientWidth, h = el.clientHeight; renderer.setSize(w, h, false); cam.aspect = w / h; cam.position.setLength(w < 640 ? 12 : 10.5); cam.updateProjectionMatrix(); };
    new ResizeObserver(resize).observe(el); resize();
    let on = false, raf = 0, t0 = performance.now();
    const due = limiter();
    const frame = now => {
      if (!due(now)) { raf = on ? requestAnimationFrame(frame) : 0; return; }
      const idle = now - userAt > 3000, s = (now - t0) / 1000;
      const target = reduce ? 1 : .55 + .45 * Math.sin(s * .55); explode += (target - explode) * .05; // breathe apart and back together
      if (idle && !drag) rotY += vel;
      if (idle && now - selAt > 2600) pick((sel + 1) % 5); // automation: walk through the layers
      group.rotation.set(rotX, rotY, 0);
      slabs.forEach((sl, i) => { const y = (2 - i) * (.24 + explode * .72); sl.g.position.y += (y - sl.g.position.y) * .15;
        const focus = i === sel; sl.mat.opacity += ((focus ? 1 : .42) - sl.mat.opacity) * .12; sl.edges.material.opacity = sl.mat.opacity;
        const sc = focus ? 1.04 : 1; sl.g.scale.lerp(v.set(sc, 1, sc), .12);
        if (sl.g.userData.spin) sl.g.userData.spin.rotation.y += .02; });
      const top = slabs[0].g.position.y, bot = slabs[4].g.position.y;
      seeds.forEach((p, k) => { const f = (p.o + s * .18) % 1; M.makeTranslation(p.x, bot + (top - bot) * f + .1, p.z); pk.setMatrixAt(k, M); }); pk.instanceMatrix.needsUpdate = true;
      renderer.render(scene, cam);
      const r = el.getBoundingClientRect();
      slabs.forEach((sl, i) => { v.set(1.75, 0, 0).applyMatrix4(sl.g.matrixWorld).project(cam); const b = labels.children[i];
        b.style.transform = `translate(${((v.x + 1) / 2 * r.width).toFixed(1)}px, ${((1 - v.y) / 2 * r.height).toFixed(1)}px) translateY(-50%)`; });
      raf = on ? requestAnimationFrame(frame) : 0;
    };
    return { set(a) { on = a; if (on && !raf) raf = requestAnimationFrame(frame); } };
  };
  return {
    active(a) { wanted = a; if (a && !api) { api = 'loading'; boot().then(x => { api = x; api.set(wanted); }).catch(e => { console.warn('[showcase]', e.message); el.classList.add('no3d'); }); } else if (api && api !== 'loading') api.set(a); },
    lang() { applyI18n(labels); showInfo(+(labels.querySelector('.on')?.dataset.i || 0)); },
  };
}

// ---------- What if ----------
function whatif(el, onTouch) {
  const frame = el.querySelector('.wi-frame'), sw = [...el.querySelectorAll('[data-wi]')], play = el.querySelector('.wi-play');
  let on = false, auto = true, step = 0, timer = 0;
  const apply = () => { sw.forEach(c => frame.classList.toggle('wi-' + c.dataset.wi, c.checked));
    const ar = frame.classList.contains('wi-arabic'); frame.querySelector('.ms').dir = ar ? 'rtl' : 'ltr';
    frame.querySelectorAll('[data-ar]').forEach(n => { if (!n.dataset.en) n.dataset.en = n.textContent; n.textContent = ar ? n.dataset.ar : n.dataset.en; }); };
  sw.forEach(c => c.addEventListener('change', () => { auto = false; play.dataset.i18n = 'show.auto'; play.textContent = t('show.auto'); onTouch(); apply(); }));
  const tick = () => { // automation: switch one idea on at a time, then reset
    if (!on || !auto) return;
    if (step < sw.length) sw[step].checked = true; else sw.forEach(c => c.checked = false);
    step = (step + 1) % (sw.length + 1); apply(); timer = setTimeout(tick, step === 0 ? 2600 : 1700);
  };
  play.onclick = () => { auto = !auto; play.dataset.i18n = auto ? 'show.pause' : 'show.auto'; play.textContent = t(play.dataset.i18n); clearTimeout(timer); if (auto) tick(); };
  return { active(a) { if (a === on) return; on = a; clearTimeout(timer); if (on && auto && !reduce) timer = setTimeout(tick, 900); } };
}
