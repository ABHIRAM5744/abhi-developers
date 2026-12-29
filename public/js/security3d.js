// Home page: "How we keep your data safe" — an interactive 3D model of the security layers in every build.
// Six layers from the outside in. Red requests (attacks) fly in and are stopped at a layer, which flashes;
// accent-coloured requests (real customers) pass every check and reach the encrypted core.
// Drag to turn it, pick a layer to see what it stops. Pauses off screen. Follows the colour theme.
import { t, applyI18n } from './i18n.js';
import { LOW, DPR, limiter } from './perf.js';

const LAYERS = [ // radius, key — outside → inside
  { r: 3.35, k: 'l1' }, { r: 2.85, k: 'l2' }, { r: 2.35, k: 'l3' }, { r: 1.85, k: 'l4' }, { r: 1.38, k: 'l5' }, { r: .78, k: 'l6' },
];
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

export function initSecurity(root) {
  if (!root) return;
  root.innerHTML = `
    <div class="sec-grid">
      <div class="sec-stage">
        <canvas class="sec-canvas" role="img" data-i18n-aria="sec.canvas"></canvas>
        <span class="sec-sim" data-i18n="sec.sim"></span>
        <div class="sec-tag" aria-hidden="true"><b></b></div>
        <div class="sec-count" aria-live="off"><b class="sec-n">0</b><span data-i18n="sec.blocked"></span><b class="sec-ok">0</b><span data-i18n="sec.allowed"></span></div>
        <p class="sec-hint" data-i18n="sec.drag"></p>
      </div>
      <ol class="sec-list">${LAYERS.map((l, i) => `<li><button type="button" class="sec-item" data-i="${i}" aria-expanded="false">
          <span class="sec-num">${i + 1}</span><span class="sec-t" data-i18n="sec.${l.k}"></span><span class="sec-d" data-i18n="sec.${l.k}.d"></span>
          <span class="sec-more"><b data-i18n="sec.stops"></b> <span data-i18n="sec.${l.k}.s"></span></span></button></li>`).join('')}</ol>
    </div>
    <div class="sec-live" aria-live="polite"><b class="sec-live-h"><i class="sec-dot" aria-hidden="true"></i><span data-i18n="sec.live"></span></b><ul class="sec-checks"><li class="muted">…</li></ul></div>`;
  applyI18n(root);
  root.querySelector('.sec-canvas').setAttribute('aria-label', t('sec.canvas'));

  const items = [...root.querySelectorAll('.sec-item')];
  let sel = -1, userAt = -1e9, api = null, inView = false;
  const pick = (i, byUser) => {
    sel = i; if (byUser) userAt = performance.now();
    items.forEach((b, j) => { b.classList.toggle('on', j === i); b.setAttribute('aria-expanded', j === i); });
    api?.select(i);
  };
  items.forEach(b => {
    b.addEventListener('click', () => pick(+b.dataset.i, true));
    b.addEventListener('pointerenter', () => { if (matchMedia('(hover: hover)').matches) pick(+b.dataset.i, true); });
  });

  // live check: what is actually switched on for this website right now
  const live = async () => {
    const ul = root.querySelector('.sec-checks');
    try {
      const r = await fetch('/api/security/status', { credentials: 'same-origin' }); const s = await r.json();
      const csp = !!r.headers.get('content-security-policy');
      const httpsOn = location.protocol === 'https:', local = /^(localhost|127\.|\[::1\])/.test(location.hostname);
      const row = (ok, key, extra = '') => `<li class="${ok ? 'ok' : 'warn'}"><i aria-hidden="true">${ok ? '✓' : '!'}</i><span>${t(key)}${extra ? ` <small>${extra}</small>` : ''}</span></li>`;
      ul.innerHTML = [
        row(s.encrypted, 'sec.c.enc', s.encryption),
        row(!!s.lastBackup, 'sec.c.backup', s.lastBackup ? `${s.backups} · ${s.lastBackup}` : ''),
        row(true, 'sec.c.hash', `${s.passwords} · ${s.sessions}`),
        row(csp, 'sec.c.headers', `${s.headers.length}`),
        row(true, 'sec.c.limits', `${s.stoppedToday} ${t('sec.c.today')}`),
        httpsOn ? row(true, 'sec.c.https') : row(false, local ? 'sec.c.local' : 'sec.c.nohttps'),
      ].join('');
      root.querySelector('.sec-live-h small')?.remove();
      root.querySelector('.sec-live-h').insertAdjacentHTML('beforeend', `<small>${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</small>`);
    } catch { ul.innerHTML = `<li class="warn"><i>!</i><span>${t('sec.c.fail')}</span></li>`; }
  };

  new IntersectionObserver(([e]) => {
    inView = e.isIntersecting;
    if (inView && !api) { api = 'loading'; build(root, pick, () => sel, () => userAt).then(a => { api = a; a.run(inView); a.select(sel); }).catch(err => { console.warn('[security3d]', err.message); root.classList.add('no3d'); api = null; }); }
    else if (api && api !== 'loading') api.run(inView);
    if (inView) live();
  }, { threshold: .15 }).observe(root);
  setInterval(() => { if (inView && !document.hidden) live(); }, 30000); // refresh the live check every 30s while visible
  addEventListener('langchange', () => { applyI18n(root); root.querySelector('.sec-canvas').setAttribute('aria-label', t('sec.canvas')); live(); api?.select?.(sel); });
}

