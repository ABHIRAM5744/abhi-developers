// Small 3D scenes for page headers. One renderer per canvas, paused when off screen or hidden.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

import { accentInt, recolor3D } from './theme.js';
import { LOW, DPR, limiter } from './perf.js';
let GOLD = 0xffc61a;
const gold = () => new THREE.MeshPhysicalMaterial({ color: GOLD, metalness: .6, roughness: .22, clearcoat: 1, emissive: GOLD, emissiveIntensity: .13 });
const ink = () => new THREE.MeshPhysicalMaterial({ color: 0x15161a, metalness: .5, roughness: .3, clearcoat: 1 });
const glass = () => new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0, roughness: .08, transmission: .92, thickness: .6, ior: 1.4, transparent: true });

const SCENES = {
  stack(scene) { // services: layered platform — design, build, AI, launch
    const g = new THREE.Group(); scene.add(g);
    const mats = [gold(), ink(), glass(), ink()];
    const layers = mats.map((m, i) => { const b = new THREE.Mesh(new RoundedBoxGeometry(2.2 - i * .25, .22, 2.2 - i * .25, 6, .08), m); b.position.y = i * .42 - .6; g.add(b); return b; });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.75, .015, 8, 120), new THREE.MeshBasicMaterial({ color: GOLD })); ring.rotation.x = Math.PI / 2; g.add(ring);
    return (t) => { g.rotation.y = t * .35; layers.forEach((l, i) => { l.position.y = i * .42 - .6 + Math.sin(t * 1.6 + i * .8) * .07; l.rotation.y = Math.sin(t * .5 + i) * .25; }); ring.position.y = Math.sin(t) * .6; };
  },
  rings(scene) { // projects: gyroscope with a glowing core
    const g = new THREE.Group(); scene.add(g);
    const core = new THREE.Mesh(new THREE.IcosahedronGeometry(.5, 3), new THREE.MeshStandardMaterial({ color: GOLD, emissive: GOLD, emissiveIntensity: 1.4, flatShading: true })); g.add(core);
    const rings = [1.0, 1.35, 1.7].map((r, i) => { const m = new THREE.Mesh(new THREE.TorusGeometry(r, .06 - i * .012, 16, 120), i % 2 ? ink() : gold()); g.add(m); return m; });
    return (t) => { rings[0].rotation.set(t * .9, t * .4, 0); rings[1].rotation.set(-t * .5, 0, t * .7); rings[2].rotation.set(0, t * .6, -t * .3); core.rotation.y = -t; core.scale.setScalar(1 + Math.sin(t * 3) * .05); };
  },
  globe(scene) { // contact: wire globe with arcs between Abu Dhabi and India
    const g = new THREE.Group(); scene.add(g); g.rotation.x = .35;
    g.add(new THREE.Mesh(new THREE.SphereGeometry(1.3, 48, 32), ink()));
    g.add(new THREE.Mesh(new THREE.SphereGeometry(1.31, 24, 16), new THREE.MeshBasicMaterial({ color: GOLD, wireframe: true, transparent: true, opacity: .25 })));
    const ll = (lat, lon, r = 1.32) => { const phi = (90 - lat) * Math.PI / 180, th = (lon + 180) * Math.PI / 180; return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(th), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th)); };
    const pts = [[24.45, 54.38], [17.39, 78.49], [16.51, 80.65], [19.08, 72.88], [12.97, 77.59], [25.2, 55.27]];
    const pinM = new THREE.MeshBasicMaterial({ color: GOLD });
    pts.forEach(([a, b]) => { const p = new THREE.Mesh(new THREE.SphereGeometry(.035, 12, 8), pinM); p.position.copy(ll(a, b)); g.add(p); });
    const arcs = [];
    for (let i = 1; i < pts.length; i++) {
      const A = ll(...pts[0]), Bv = ll(...pts[i]); const mid = A.clone().add(Bv).multiplyScalar(.5).normalize().multiplyScalar(1.32 + A.distanceTo(Bv) * .5);
      const curve = new THREE.QuadraticBezierCurve3(A, mid, Bv);
      const line = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, .006, 6), new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: .55 })); g.add(line);
      const dot = new THREE.Mesh(new THREE.SphereGeometry(.03, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff })); g.add(dot); arcs.push({ curve, dot, o: i / pts.length });
    }
    g.rotation.y = -1.9;
    return (t) => { g.rotation.y = -1.9 + Math.sin(t * .25) * .5; arcs.forEach(a => a.dot.position.copy(a.curve.getPoint((t * .35 + a.o) % 1))); };
  },
  knot(scene) { // about: two founders, one knot
    const m = new THREE.Mesh(new THREE.TorusKnotGeometry(.9, .26, 220, 32, 2, 3), gold()); scene.add(m);
    const w = new THREE.Mesh(new THREE.TorusKnotGeometry(.9, .27, 110, 12, 2, 3), new THREE.MeshBasicMaterial({ color: 0x000000, wireframe: true, transparent: true, opacity: .25 })); scene.add(w);
    return (t) => { m.rotation.set(t * .3, t * .45, 0); w.rotation.copy(m.rotation); };
  },
  wave(scene) { // careers: a field of cubes rising like a wave
    const n = 13, inst = new THREE.InstancedMesh(new RoundedBoxGeometry(.16, .16, .16, 2, .03), gold(), n * n); scene.add(inst);
    const d = new THREE.Object3D(); inst.rotation.x = .55; inst.rotation.y = .6;
    return (t) => { let k = 0; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const x = (i - n / 2) * .22, z = (j - n / 2) * .22; const h = Math.sin(t * 1.8 + Math.hypot(x, z) * 3) * .3; d.position.set(x, h, z); d.scale.setScalar(.7 + (h + .3)); d.updateMatrix(); inst.setMatrixAt(k++, d.matrix); } inst.instanceMatrix.needsUpdate = true; };
  },
};

