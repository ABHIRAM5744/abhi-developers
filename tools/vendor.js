// Optional: copy three.js + GSAP into public/vendor so the site works without a CDN (e.g. offline Electron).
// Run: npm i three@0.170.0 gsap@3.12.5 --no-save && npm run vendor
// Then replace the CDN URLs in each page's <script type="importmap"> with /vendor/... paths.
const fs = require('fs'); const path = require('path');
const copy = (src, dst) => { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.cpSync(src, dst, { recursive: true }); };
const nm = path.join(__dirname, '..', 'node_modules'); const out = path.join(__dirname, '..', 'public', 'vendor');
copy(path.join(nm, 'three', 'build'), path.join(out, 'three', 'build'));
copy(path.join(nm, 'three', 'examples', 'jsm'), path.join(out, 'three', 'examples', 'jsm'));
copy(path.join(nm, 'gsap'), path.join(out, 'gsap'));
console.log('Vendored into public/vendor. Import map paths: /vendor/three/build/three.module.js, /vendor/three/examples/jsm/, /vendor/gsap/index.js, /vendor/gsap/ScrollTrigger.js');
