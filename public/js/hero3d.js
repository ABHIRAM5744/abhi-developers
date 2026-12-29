// Home hero: an animated 3D "build core" — a noise-displaced GLSL sphere with a Fresnel glow,
// a wireframe shell, orbit rings carrying data packets, a particle network, and the services
// orbiting as 3D objects. Bloom, ACES tone mapping, GSAP intro + scroll camera, pointer parallax.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { accentInt, recolor3D } from './theme.js';
import { LOW, DPR, limiter } from './perf.js';

function pickQuality() {
  const q = new URLSearchParams(location.search).get('quality');
  if (q) return { low: 0, medium: 1, high: 2, ultra: 3 }[q] ?? 2;
  if (LOW) return 0; // phones and weaker devices: the light version
  const cores = navigator.hardwareConcurrency || 4; const mobile = matchMedia('(max-width: 700px)').matches;
  if (mobile || cores <= 4) return 1;
  return cores >= 12 ? 3 : 2;
}

// 3D simplex noise (Ashima Arts, MIT) for the core displacement
const NOISE = /* glsl */`
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;} vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);} vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){ const vec2 C=vec2(1.0/6.0,1.0/3.0); const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy)); vec3 x0=v-i+dot(i,C.xxx); vec3 g=step(x0.yzx,x0.xyz); vec3 l=1.0-g;
  vec3 i1=min(g.xyz,l.zxy); vec3 i2=max(g.xyz,l.zxy); vec3 x1=x0-i1+C.xxx; vec3 x2=x0-i2+C.yyy; vec3 x3=x0-D.yyy;
  i=mod289(i); vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857; vec3 ns=n_*D.wyz-D.xzx; vec4 j=p-49.0*floor(p*ns.z*ns.z); vec4 x_=floor(j*ns.z); vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy; vec4 y=y_*ns.x+ns.yyyy; vec4 h=1.0-abs(x)-abs(y); vec4 b0=vec4(x.xy,y.xy); vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0; vec4 s1=floor(b1)*2.0+1.0; vec4 sh=-step(h,vec4(0.0)); vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy; vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x); vec3 p1=vec3(a0.zw,h.y); vec3 p2=vec3(a1.xy,h.z); vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3))); p0*=norm.x; p1*=norm.y; p2*=norm.z; p3*=norm.w;
  vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0); m=m*m;
  return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3))); }`;