export function mount(canvas, kind = 'rings') {
  const r = new THREE.WebGLRenderer({ canvas, antialias: !LOW, alpha: true, powerPreference: LOW ? 'low-power' : 'default' });
  r.setPixelRatio(DPR); r.outputColorSpace = THREE.SRGBColorSpace; r.toneMapping = THREE.ACESFilmicToneMapping;
  GOLD = accentInt();
  const scene = new THREE.Scene(); scene.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), .04).texture;
  recolor3D(scene, THREE);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x222233, .8));
  const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(3, 4, 5); scene.add(key);
  const rim = new THREE.PointLight(GOLD, 25, 10); rim.position.set(-3, -1, 2); scene.add(rim);
  const cam = new THREE.PerspectiveCamera(35, 1, .1, 50); cam.position.set(0, .5, 6.2); cam.lookAt(0, 0, 0);
  const tick = (SCENES[kind] || SCENES.rings)(scene);
  const size = () => { const w = canvas.clientWidth, h = canvas.clientHeight; r.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); };
  new ResizeObserver(size).observe(canvas); size();
  let visible = true, mx = 0, my = 0;
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; wake(); }, { rootMargin: '100px' }).observe(canvas);
  canvas.addEventListener('pointermove', e => { const b = canvas.getBoundingClientRect(); mx = (e.clientX - b.left) / b.width - .5; my = (e.clientY - b.top) / b.height - .5; });
  canvas.addEventListener('pointerleave', () => { mx = my = 0; });
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clock = new THREE.Clock();
  const due = limiter(); let raf = 0;
  function wake() { if (visible && !document.hidden && !raf) raf = requestAnimationFrame(loop); }
  document.addEventListener('visibilitychange', wake);
  (function loop(now) {
    raf = 0; if (!visible || document.hidden) return; // fully stopped off screen
    raf = requestAnimationFrame(loop); if (!due(now || performance.now())) return;
    const t = clock.getElapsedTime() * (reduce ? .15 : 1);
    tick(t);
    cam.position.x += (mx * 1.6 - cam.position.x) * .06; cam.position.y += (.5 - my * 1.2 - cam.position.y) * .06; cam.lookAt(0, 0, 0);
    r.render(scene, cam);
  })();
}