async function build(root, pick, getSel, getUserAt) {
  const THREE = await import('three');
  const [{ EffectComposer }, { RenderPass }, { UnrealBloomPass }, { OutputPass }, { RoundedBoxGeometry }, theme] = await Promise.all([
    import('three/addons/postprocessing/EffectComposer.js'), import('three/addons/postprocessing/RenderPass.js'),
    import('three/addons/postprocessing/UnrealBloomPass.js'), import('three/addons/postprocessing/OutputPass.js'),
    import('three/addons/geometries/RoundedBoxGeometry.js'), import('./theme.js')]);
  const stage = root.querySelector('.sec-stage'), canvas = root.querySelector('.sec-canvas'), tag = root.querySelector('.sec-tag');
  const low = LOW;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !low, alpha: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(DPR); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = .95;
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x05060a); scene.fog = new THREE.FogExp2(0x05060a, .045);
  const cam = new THREE.PerspectiveCamera(38, 1, .1, 100); cam.position.set(0, 1.9, 13.2); cam.lookAt(0, 0, 0);
  scene.add(new THREE.AmbientLight(0xffffff, .35)); const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(4, 6, 6); scene.add(key);
  let ACC = theme.accentInt(); const RED = 0xff3b3b;
  const accentC = () => new THREE.Color(ACC);
  const world = new THREE.Group(); scene.add(world);
  const layers = []; // { group, mats:[], r, flash, base:[] }
  const addMat = (L, m, base) => { L.mats.push(m); L.base.push(base ?? (m.opacity ?? 1)); return m; };

  // ---- 1: force-field dome with hex grid + hit ripples (secure connection & headers)
  const hits = Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, 9));
  const domeMat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: accentC() }, uTime: { value: 0 }, uHits: { value: hits }, uDim: { value: 1 } },
    vertexShader: `varying vec3 vP; varying vec3 vN; varying vec3 vV;
      void main(){ vP = normalize(position); vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position,1.); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 uColor; uniform float uTime; uniform vec4 uHits[8]; uniform float uDim; varying vec3 vP; varying vec3 vN; varying vec3 vV;
      float hexd(vec2 p){ p.x *= 1.1547; p.y += mod(floor(p.x), 2.) * .5; p = abs(fract(p) - .5); return abs(max(p.x * 1.5 + p.y, p.y * 2.) - 1.); }
      void main(){
        float f = pow(1. - abs(dot(vN, vV)), 2.4);
        vec2 uv = vec2(atan(vP.z, vP.x) * 4.5, asin(clamp(vP.y, -1., 1.)) * 4.5);
        float grid = 1. - smoothstep(.0, .09, hexd(uv));
        float scan = smoothstep(.06, 0., abs(fract(vP.y * .5 - uTime * .12) - .5));
        float rip = 0.;
        for (int i = 0; i < 8; i++) { float age = uHits[i].w; if (age < 1.) { float d = distance(vP, uHits[i].xyz); rip += smoothstep(.12, 0., abs(d - age * .9)) * (1. - age) * 1.6 + smoothstep(.35, 0., d) * (1. - age) * .8; } }
        float a = (f * .32 + grid * (.025 + f * .14) + scan * .025 + rip * .8) * uDim;
        gl_FragColor = vec4(uColor * (.55 + rip * 1.4), a);
      }`,
    transparent: true, depthWrite: false, side: THREE.FrontSide, blending: THREE.AdditiveBlending,
  });
  { const L = { group: new THREE.Group(), mats: [], base: [], r: LAYERS[0].r, flash: 0, dome: true };
    L.group.add(new THREE.Mesh(new THREE.IcosahedronGeometry(LAYERS[0].r, 24), domeMat)); L.mats.push(domeMat); L.base.push(1);
    world.add(L.group); layers.push(L); }

  // ---- 2: rate-limit barrier — a ring of segmented gates that close when hit
  { const L = { group: new THREE.Group(), mats: [], base: [], r: LAYERS[1].r, flash: 0 };
    const m = addMat(L, new THREE.MeshStandardMaterial({ color: ACC, emissive: ACC, emissiveIntensity: .12, metalness: .7, roughness: .35, transparent: true, opacity: .9 }), .9);
    const seg = new THREE.InstancedMesh(new RoundedBoxGeometry(.42, .08, .16, 2, .03), m, 36); const M = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    for (let i = 0; i < 36; i++) { const a = i / 36 * Math.PI * 2; e.set(0, -a, 0); q.setFromEuler(e); M.compose(new THREE.Vector3(Math.cos(a) * L.r, 0, Math.sin(a) * L.r), q, new THREE.Vector3(1, 1, 1)); seg.setMatrixAt(i, M); }
    L.group.add(seg);
    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(L.r, .012, 6, 160), addMat(L, new THREE.MeshBasicMaterial({ color: ACC, transparent: true, opacity: .5 }), .5)); ring2.rotation.x = Math.PI / 2; ring2.position.y = .16; L.group.add(ring2);
    const ring3 = ring2.clone(); ring3.position.y = -.16; L.group.add(ring3);
    L.group.rotation.set(.35, 0, .12); world.add(L.group); layers.push(L); }

  // ---- 3: checked input — a geodesic filter mesh
  { const L = { group: new THREE.Group(), mats: [], base: [], r: LAYERS[2].r, flash: 0 };
    const geo = new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(L.r, 2));
    L.group.add(new THREE.LineSegments(geo, addMat(L, new THREE.LineBasicMaterial({ color: ACC, transparent: true, opacity: .32 }), .32)));
    const nodes = new THREE.Points(new THREE.IcosahedronGeometry(L.r, 2), addMat(L, new THREE.PointsMaterial({ color: 0xffffff, size: .045, transparent: true, opacity: .8 }), .8));
    L.group.add(nodes); world.add(L.group); layers.push(L); }

  // ---- 4: roles — three tilted orbits, each carrying a key-hole lock
  { const L = { group: new THREE.Group(), mats: [], base: [], r: LAYERS[3].r, flash: 0, orbits: [] };
    const om = addMat(L, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: .22 }), .22);
    const lm = addMat(L, new THREE.MeshStandardMaterial({ color: ACC, metalness: .8, roughness: .25, emissive: ACC, emissiveIntensity: .25, transparent: true, opacity: 1 }), 1);
    const lockGeo = (() => { const g = new THREE.Group(); g.add(new THREE.Mesh(new RoundedBoxGeometry(.26, .2, .1, 2, .03), lm)); const sh = new THREE.Mesh(new THREE.TorusGeometry(.08, .022, 8, 20, Math.PI), lm); sh.position.y = .1; g.add(sh); return g; });
    [[1.1, 0], [-.6, .9], [.2, -1.1]].forEach(([rx, rz]) => { const o = new THREE.Group(); o.rotation.set(rx, 0, rz);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(L.r, .01, 6, 140), om); ring.rotation.x = Math.PI / 2; o.add(ring);
      const lk = lockGeo(); lk.position.x = L.r; o.add(lk); o.userData.lock = lk; L.group.add(o); L.orbits.push(o); });
    world.add(L.group); layers.push(L); }

  // ---- 5: hashing — a band of hexagon tiles spinning
  { const L = { group: new THREE.Group(), mats: [], base: [], r: LAYERS[4].r, flash: 0 };
    const m = addMat(L, new THREE.MeshStandardMaterial({ color: 0x15161c, emissive: ACC, emissiveIntensity: .22, metalness: .7, roughness: .3, transparent: true, opacity: 1 }), 1);
    const n = 48, hexes = new THREE.InstancedMesh(new THREE.CylinderGeometry(.11, .11, .05, 6), m, n); const M = new THREE.Matrix4(), q = new THREE.Quaternion();
    for (let i = 0; i < n; i++) { const a = i / 24 * Math.PI * 2, row = i < 24 ? .1 : -.1; const p = new THREE.Vector3(Math.cos(a + (row < 0 ? .13 : 0)) * L.r, row, Math.sin(a + (row < 0 ? .13 : 0)) * L.r);
      q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), p.clone().setY(0).normalize()); M.compose(p, q, new THREE.Vector3(1, 1, 1)); hexes.setMatrixAt(i, M); }
    L.group.add(hexes); L.group.rotation.set(-.4, 0, -.2); world.add(L.group); layers.push(L); }

  // ---- 6: encrypted core — a vault cube of data blocks with a glowing heart
  { const L = { group: new THREE.Group(), mats: [], base: [], r: LAYERS[5].r, flash: 0, core: true };
    const bm = addMat(L, new THREE.MeshStandardMaterial({ color: 0x1b1c22, metalness: .85, roughness: .25, emissive: ACC, emissiveIntensity: .08, transparent: true, opacity: 1 }), 1);
    const blocks = new THREE.InstancedMesh(new RoundedBoxGeometry(.26, .26, .26, 2, .04), bm, 26); let k = 0; const M = new THREE.Matrix4();
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) { if (!x && !y && !z) continue; M.makeTranslation(x * .3, y * .3, z * .3); blocks.setMatrixAt(k++, M); }
    L.group.add(blocks); L.blocks = blocks;
    const heart = new THREE.Mesh(new THREE.IcosahedronGeometry(.17, 1), addMat(L, new THREE.MeshBasicMaterial({ color: ACC, transparent: true, opacity: 1 }), 1)); L.group.add(heart); L.heart = heart;
    const glow = new THREE.PointLight(ACC, 3, 5, 1.8); L.group.add(glow); L.glow = glow;
    world.add(L.group); layers.push(L); }

  // ---- requests: attacks (red) stopped at a layer, real customers (accent) reach the core
  const MAXR = 70, reqGeo = new THREE.SphereGeometry(.05, 10, 8);
  const atkMesh = new THREE.InstancedMesh(reqGeo, new THREE.MeshBasicMaterial({ color: RED }), MAXR);
  const okMesh = new THREE.InstancedMesh(reqGeo, new THREE.MeshBasicMaterial({ color: ACC }), 24);
  atkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); okMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  world.add(atkMesh, okMesh); // move with the model
  const sparkN = 400, sparkPos = new Float32Array(sparkN * 3), sparkVel = new Float32Array(sparkN * 3), sparkLife = new Float32Array(sparkN);
  const sparkGeo = new THREE.BufferGeometry(); sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
  const sparkMat = new THREE.PointsMaterial({ color: 0xff6a4a, size: .06, transparent: true, opacity: .95, blending: THREE.AdditiveBlending, depthWrite: false });
  scene.add(new THREE.Points(sparkGeo, sparkMat)); let sparkI = 0;
  const trailMat = new THREE.LineBasicMaterial({ color: RED, transparent: true, opacity: .35, blending: THREE.AdditiveBlending });
  const atks = [], oks = []; let blocked = 0, allowed = 0, hitI = 0;
  const dir = () => new THREE.Vector3().randomDirection();
  const spawnAtk = () => {
    if (atks.length >= MAXR) return;
    const stop = Math.random() < .45 ? 0 : Math.random() < .55 ? 1 : Math.random() < .6 ? 2 : Math.random() < .6 ? 3 : 4; // most are stopped early
    const d = dir(); atks.push({ d, r: 8 + Math.random() * 3, stop, v: 2.6 + Math.random() * 1.8 });
  };
  const spawnOk = () => { if (oks.length < 24) oks.push({ d: dir(), r: 8.5, v: 2.2, spin: (Math.random() - .5) * 2 }); };
  const burst = (p, n = 14) => { for (let i = 0; i < n; i++) { const j = sparkI++ % sparkN; sparkPos.set([p.x, p.y, p.z], j * 3); const v = dir().multiplyScalar(.6 + Math.random() * 1.8); sparkVel.set([v.x, v.y, v.z], j * 3); sparkLife[j] = 1; } };
  const nBlocked = root.querySelector('.sec-n'), nOk = root.querySelector('.sec-ok');

  // ---- bloom
  const composer = new EffectComposer(renderer); composer.addPass(new RenderPass(scene, cam));
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), low ? .4 : .55, .4, .62); composer.addPass(bloom); composer.addPass(new OutputPass());
  const resize = () => { const w = stage.clientWidth, h = stage.clientHeight; renderer.setSize(w, h, false); composer.setSize(w, h); cam.aspect = w / h; cam.position.setLength(w < 560 ? 17 : 13.2); cam.updateProjectionMatrix(); };
  new ResizeObserver(resize).observe(stage); resize();

  // ---- theme: recolour live
  theme.recolor3D(scene, THREE);
  addEventListener('themechange', () => requestAnimationFrame(() => { ACC = theme.accentInt(); domeMat.uniforms.uColor.value.set(ACC); }));

  // ---- interaction: drag to rotate, click a layer to select it
  let rotY = .4, rotX = .18, vel = 0, drag = null; const ray = new THREE.Raycaster(); const ndc = new THREE.Vector2();
  canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, ry: rotY, rx: rotX, moved: false, lx: e.clientX }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', e => { if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
    rotY = drag.ry + dx * .007; rotX = Math.max(-.6, Math.min(.8, drag.rx + dy * .005)); vel = (e.clientX - drag.lx) * .0012; drag.lx = e.clientX; });
  canvas.addEventListener('pointerup', e => {
    if (drag && !drag.moved) { // click: pick the layer under the pointer by distance from the centre on screen
      const r = canvas.getBoundingClientRect(); ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ndc, cam);
      const dist = ray.ray.distanceToPoint(new THREE.Vector3()); let best = -1, bd = 1e9; LAYERS.forEach((l, i) => { const d = Math.abs(dist - l.r * .92); if (d < bd) { bd = d; best = i; } });
      if (bd < .6) pick(best, true);
    }
    drag = null; });

  let wanted = false, selected = -1, running = false, raf = 0, last = performance.now(), atkT = 0, okT = 0, cycleT = 0;
  const v3 = new THREE.Vector3(), M = new THREE.Matrix4();
  const due = limiter();
  const frame = now => {
    if (!due(now)) { raf = running ? requestAnimationFrame(frame) : 0; return; } // at most 30 frames a second on phones
    const dt = Math.min(.05, (now - last) / 1000); last = now; const s = now / 1000;
    const idle = !drag && now - getUserAt() > 4000;
    if (idle && !reduce) { rotY += .0025 + vel; vel *= .95; cycleT += dt; if (cycleT > 3.2) { cycleT = 0; pick((getSel() + 1) % LAYERS.length); } } else { rotY += vel; vel *= .92; }
    world.rotation.set(rotX, rotY, 0);
    // layer motion
    layers[1].group.rotation.y += dt * .25; layers[2].group.rotation.y -= dt * .08; layers[4].group.rotation.y += dt * .6;
    layers[3].orbits.forEach((o, i) => { o.rotation.y += dt * (.35 + i * .12); });
    const core = layers[5]; core.group.rotation.set(s * .3, s * .45, 0); core.heart.scale.setScalar(1 + Math.sin(s * 3) * .08 + core.flash * .5);
    core.glow.intensity = 2.5 + core.flash * 9;
    // selection: chosen layer bright and slightly pushed out, others dimmed
    layers.forEach((L, i) => {
      const focus = selected < 0 || selected === i, k = focus ? 1 : .18;
      L.mats.forEach((m, j) => { if (m.uniforms) m.uniforms.uDim.value += ((focus ? 1 : .25) - m.uniforms.uDim.value) * .1; else m.opacity += (Math.min(1, L.base[j] * k + L.flash * .4) - m.opacity) * .12; });
      const sc = selected === i ? 1.06 : 1; L.group.scale.lerp(v3.set(sc, sc, sc), .1);
      L.flash *= .9;
    });
    domeMat.uniforms.uTime.value = s;
    hits.forEach(h => { if (h.w < 1) h.w += dt * .9; });
    // requests
    if (!reduce) { atkT += dt; okT += dt; if (atkT > .16) { atkT = 0; spawnAtk(); } if (okT > 1.1) { okT = 0; spawnOk(); } }
    for (let i = atks.length - 1; i >= 0; i--) { const a = atks[i]; a.r -= a.v * dt; const stopR = LAYERS[a.stop].r;
      if (a.r <= stopR) { const p = a.d.clone().multiplyScalar(stopR).applyEuler(world.rotation); burst(p); layers[a.stop].flash = 1;
        if (a.stop === 0) { const h = hits[hitI++ % hits.length]; h.set(a.d.x, a.d.y, a.d.z, 0); }
        atks.splice(i, 1); blocked++; continue; }
      M.makeTranslation(a.d.x * a.r, a.d.y * a.r, a.d.z * a.r); atkMesh.setMatrixAt(i, M); }
    atkMesh.count = atks.length; atkMesh.instanceMatrix.needsUpdate = true;
    for (let i = oks.length - 1; i >= 0; i--) { const o = oks[i]; o.r -= o.v * dt * (o.r < 1.5 ? .6 : 1); o.d.applyAxisAngle(v3.set(0, 1, 0), o.spin * dt * .4);
      if (o.r <= LAYERS[5].r * .5) { oks.splice(i, 1); allowed++; core.flash = 1; continue; }
      M.makeTranslation(o.d.x * o.r, o.d.y * o.r, o.d.z * o.r); okMesh.setMatrixAt(i, M); }
    okMesh.count = oks.length; okMesh.instanceMatrix.needsUpdate = true; okMesh.material.color.setHex(ACC);
    for (let j = 0; j < sparkN; j++) { if (sparkLife[j] <= 0) { sparkPos[j * 3 + 1] = 999; continue; } sparkLife[j] -= dt * 1.8;
      for (let a = 0; a < 3; a++) { sparkPos[j * 3 + a] += sparkVel[j * 3 + a] * dt; sparkVel[j * 3 + a] *= .94; } }
    sparkGeo.attributes.position.needsUpdate = true;
    nBlocked.textContent = blocked.toLocaleString(); nOk.textContent = allowed.toLocaleString();
    // tag next to the selected layer
    if (selected >= 0) { const r = canvas.getBoundingClientRect(); v3.set(LAYERS[selected].r * .72, LAYERS[selected].r * .72, 0).applyEuler(world.rotation).project(cam);
      tag.style.transform = `translate(${((v3.x + 1) / 2 * r.width).toFixed(0)}px, ${((1 - v3.y) / 2 * r.height).toFixed(0)}px)`; }
    if (low) renderer.render(scene, cam); else composer.render(); // no bloom passes on phones
    raf = running ? requestAnimationFrame(frame) : 0;
  };
  const api = {
    run(on) { wanted = on; running = wanted && !document.hidden; if (running && !raf) { last = performance.now(); raf = requestAnimationFrame(frame); } },
    select(i) { selected = i; tag.classList.toggle('show', i >= 0); if (i >= 0) tag.querySelector('b').textContent = `${i + 1} · ${t('sec.' + LAYERS[i].k)}`; },
  };
  document.addEventListener('visibilitychange', () => api.run(wanted)); // pause in background tabs
  if (reduce) { for (let i = 0; i < 18; i++) spawnAtk(); }
  return api;
}