export async function initHero(canvas) {
  const quality = pickQuality();
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: quality >= 1 && quality < 2, powerPreference: quality ? 'high-performance' : 'low-power' });
  renderer.setPixelRatio(quality ? Math.min(devicePixelRatio, quality >= 3 ? 2 : 1.5) : DPR);
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x050608);
  const ACC = accentInt(); // theme accent (taxi yellow by default)
  scene.fog = new THREE.FogExp2(0x050608, .06);
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), .04).texture;
  scene.environmentIntensity = .6;
  const camera = new THREE.PerspectiveCamera(35, 1, .1, 200);
  const focus = new THREE.Vector3(1.6, 0, 0);
  const world = new THREE.Group(); world.position.copy(focus); scene.add(world);
  recolor3D(scene, THREE); // follow theme changes live

  scene.add(new THREE.HemisphereLight(0x9fb8ff, 0x1a120a, .6));
  const key = new THREE.DirectionalLight(0xffe2b0, 2.4); key.position.set(4, 6, 5); scene.add(key);
  const glow = new THREE.PointLight(ACC, 30, 8, 1.5); world.add(glow);

  // ---------- core: noise-displaced sphere, Fresnel rim, flowing bands ----------
  const coreMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uPulse: { value: 0 }, uHover: { value: 0 }, uAccent: { value: new THREE.Color(ACC) } },
    vertexShader: NOISE + /* glsl */`
      uniform float uTime; uniform float uPulse; uniform float uHover; uniform vec3 uAccent;
      varying vec3 vN; varying vec3 vView; varying float vD;
      void main(){
        float n = snoise(normal * 1.6 + uTime * .35) * .22 + snoise(normal * 4.0 - uTime * .5) * .06;
        n += uPulse * .25 * sin(uTime * 14.0 + position.y * 8.0);
        vD = n;
        vec3 p = position + normal * (n + uHover * .08);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vN = normalize(normalMatrix * normal); vView = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform vec3 uAccent; varying vec3 vN; varying vec3 vView; varying float vD;
      void main(){
        float f = pow(1.0 - max(dot(vN, vView), 0.0), 2.6);
        float bands = smoothstep(.45, .5, fract(vD * 6.0 + uTime * .25));
        vec3 base = mix(vec3(.02, .02, .025), uAccent * .11, bands * .6);
        vec3 col = base + uAccent * f * 1.25 + mix(uAccent, vec3(1.0), .3) * max(vD, 0.0) * .55;
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const core = new THREE.Mesh(new THREE.IcosahedronGeometry(1, quality >= 2 ? 64 : quality ? 32 : 18), coreMat);
  world.add(core);
  const shell = new THREE.Mesh(new THREE.IcosahedronGeometry(1.55, 2), new THREE.MeshBasicMaterial({ color: ACC, wireframe: true, transparent: true, opacity: .22 }));
  world.add(shell);
  const shellNodes = new THREE.Points(shell.geometry, new THREE.PointsMaterial({ color: 0xffe08a, size: .05, transparent: true, opacity: .9 }));
  shell.add(shellNodes);

  // ---------- orbit rings with data packets ----------
  const rings = [];
  const ringMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1d, metalness: .9, roughness: .25, emissive: 0x3a2800, emissiveIntensity: .4 });
  const packetMat = new THREE.MeshStandardMaterial({ color: ACC, emissive: ACC, emissiveIntensity: 3 });
  [[2.1, .9, .3], [2.5, -.5, 1.1], [2.9, .25, -.7]].forEach(([r, rx, rz], i) => {
    const g = new THREE.Group(); g.rotation.set(rx, 0, rz);
    g.add(new THREE.Mesh(new THREE.TorusGeometry(r, .012, 8, 160), ringMat));
    const packets = [];
    for (let k = 0; k < 5 + i * 2; k++) { const m = new THREE.Mesh(new THREE.SphereGeometry(.035, 12, 8), packetMat); m.userData.o = k / (5 + i * 2) * Math.PI * 2; g.add(m); packets.push(m); }
    g.userData = { r, packets, speed: .35 - i * .08 };
    world.add(g); rings.push(g);
  });

  // ---------- particle network (nodes + nearby links) ----------
  const N = quality >= 2 ? 260 : 140; const pts = [];
  for (let i = 0; i < N; i++) { const v = new THREE.Vector3().randomDirection().multiplyScalar(3.4 + Math.random() * 2.6); pts.push(v); }
  const net = new THREE.Group(); world.add(net);
  net.add(new THREE.Points(new THREE.BufferGeometry().setFromPoints(pts), new THREE.PointsMaterial({ color: 0x9fb4ff, size: .035, transparent: true, opacity: .8 })));
  const seg = [];
  for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) if (pts[i].distanceTo(pts[j]) < 1.05) seg.push(pts[i], pts[j]);
  net.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(seg), new THREE.LineBasicMaterial({ color: 0x4a6cff, transparent: true, opacity: .16 })));

  // ---------- services orbiting as 3D objects ----------
  const gold = new THREE.MeshPhysicalMaterial({ color: ACC, metalness: .55, roughness: .25, clearcoat: 1, emissive: ACC, emissiveIntensity: .16 });
  const ink = new THREE.MeshPhysicalMaterial({ color: 0x111111, metalness: .4, roughness: .3, clearcoat: 1 });
  const icons = [];
  const addIcon = (g) => { world.add(g); icons.push(g); return g; };
  { const g = new THREE.Group(); g.add(new THREE.Mesh(new RoundedBoxGeometry(.5, .34, .1, 4, .08), gold)); const tl = new THREE.Mesh(new THREE.ConeGeometry(.07, .14, 3), gold); tl.position.set(-.12, -.2, 0); tl.rotation.z = .5; g.add(tl);
    for (let i = -1; i <= 1; i++) { const d = new THREE.Mesh(new THREE.SphereGeometry(.03, 12, 8), ink); d.position.set(i * .1, 0, .06); g.add(d); } addIcon(g); }
  { const g = new THREE.Group(); g.add(new THREE.Mesh(new THREE.SphereGeometry(.22, 24, 16), new THREE.MeshBasicMaterial({ color: ACC, wireframe: true }))); g.add(new THREE.Mesh(new THREE.SphereGeometry(.2, 32, 24), ink)); addIcon(g); }
  { const g = new THREE.Group(); const c = new THREE.Mesh(new THREE.CylinderGeometry(.18, .18, .08, 32), gold); c.rotation.x = Math.PI / 2; g.add(c);
    for (let i = 0; i < 8; i++) { const t = new THREE.Mesh(new THREE.BoxGeometry(.07, .07, .08), gold); const a = i / 8 * Math.PI * 2; t.position.set(Math.cos(a) * .21, Math.sin(a) * .21, 0); t.rotation.z = a; g.add(t); } addIcon(g); }
  { const g = new THREE.Group(); g.add(new THREE.Mesh(new RoundedBoxGeometry(.36, .3, .3, 4, .06), ink));
    for (const s of [1, -1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(.045, 16, 12), new THREE.MeshStandardMaterial({ color: ACC, emissive: ACC, emissiveIntensity: 4 })); e.position.set(.08 * s, .03, .15); g.add(e); } addIcon(g); }
  { const g = new THREE.Group(); g.add(new THREE.Mesh(new RoundedBoxGeometry(.24, .44, .04, 4, .04), ink));
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(.2, .36), new THREE.MeshStandardMaterial({ color: 0, emissive: ACC, emissiveIntensity: .9 })); scr.position.z = .021; g.add(scr); addIcon(g); }
  { const g = new THREE.Group(); const sh = new THREE.Shape(); sh.moveTo(0, .25); sh.quadraticCurveTo(.2, .2, .2, .05); sh.quadraticCurveTo(.2, -.15, 0, -.25); sh.quadraticCurveTo(-.2, -.15, -.2, .05); sh.quadraticCurveTo(-.2, .2, 0, .25);
    g.add(new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: .06, bevelEnabled: true, bevelSize: .015, bevelThickness: .015, bevelSegments: 3 }), gold)); addIcon(g); }
  icons.forEach((g, i) => { g.userData.a = i / icons.length * Math.PI * 2; g.userData.y = Math.sin(i * 1.7) * .9; });

  // floor grid fading into the fog
  const grid = new THREE.GridHelper(60, 60, ACC, 0x2a2a30); grid.position.y = -2.4; grid.material.transparent = true; grid.material.opacity = .25; scene.add(grid);
  const stars = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(Array.from({ length: quality ? 2400 : 900 }, () => (Math.random() - .5) * 60), 3)),
    new THREE.PointsMaterial({ color: 0xffffff, size: .03, transparent: true, opacity: .5, depthWrite: false }));
  scene.add(stars);

  // ---------- post ----------
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  if (quality) composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), quality >= 2 ? .6 : .45, .5, .8)); // bloom is the heaviest part: skipped on the light version
  composer.addPass(new OutputPass());

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return;
    renderer.setSize(w, h, false); composer.setSize(w, h); camera.aspect = w / h;
    const narrow = w / h < 1; world.position.set(narrow ? 0 : 2.5, narrow ? -1.2 : 0, 0); world.scale.setScalar(narrow ? .75 : 1);
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(canvas); resize();

  // ---------- camera: GSAP intro + scroll, pointer parallax ----------
  const cam = { dist: 16, height: 3, p: 0 };
  const mouse = new THREE.Vector2(), sm = new THREE.Vector2();
  addEventListener('pointermove', e => mouse.set(e.clientX / innerWidth - .5, e.clientY / innerHeight - .5), { passive: true });
  let gsap = null;
  try {
    const m = await import('gsap'); gsap = m.gsap || m.default;
    const st = await import('gsap/ScrollTrigger'); gsap.registerPlugin(st.ScrollTrigger || st.default);
    gsap.to(cam, { dist: 9, height: .6, duration: 2.8, ease: 'power3.out', delay: .1 });
    gsap.to(cam, { p: 1, ease: 'none', scrollTrigger: { trigger: canvas.parentElement, start: 'top top', end: 'bottom top', scrub: .6 } });
  } catch (e) { console.info('[hero] GSAP not available, using built-in easing:', e.message); Object.assign(cam, { dist: 9, height: .6 }); }

  // hover / click on the core
  const ray = new THREE.Raycaster(); let hover = 0;
  const ndc = (e) => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width * 2 - 1, y: -(e.clientY - r.top) / r.height * 2 + 1 }; };
  canvas.addEventListener('pointermove', e => { ray.setFromCamera(ndc(e), camera); hover = ray.intersectObject(core).length ? 1 : 0; canvas.style.cursor = hover ? 'pointer' : ''; });
  canvas.addEventListener('click', e => { ray.setFromCamera(ndc(e), camera); if (ray.intersectObject(core).length) coreMat.uniforms.uPulse.value = 1; });

  const clock = new THREE.Clock(); let visible = true;
  new IntersectionObserver(([en]) => { visible = en.isIntersecting; wake?.(); }).observe(canvas);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const due = limiter(quality ? 60 : 30); let raf = 0;
  const wake = () => { if (visible && !document.hidden && !raf) { clock.getDelta(); raf = requestAnimationFrame(frame); } };
  document.addEventListener('visibilitychange', wake);
  function frame(now) {
    raf = 0; if (!visible || document.hidden) return; // fully stopped off screen
    raf = requestAnimationFrame(frame); if (!due(now || performance.now())) return;
    const dt = Math.min(.05, clock.getDelta()); const t = clock.elapsedTime * (reduce ? .2 : 1);
    if (!gsap) cam.p += ((scrollY / innerHeight) - cam.p) * .1;
    sm.lerp(mouse, .05);
    const a = sm.x * .5 + cam.p * .6, d = cam.dist + cam.p * 3;
    camera.position.set(Math.sin(a) * d, cam.height - sm.y * 1.2 + cam.p * 2, Math.cos(a) * d);
    camera.lookAt(world.position.x * .55, world.position.y, 0);
    coreMat.uniforms.uTime.value = t; coreMat.uniforms.uPulse.value *= .96;
    coreMat.uniforms.uHover.value += (hover - coreMat.uniforms.uHover.value) * .08;
    core.rotation.y = t * .15; shell.rotation.set(t * .07, -t * .1, 0); net.rotation.y = t * .03;
    glow.intensity = 25 + Math.sin(t * 2) * 6;
    rings.forEach(g => { g.rotation.y += dt * g.userData.speed * .3; g.userData.packets.forEach(m => { const ang = m.userData.o + t * g.userData.speed; m.position.set(Math.cos(ang) * g.userData.r, 0, Math.sin(ang) * g.userData.r); }); });
    icons.forEach((g, i) => { const u = g.userData; const ang = u.a + t * .22; g.position.set(Math.cos(ang) * 3.6, u.y + Math.sin(t * 1.3 + i) * .12, Math.sin(ang) * 3.6); g.rotation.y = t * .8 + i; });
    stars.rotation.y = t * .005;
    if (quality) composer.render(); else renderer.render(scene, camera); // light version: one direct draw, no extra passes
  }
  frame();
  return { scene, camera, renderer };
}
