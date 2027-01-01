/* Abhi Developers platform server — zero dependencies (Node 18+).
 * Static site + REST API + SSE chat + JSON database + voice (TTS) proxy.
 * Run:  node server.js     (reads .env in this folder)
 */
'use strict';
const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const totp = require('./lib/totp');
const qr = require('./lib/qr');
const MS = require('./lib/msauth');
const { URL } = require('url');
const { estimate, inr } = require('./lib/estimator');
const { estimatePDF, contractPDF } = require('./lib/documents');
const LEADS = require('./lib/leads');
const ML = require('./lib/ml');

// ---------- env ----------
const ROOT = __dirname;
(function loadEnv() {
  const f = path.join(ROOT, '.env');
  if (!fs.existsSync(f)) return;
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
})();
const PORT = +process.env.PORT || 8080;
// PUBLIC_DIR: some hosts (Hostinger) serve a folder named "public" themselves, which skips this server's security headers,
// SEO tags and noindex. With PUBLIC_DIR set, the folder is moved to that name at start, so every request comes here.
const PUBLIC = (() => {
  const want = process.env.PUBLIC_DIR && /^[\w-]+$/.test(process.env.PUBLIC_DIR) ? path.join(ROOT, process.env.PUBLIC_DIR) : null, pub = path.join(ROOT, 'public');
  if (!want || want === pub) return pub;
  try {
    if (fs.existsSync(pub)) {
      const up = path.join(want, 'uploads'); // keep files people uploaded since the last start
      if (fs.existsSync(up)) fs.cpSync(up, path.join(pub, 'uploads'), { recursive: true, force: false, errorOnExist: false });
      if (fs.existsSync(want)) fs.rmSync(want, { recursive: true, force: true });
      fs.renameSync(pub, want);
      console.log(`[static] Serving site files from ${path.basename(want)}/ (moved from public/).`);
    }
    return fs.existsSync(want) ? want : pub;
  } catch (e) { console.warn('[static] Could not move public/:', e.message); return fs.existsSync(pub) ? pub : want; }
})();
// DATA_DIR lets a host mount a persistent disk (e.g. Render: DATA_DIR=/var/data). Default: ./data
const DATA = path.resolve(ROOT, process.env.DATA_DIR || 'data'); // a relative DATA_DIR counts from the app folder (Hostinger: ../../../appdata sits outside the per-deploy folders)
const ON_HOST = !!(process.env.RENDER || process.env.DYNO || process.env.FLY_APP_NAME || process.env.HOSTED === 'true'); // running on a cloud host (HOSTED=true for hosts with no flag of their own, e.g. Hostinger)
const UPLOADS = path.join(PUBLIC, 'uploads');
const TTS_CACHE = path.join(DATA, 'tts-cache');
const MAX_UPLOAD = (+process.env.MAX_UPLOAD_MB || 500) * 1024 * 1024;
for (const d of [DATA, UPLOADS, TTS_CACHE]) fs.mkdirSync(d, { recursive: true });
// When the data folder sits outside the app folder (Hostinger), each deploy gets a fresh app folder, so files uploaded in the
// admin panel are also kept in the data folder and put back into the site folder at every start.
const KEEP_UPLOADS = path.relative(ROOT, DATA).startsWith('..') ? path.join(DATA, 'uploads') : null;
if (KEEP_UPLOADS) try { fs.mkdirSync(KEEP_UPLOADS, { recursive: true }); } catch { /* best effort */ }
// Files in the data folder are served straight from there (see serveStatic), not copied into every deploy: the host keeps
// three deploys at once and the plan has 1 GB, so big videos live in the data folder only once.
const upFile = name => { const a = path.join(UPLOADS, name); if (fs.existsSync(a) || !KEEP_UPLOADS) return a; const b = path.join(KEEP_UPLOADS, name); return fs.existsSync(b) ? b : a; };
// Big videos are not in the code (they would be copied into every deploy). The seed file lists them with a download address;
// on the host each one is fetched once into the data folder and served from there.
function mirrorMedia(list) {
  if (!KEEP_UPLOADS || !Array.isArray(list) || !list.length) return;
  const https = require('https');
  const get = (url, dest, n = 0) => new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'abhi-developers' } }, r => {
      if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location && n < 4) { r.resume(); return resolve(get(new URL(r.headers.location, url).toString(), dest, n + 1)); }
      if (r.statusCode !== 200) { r.resume(); return reject(new Error('HTTP ' + r.statusCode)); }
      const out = fs.createWriteStream(dest); r.pipe(out); out.on('finish', resolve); out.on('error', reject); r.on('error', reject);
    }).on('error', reject);
  });
  (async () => { for (const m of list) {
    const name = path.basename(String(m.file || '')); if (!/^[\w.-]+\.(mp4|webm|mov|mp3|jpg|png|webp)$/i.test(name) || !/^https:\/\//.test(m.url || '')) continue;
    const dest = path.join(KEEP_UPLOADS, name); try { if (fs.statSync(dest).size === m.size) continue; } catch { /* missing */ }
    if (fs.existsSync(path.join(UPLOADS, name))) continue; // shipped with the code (local copy)
    const tmp = dest + '.part';
    try { await get(m.url, tmp); if (m.size && fs.statSync(tmp).size !== m.size) throw new Error('size mismatch'); fs.renameSync(tmp, dest); console.log('[media] fetched', name); }
    catch (e) { fs.rmSync(tmp, { force: true }); console.warn('[media] could not fetch', name, e.message); }
  } })();
}
if (ON_HOST) console.log(`[data] Data folder: ${DATA}`);

// ---------- tiny JSON database ----------
const DB_FILE = path.join(DATA, 'db.json');
const COLLECTIONS = ['files', 'agentRuns', 'users', 'projects', 'visitors', 'events', 'threads', 'messages',
  'careers', 'applications', 'inquiries', 'orders', 'tasks', 'sessions', 'mlReports',
  'conversations', 'requirements', 'proposals', 'followups', 'meetings', 'prospects', 'agentJobs', 'notifications', 'apiTokens'];
// ---------- encryption at rest (AES-256-GCM) ----------
// Everything in data/db.json (accounts, chats, clients, projects, logs) is stored encrypted.
// The key lives in .env as DATA_KEY. It is created on first run. Back it up: without it the data can't be read.
let TEMP_KEY = false, NEW_KEY_FILE = false; // true when a host gave no DATA_KEY and a throwaway key is in use
function dataKey() {
  let k = process.env.DATA_KEY || '';
  if (k && !/^[0-9a-f]{64}$/i.test(k)) {
    if (k.length < 32) { console.error('[security] DATA_KEY must be 64 hex characters (or any random secret of 32+ characters).'); process.exit(1); }
    return crypto.createHash('sha256').update('abhi-developers:' + k).digest(); // a long random secret from the host
  }
  if (!k) {
    k = crypto.randomBytes(32).toString('hex');
    if (ON_HOST) {
      // No DATA_KEY from the host: keep one in a private file in the data folder, so the data survives restarts and redeploys
      // (works when DATA_DIR is outside the deploy folder, as on Hostinger). A DATA_KEY set in the host settings always wins.
      const kf = path.join(DATA, '.data-key');
      try { const saved = fs.readFileSync(kf, 'utf8').trim(); if (/^[0-9a-f]{64}$/i.test(saved)) { process.env.DATA_KEY = saved; try { NEW_KEY_FILE = fs.statSync(DB_FILE).mtimeMs < fs.statSync(kf).mtimeMs; } catch {} /* data older than the key file was written with an earlier throwaway key */ console.log('[security] Using the saved key in the data folder. For extra safety copy it into DATA_KEY in the host settings.'); return Buffer.from(saved, 'hex'); } } catch {}
      try { fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(kf, k + '\n', { mode: 0o600, flag: 'wx' }); process.env.DATA_KEY = k; NEW_KEY_FILE = true; console.log('[security] Created a key file in the data folder (' + kf + '). Back it up.'); return Buffer.from(k, 'hex'); } catch (e) { console.warn('[security] Could not save a key file:', e.message); }
      TEMP_KEY = true; console.warn('[security] DATA_KEY is not set on this host. Using a temporary key: saved data will not survive a restart. Set DATA_KEY in the host settings.'); process.env.DATA_KEY = k; return Buffer.from(k, 'hex'); }
    fs.appendFileSync(path.join(ROOT, '.env'), `\n# Encrypts data/db.json. Back this line up: without it the saved data cannot be read.\nDATA_KEY=${k}\n`);
    process.env.DATA_KEY = k;
    console.log('[security] Created a new encryption key (DATA_KEY) in .env. Keep a copy of it somewhere safe.');
  }
  return Buffer.from(k, 'hex');
}
const DATA_KEY = dataKey();
// Separate keys for separate purposes, derived from DATA_KEY with HKDF-SHA256.
const subKey = label => Buffer.from(crypto.hkdfSync('sha256', DATA_KEY, Buffer.from('abhi-developers'), Buffer.from(label), 32));
const FIELD_KEY = subKey('field-encryption-v1'), FILE_KEY = subKey('file-encryption-v1');
function encField(str) { // AES-256-GCM for single secrets (2-step sign-in keys)
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', FIELD_KEY, iv);
  const e = Buffer.concat([c.update(String(str), 'utf8'), c.final()]);
  return 'f1:' + Buffer.concat([iv, c.getAuthTag(), e]).toString('base64');
}
function decField(s) {
  const b = Buffer.from(String(s).slice(3), 'base64'), d = crypto.createDecipheriv('aes-256-gcm', FIELD_KEY, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}
function encBuf(buf) { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', FILE_KEY, iv); const e = Buffer.concat([c.update(buf), c.final()]); return Buffer.concat([iv, c.getAuthTag(), e]); }
function decBuf(b) { const d = crypto.createDecipheriv('aes-256-gcm', FILE_KEY, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]); }
const ENC_MAGIC = 'ADENC1:';
function encrypt(str) {
  const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', DATA_KEY, iv);
  const enc = Buffer.concat([c.update(str, 'utf8'), c.final()]);
  return ENC_MAGIC + Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}
function decrypt(s) {
  const b = Buffer.from(s.slice(ENC_MAGIC.length), 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', DATA_KEY, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}
let db = {}, needsMigration = false;
if (fs.existsSync(DB_FILE)) {
  const raw = fs.readFileSync(DB_FILE, 'utf8');
  if (raw.startsWith(ENC_MAGIC)) {
    try { db = JSON.parse(decrypt(raw)); }
    catch {
      if (!TEMP_KEY && !NEW_KEY_FILE) { console.error('[security] data/db.json could not be decrypted: the DATA_KEY in .env does not match this data. Put the original key back. Nothing was changed.'); process.exit(1); }
      // No DATA_KEY on this host: the file was written with an earlier throwaway key and can never be read. Keep it aside and start fresh instead of crash-looping.
      const aside = DB_FILE.replace(/\.json$/, `.unreadable-${Date.now()}.json`); fs.renameSync(DB_FILE, aside);
      console.warn(`[security] data/db.json was written with an earlier temporary key and cannot be read. Moved it to ${path.basename(aside)} and started fresh. Set DATA_KEY in the host settings to keep data across restarts.`);
    }
  } else if (raw.trim()) {
    try { db = JSON.parse(raw); needsMigration = true; }
    catch { console.error('[data] data/db.json is damaged. Restore it from data/backups. Nothing was changed.'); process.exit(1); }
  }
}
for (const c of COLLECTIONS) db[c] = db[c] || [];
db.settings = db.settings || {};
// AI: local Ollama first, optional hosted provider second, built-in rules last. Never crashes a request.
const AI = require('./lib/ai').createAI({ getSettings: () => db.settings.ai, onLog: e => { if (!e.ok && !AI_WARNED) { AI_WARNED = true; console.log('[ai] No AI provider reachable, using built-in rules:', (e.tried || []).join(' | ')); } else if (e.ok) AI_WARNED = false; } });
let AI_WARNED = false;
if (process.argv.includes('--reset-2fa')) { // node server.js --reset-2fa someone@example.com
  const em = String(process.argv[process.argv.indexOf('--reset-2fa') + 1] || '').toLowerCase(), u = (db.users || []).find(x => x.email === em);
  if (!u) { console.error('No account with that email.'); process.exit(1); }
  delete u.mfa; db.sessions = (db.sessions || []).filter(x => x.userId !== u.id);
  fs.writeFileSync(DB_FILE + '.tmp', encrypt(JSON.stringify(db))); fs.renameSync(DB_FILE + '.tmp', DB_FILE);
  console.log(`Two-step sign-in reset for ${em}. They will set it up again at their next sign-in.`); process.exit(0);
}
if (process.argv.includes('--rotate-key')) { // node server.js --rotate-key  → new DATA_KEY, all data re-encrypted
  console.log('Re-encrypting with a new key (stop the website first)…');
  const newKey = crypto.randomBytes(32).toString('hex'), envF = path.join(ROOT, '.env');
  const old = fs.readFileSync(envF, 'utf8'); fs.writeFileSync(envF + '.bak', old);
  for (const u of db.users || []) if (u.mfa && u.mfa.secret) u.mfa._plain = decField(u.mfa.secret);
  const files = (db.files || []).map(f => { try { return [f, decBuf(fs.readFileSync(path.join(DATA, 'files', f.id + '.enc')))]; } catch { return [f, null]; } });
  const K = Buffer.from(newKey, 'hex'), sk = l => Buffer.from(crypto.hkdfSync('sha256', K, Buffer.from('abhi-developers'), Buffer.from(l), 32));
  DATA_KEY.set(K); FIELD_KEY.set(sk('field-encryption-v1')); FILE_KEY.set(sk('file-encryption-v1'));
  for (const u of db.users || []) if (u.mfa && u.mfa._plain) { u.mfa.secret = encField(u.mfa._plain); delete u.mfa._plain; }
  for (const [f, buf] of files) if (buf) fs.writeFileSync(path.join(DATA, 'files', f.id + '.enc'), encBuf(buf));
  fs.writeFileSync(DB_FILE + '.tmp', encrypt(JSON.stringify(db))); fs.renameSync(DB_FILE + '.tmp', DB_FILE);
  fs.writeFileSync(envF, old.replace(/^DATA_KEY=.*$/m, 'DATA_KEY=' + newKey));
  console.log('Done. The new key is in .env (the old .env is kept as .env.bak — delete it once the site works). Back up the new DATA_KEY line.'); process.exit(0);
}
if (process.argv.includes('--export')) { // node server.js --export  → readable copy for your own backup
  const f = path.join(DATA, `export-${new Date().toISOString().slice(0, 10)}.json`);
  fs.writeFileSync(f, JSON.stringify(db, null, 1)); console.log('Exported a readable copy to', f, '(keep it private, it is not encrypted)'); process.exit(0);
}
let saveTimer = null;
const BACKUPS = path.join(DATA, 'backups');
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const out = encrypt(JSON.stringify(db));
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, out);
    fs.renameSync(tmp, DB_FILE);
    try { // one encrypted backup per day, keep 14
      fs.mkdirSync(BACKUPS, { recursive: true });
      const bf = path.join(BACKUPS, `db-${new Date().toISOString().slice(0, 10)}.enc`);
      if (!fs.existsSync(bf)) { fs.writeFileSync(bf, out); fs.readdirSync(BACKUPS).sort().slice(0, -14).forEach(x => fs.rmSync(path.join(BACKUPS, x), { force: true })); }
    } catch { /* backups are best effort */ }
  }, 150);
}
// On a restart or redeploy the host sends SIGTERM: write any change still waiting so nothing from the last moment is lost.
function flushSave() { if (!saveTimer) return; clearTimeout(saveTimer); saveTimer = null; try { const tmp = DB_FILE + '.tmp'; fs.writeFileSync(tmp, encrypt(JSON.stringify(db))); fs.renameSync(tmp, DB_FILE); } catch (e) { console.error('[db] Could not save on exit:', e.message); } }
for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => { flushSave(); process.exit(0); });
process.once('beforeExit', flushSave);
const id = (p = '') => p + crypto.randomBytes(6).toString('hex');
const now = () => new Date().toISOString();

// ---------- passwords ----------
function hashPw(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
}
function checkPw(pw, stored) {
  if (!stored) return false;
  const [salt, h] = stored.split(':');
  const a = Buffer.from(h, 'hex'), b = crypto.scryptSync(pw, salt, 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---------- editable site content (team, contact details, text overrides) ----------
function defaultSite() {
  return {
    contact: {}, text: {},
    groups: [{ id: 'leadership', name: 'Leadership', order: 1 }],
    members: [
      { id: 'm_abhiram', name: 'Veera Siva Abhiram', role: 'Founder & CEO', group: 'leadership', photo: '', order: 1 },
      { id: 'm_abhishek', name: 'Veera Siva Abhishek', role: 'Founder & CTO', group: 'leadership', photo: '', order: 2 },
    ],
  };
}
if (!db.site || Array.isArray(db.site)) db.site = defaultSite();

setImmediate(() => { // older log lines without a name: fill them in
  let n = 0;
  for (const e of db.events) if (!e.actor || (e.actor.role === 'guest' && /anonymous/i.test(e.actor.name || ''))) {
    const m = e.meta || {}; if (m.visitor === 'anonymous') delete m.visitor;
    const v = (m.visitorId && db.visitors.find(x => x.id === m.visitorId)) || (m.email && db.visitors.find(x => x.email === String(m.email).toLowerCase()));
    e.actor = v ? { id: v.id, name: v.name, role: 'visitor', email: v.email } : /^(automation|document|agent)\./.test(e.type) ? { id: 'system', name: 'Studio agent (automatic)', role: 'automation' }
      : (m.name || m.email) ? { id: null, name: m.name || m.email, role: 'guest', email: m.email || '' } : { id: null, name: 'Guest before the welcome form' + (e.ip ? ' (' + e.ip + ')' : ''), role: 'guest' };
    n++;
  }
  if (n) { save(); console.log(`[logs] Named ${n} older log lines.`); }
});
if (needsMigration) { process.nextTick(() => { save(); console.log('[security] data/db.json is now stored encrypted.'); }); }

// ---------- seed ----------
const PERMISSIONS = ['site.edit', 'projects.edit', 'chat', 'orders', 'agent', 'inquiries', 'careers', 'visitors.view', 'logs.view'];
(function seed() {
  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@abhidevelopers.local').toLowerCase();
  if (!db.users.find(u => u.role === 'admin')) {
    const pw = process.env.ADMIN_PASSWORD || (ON_HOST ? crypto.randomBytes(9).toString('base64url') + 'a1!' : 'ChangeMe!2026'); // never the public default on a server
    db.users.push({ id: id('u_'), role: 'admin', name: 'Admin', email: adminEmail, pw: hashPw(pw),
      permissions: PERMISSIONS, active: true, createdAt: now(), title: 'Administrator' });
    // a password you set yourself (ADMIN_PASSWORD) is never written to logs; only a generated one is shown, once
    console.log(process.env.ADMIN_PASSWORD ? `\n[seed] Admin account created: ${adminEmail} (password from ADMIN_PASSWORD; you will be asked to change it at first sign-in)\n`
      : `\n[seed] Admin account: ${adminEmail} / ${pw}  (temporary: you must change it at first sign-in)\n`);
  }
  for (const u of db.users) if (u.role === 'admin' && !u.mustChangePw && checkPw(process.env.ADMIN_PASSWORD || 'ChangeMe!2026', u.pw)) u.mustChangePw = true; // still the starter password
  if (!db.projects.length) {
    db.projects.push({
      id: 'virus', slug: 'virus', category: 'personal', published: true, featured: true, order: 1,
      title: 'VIRUS — Voice Security Ops Centre',
      summary: 'A JARVIS-style, voice-driven security operations centre: a live 3D threat globe fed by public threat intelligence, multilingual voice commands and an AI council that proposes and explains defensive actions.',
      body: 'VIRUS turns live public threat feeds (abuse.ch, CISA KEV, DShield, OpenPhish and more) into a real-time 3D globe. You can talk to it in English or Indian languages, ask what the biggest threat is, block an attacker, or generate an incident report. Several language models vote as an "AI council" before an action is proposed, and every action needs a human approval.',
      tags: ['AI agent', 'Voice', 'Cybersecurity', 'Three.js', 'Realtime'],
      stack: ['Python', 'FastAPI', 'Three.js', 'WebSockets', 'Groq', 'Gemini', 'Claude'],
      video: '/uploads/virus-launch.mp4', poster: '/uploads/virus-poster.jpg',
      images: ['/uploads/virus-shot-60.jpg', '/uploads/virus-shot-100.jpg', '/uploads/virus-shot-140.jpg'],
      github: 'https://github.com/ABHIRAM5744/Virus', live: 'https://virus-voice-soc.onrender.com/',
      client: '', year: 2026, clicks: 0, views: 0, createdAt: now(), updatedAt: now()
    });
  }
  if (!db.careers.length) {
    db.careers.push({ id: id('job_'), title: 'Frontend Developer (Three.js / React)', type: 'Remote · Contract',
      location: 'Remote', description: 'Build interactive 3D websites and dashboards with Three.js, GSAP and React.',
      requirements: ['2+ years JavaScript', 'Three.js or WebGL experience', 'Portfolio of shipped work'],
      open: true, createdAt: now() });
  }
  save();
})();

// ---------- public content snapshot (projects, team, contact, open jobs) ----------
// Your PC is the source. `node server.js --export-public` (run by update.bat) writes only public website content to
// seed/public-content.json, which goes to GitHub. A cloud host (Render) loads it at every start, so your projects
// appear there even though its database resets. Accounts, leads, chats and keys are never exported.
const SEED_FILE = path.join(ROOT, 'seed', 'public-content.json');
const STRIP = ['views', 'clicks'];
if (process.argv.includes('--export-public')) {
  const snap = { exportedAt: now(), note: 'Public website content only. Generated by update.bat from your local site.',
    projects: db.projects.filter(p => p.published !== false).map(p => Object.fromEntries(Object.entries(p).filter(([k]) => !STRIP.includes(k)))),
    site: { contact: db.site.contact || {}, text: db.site.text || {}, groups: db.site.groups || [], members: (db.site.members || []).filter(m => m.visible !== false) },
    careers: db.careers.filter(c => c.open).map(({ id: cid, title, type, location, summary, description, requirements, open, createdAt }) => ({ id: cid, title, type, location, summary, description, requirements, open, createdAt })) };
  fs.mkdirSync(path.dirname(SEED_FILE), { recursive: true }); fs.writeFileSync(SEED_FILE, JSON.stringify(snap, null, 1));
  const missing = [...JSON.stringify(snap).matchAll(/\/uploads\/[^"?\s)]+/g)].map(m => m[0]).filter(u => !fs.existsSync(path.join(PUBLIC, u)));
  console.log(`Exported ${snap.projects.length} projects, ${snap.site.members.length} team members, ${snap.careers.length} open jobs to seed/public-content.json`);
  if (missing.length) console.log('Warning, these media files are missing:', [...new Set(missing)].join(', '));
  process.exit(0);
}
(function applySeed() {
  // The seed file carries the public content I ship with the code. It is applied piece by piece, and a piece is applied
  // again only when that piece changed in the seed file since the last start. So edits made in the admin panel stay
  // (and a seeded project deleted in the admin panel stays deleted) until that same piece is changed in the seed file.
  if (!fs.existsSync(SEED_FILE) || !(ON_HOST || process.env.APPLY_SEED === 'true')) return;
  let snap; try { snap = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8')); } catch (e) { return console.warn('[seed] public-content.json unreadable:', e.message); }
  const hash = v => crypto.createHash('sha256').update(JSON.stringify(v === undefined ? null : v)).digest('hex').slice(0, 24);
  const first = !db.seedState; const st = db.seedState = db.seedState || { projects: {}, site: {}, careers: {} };
  const changed = (group, key, v) => { const h = hash(v); if (st[group][key] === h) return false; st[group][key] = h; return true; };
  let n = 0, kept = 0;
  if (first && (snap.projects || []).length) db.projects = db.projects.filter(p => !['virus'].includes(p.id) || (snap.projects || []).some(x => x.id === p.id)); // the built-in example goes once, when real projects first arrive
  for (const p of snap.projects || []) {
    if (!changed('projects', p.id, p)) { kept++; continue; }
    const i = db.projects.findIndex(x => x.id === p.id); const keep = i >= 0 ? { views: db.projects[i].views || 0, clicks: db.projects[i].clicks || 0 } : { views: 0, clicks: 0 };
    if (i >= 0) db.projects[i] = { ...p, ...keep, fromSeed: true }; else db.projects.push({ ...p, ...keep, fromSeed: true }); n++; }
  let sk = 0; for (const [k, v] of Object.entries(snap.site || {})) if (changed('site', k, v)) { db.site = { ...db.site, [k]: v }; sk++; }
  const seedJobs = snap.careers || [];
  if (first) db.careers = db.careers.filter(c => !seedJobs.some(j => j.id !== c.id && j.title === c.title) || db.applications.some(a => a.jobId === c.id)); // drop the built-in sample job once
  for (const c of seedJobs) { if (!changed('careers', c.id, c)) continue; const i = db.careers.findIndex(x => x.id === c.id); if (i >= 0) db.careers[i] = { ...db.careers[i], ...c }; else db.careers.push(c); }
  mirrorMedia(snap.media);
  save(); console.log(`[seed] ${n} projects and ${sk} site sections updated from seed/public-content.json; ${kept} unchanged projects left as they are`);
})();

// ---------- event log ----------
// Every log line says who did it: a signed-in user, a registered visitor, the automation, or a named guest.
function whoFor(type, meta = {}, req = null) {
  const v = (meta.visitorId && db.visitors.find(x => x.id === meta.visitorId)) || (req && db.visitors.find(x => x.id === cookies(req).vid))
    || (meta.email && db.visitors.find(x => x.email === String(meta.email).toLowerCase()));
  if (v) return { id: v.id, name: v.name, role: 'visitor', email: v.email };
  if (/^(automation|document|agent)\./.test(type) || type === 'system') return { id: 'system', name: 'Studio agent (automatic)', role: 'automation' };
  if (meta.name || meta.email) return { id: null, name: meta.name || meta.email, role: 'guest', email: meta.email || '' };
  if (type === 'auth.failed') return { id: null, name: 'Unknown sign-in', role: 'guest', email: meta.email || '' };
  return { id: null, name: 'Guest before the welcome form' + (req ? ' (' + clientIp(req) + ')' : ''), role: 'guest' };
}
function logEvent(type, meta = {}, actor = null, req = null) {
  const e = { id: id('e_'), ts: now(), type, actor: actor ? { id: actor.id, name: actor.name, role: actor.role, email: actor.email || '' } : whoFor(type, meta, req),
    ip: req ? clientIp(req) : null, ua: req ? (req.headers['user-agent'] || '').slice(0, 160) : null, meta };
  db.events.push(e);
  if (db.events.length > 50000) db.events.splice(0, db.events.length - 50000);
  save();
  broadcast({ kind: 'event', event: e }, u => u.role === 'admin');
  return e;
}
function clientIp(req) {
  return (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress;
}

// ---------- sessions ----------
const SESSION_DAYS = 7;
function cookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(c => {
    const i = c.indexOf('='); if (i > 0) out[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim());
  });
  return out;
}
const hashTok = t => crypto.createHash('sha256').update(String(t)).digest('hex'); // session tokens are stored hashed
const IDLE_MS = { admin: 12 * 3600e3, employee: 12 * 3600e3, client: 7 * 864e5 }; // signed out after this long without activity
const uaHash = req => crypto.createHash('sha256').update(String(req.headers['user-agent'] || '')).digest('hex').slice(0, 16);
function currentUser(req) {
  const auth = req.headers.authorization || '';
  if (/^Bearer adk_[A-Za-z0-9_-]{30,}$/.test(auth)) { // personal API token for the agent CLI (admin only, expiring, revocable)
    const t = db.apiTokens.find(x => x.hash === hashTok(auth.slice(7)));
    if (!t || t.revoked || new Date(t.expires) < new Date()) return null;
    const u = db.users.find(x => x.id === t.userId && x.active && x.role === 'admin'); if (!u) return null;
    if (!t.lastUsed || Date.now() - Date.parse(t.lastUsed) > 5 * 60e3) { t.lastUsed = now(); save(); }
    req._token = t; return u;
  }
  const tok = cookies(req).sid;
  if (!tok) return null;
  const s = db.sessions.find(x => x.token === hashTok(tok));
  if (!s || new Date(s.expires) < new Date()) return null;
  if (s.ua && s.ua !== uaHash(req)) return null; // a copied cookie does not work in another browser
  const u = db.users.find(x => x.id === s.userId && x.active);
  if (!u) return null;
  const last = new Date(s.seen || s.created).getTime();
  if (Date.now() - last > (IDLE_MS[u.role] || IDLE_MS.client)) return null;
  if (Date.now() - last > 5 * 60e3) { s.seen = now(); save(); } // keep alive (written at most every 5 minutes)
  req._session = s;
  return u;
}
function startSession(res, req, u, method = 'password') {
  const token = crypto.randomBytes(32).toString('hex');
  db.sessions = db.sessions.filter(s => new Date(s.expires) > new Date());
  db.sessions.push({ token: hashTok(token), userId: u.id, created: now(), seen: now(), ua: uaHash(req), method, ip: clientIp(req),
    expires: new Date(Date.now() + SESSION_DAYS * 864e5).toISOString() });
  u.lastLogin = now(); save();
  setCookie(res, 'sid', token, SESSION_DAYS * 86400);
  logEvent('auth.login', { method }, u, req);
}
const revokeSessions = (userId, exceptHash) => { db.sessions = db.sessions.filter(s => s.userId !== userId || s.token === exceptHash); };
function setCookie(res, name, val, maxAgeSec) {
  const secure = process.env.COOKIE_SECURE === 'true' ? '; Secure' : '';
  const prev = [].concat(res.getHeader('Set-Cookie') || []); // keep other cookies set on the same response
  res.setHeader('Set-Cookie', [...prev, `${name}=${encodeURIComponent(val)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`]);
}
const publicUser = u => u && ({ id: u.id, role: u.role, name: u.name, email: u.email, title: u.title || '',
  permissions: u.permissions || [], company: u.company || '', phone: u.phone || '', avatar: u.avatar || '', createdAt: u.createdAt });
const can = (u, perm) => u && (u.role === 'admin' || (u.permissions || []).includes(perm));

// ---------- SSE (realtime chat + admin live feed) ----------
const streams = new Set();
function broadcast(payload, filter) {
  const data = `data: ${JSON.stringify(payload)}\n\n`;
  for (const s of streams) if (!filter || filter(s.user)) s.res.write(data);
}

// ---------- helpers ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  '.ogg': 'audio/ogg', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.woff2': 'font/woff2', '.txt': 'text/plain' };

function send(res, status, obj) {
  const body = JSON.stringify(obj);
  if (res._enc && body.length > 1024) { // compressed API responses = faster portals
    const z = res._enc === 'br' ? zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }) : zlib.gzipSync(body, { level: 5 });
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': (status === 200 && res._cc) || 'no-store', 'Content-Encoding': res._enc, Vary: 'Accept-Encoding', 'Content-Length': z.length });
    return res.end(z);
  }
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': (status === 200 && res._cc) || 'no-store' });
  res.end(body);
}
const ok = (res, obj = { ok: true }) => send(res, 200, obj);
const fail = (res, status, msg) => send(res, status, { error: msg });

function readBody(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(new Error('Body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function json(req) {
  const b = await readBody(req);
  if (!b.length) return {};
  try { return JSON.parse(b.toString('utf8')); } catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
}
const clean = (s, max = 2000) => String(s ?? '').trim().slice(0, max);
const isEmail = s => /^[a-z0-9](?:[a-z0-9._%+-]{0,63})@[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)*\.[a-z]{2,24}$/i.test(s) && !/\.\./.test(s);
const isName = s => /^[\p{L}\p{M}][\p{L}\p{M} .'’-]{1,79}$/u.test(s);
const strongPw = s => typeof s === 'string' && s.length >= 12 && s.length <= 128 && /[a-z]/.test(s) && /[A-Z]/.test(s) && /\d/.test(s) && /[^A-Za-z0-9]/.test(s);
const PW_RULE = 'Password must be at least 12 characters and include an upper-case letter, a lower-case letter, a number and a symbol (for example ! @ # $)';
// One-time admin password reset from the host settings: set ADMIN_RESET_PASSWORD (and optionally ADMIN_RESET_EMAIL),
// restart, sign in, then delete the setting. Applied once per value (only a hash is remembered), never written to logs,
// and it signs the admin out everywhere. Two-step sign-in is kept if it was set up.
(function adminReset() {
  const pw = process.env.ADMIN_RESET_PASSWORD; if (!pw) return;
  db.meta = db.meta || {};
  const mark = crypto.createHash('sha256').update('admin-reset:' + pw).digest('hex');
  if (db.meta.adminResetMark === mark) { console.log('[security] ADMIN_RESET_PASSWORD was already used. Delete it from the host settings now.'); return; }
  if (!strongPw(pw)) { console.warn('[security] ADMIN_RESET_PASSWORD ignored: ' + PW_RULE); return; }
  const email = String(process.env.ADMIN_RESET_EMAIL || process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const u = (email && db.users.find(x => x.role === 'admin' && x.email === email)) || db.users.find(x => x.role === 'admin');
  if (!u) { console.warn('[security] ADMIN_RESET_PASSWORD: no admin account found'); return; }
  u.pw = hashPw(pw); u.active = true; delete u.mustChangePw;
  db.sessions = (db.sessions || []).filter(s => s.userId !== u.id);
  db.meta.adminResetMark = mark; save();
  console.log(`[security] Admin password for ${u.email} was reset from ADMIN_RESET_PASSWORD. Sign in, then delete ADMIN_RESET_PASSWORD from the host settings.`);
})();
// a random password that meets the rule (for accounts the admin creates without typing one)
function genPw() { const pick = (set, n) => Array.from(crypto.randomBytes(n), x => set[x % set.length]).join('');
  const chars = pick('ABCDEFGHJKLMNPQRSTUVWXYZ', 3) + pick('abcdefghijkmnpqrstuvwxyz', 6) + pick('23456789', 3) + pick('!@#$%&*?', 2);
  return chars.split('').sort(() => crypto.randomBytes(1)[0] - 128).join(''); }
const NAME_RULE = 'Enter a real name (letters only, 2 to 80 characters)';
const PHONE_RULE = 'Phone number looks wrong. Include the country code, for example +91 93927 47366 or +971 52 881 3637';
// Phone numbers are stored in one international format: +91 93927 47366, +971 52 881 3637, +1 415 555 0101
function normPhone(s) {
  let d = String(s || '').replace(/[\s().\-\u00a0]/g, '');
  if (!d) return '';
  if (d.startsWith('00')) d = '+' + d.slice(2);
  if (!d.startsWith('+')) {
    if (/^[6-9]\d{9}$/.test(d)) d = '+91' + d; else if (/^0[6-9]\d{9}$/.test(d)) d = '+91' + d.slice(1);
    else if (/^05\d{8}$/.test(d)) d = '+971' + d.slice(1); else return null;
  }
  if (!/^\+[1-9]\d{7,14}$/.test(d)) return null;
  const n = d.slice(1);
  const cc = ['971', '966', '974', '965', '968', '973', '880', '977', '94', '92', '91', '86', '81', '65', '61', '60', '49', '44', '39', '34', '33', '7', '1'].find(c => n.startsWith(c)) || n.slice(0, 2);
  const r = n.slice(cc.length);
  if (cc === '91' && r.length !== 10) return null;
  if (cc === '971' && r.length !== 9) return null;
  const g = cc === '91' ? [r.slice(0, 5), r.slice(5)] : cc === '971' ? [r.slice(0, 2), r.slice(2, 5), r.slice(5)] : cc === '1' && r.length === 10 ? [r.slice(0, 3), r.slice(3, 6), r.slice(6)] : r.match(/.{1,4}(?=(.{4})*$)|.{1,4}/g).filter(Boolean);
  return `+${cc} ${g.join(' ')}`;
}
const phoneKey = p => String(p || '').replace(/\D/g, '');
const validUrl = s => { try { const u = new URL(s); return /^https?:$/.test(u.protocol) && u.hostname.includes('.'); } catch { return false; } };
const sameText = (a, b) => String(a || '').trim().toLowerCase().replace(/\s+/g, ' ') === String(b || '').trim().toLowerCase().replace(/\s+/g, ' ');
// one person, one account: Gmail ignores dots and anything after + (a.b+x@gmail.com is ab@gmail.com), so those count as the same address
const emailKey = e => { let [l, d] = String(e || '').toLowerCase().trim().split('@'); if (!d) return String(e || '').toLowerCase();
  if (d === 'googlemail.com') d = 'gmail.com'; l = l.split('+')[0]; if (d === 'gmail.com') l = l.replace(/\./g, ''); return l + '@' + d; };
const emailTaken = (email, exceptId) => db.users.some(u => u.id !== exceptId && emailKey(u.email) === emailKey(email));
const phoneTaken = (phone, exceptId) => !!phone && db.users.some(u => u.id !== exceptId && u.phone && phoneKey(u.phone) === phoneKey(phone));
const slugify = s => clean(s, 80).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || id('p-');

// simple rate limiter
const buckets = new Map();
function limited(key, max, windowMs) {
  const t = Date.now(); const b = buckets.get(key) || { n: 0, t };
  if (t - b.t > windowMs) { b.n = 0; b.t = t; }
  b.n++; buckets.set(key, b);
  if (b.n > max) { const d = new Date().toISOString().slice(0, 10); if (SEC.day !== d) { SEC.day = d; SEC.blockedToday = 0; } SEC.blockedToday++; SEC.blockedTotal++; }
  return b.n > max;
}
const SEC = { day: '', blockedToday: 0, blockedTotal: 0 }; // requests stopped by rate limits (since the server started)

// ---------- static files (with Range for video) ----------
const ZC = new Map(); // compressed copies of html/css/js kept in memory (brotli + gzip)
const md5 = b => crypto.createHash('md5').update(b).digest('hex');
// ---- Content Security Policy: only this site's own scripts run (inline scripts are allowed by their exact hash) ----
// Strict CSP: only scripts carrying this response's random nonce may run, plus the modules they load ('strict-dynamic').
// Host lists are ignored by modern browsers; 'unsafe-inline' and https: are only a fallback for very old browsers.
// No inline event handlers at all, and Trusted Types guard every innerHTML / script URL (policy in TT_BOOT below).
// Responses that are not pages (JSON, files) get no script permission at all.
const csp = (frameable = false, nonce = '') => ["default-src 'self'", nonce ? `script-src 'nonce-${nonce}' 'strict-dynamic' 'unsafe-inline' https:` : "script-src 'none'", "script-src-attr 'none'",
    "require-trusted-types-for 'script'", "trusted-types default",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", "font-src 'self' https://fonts.gstatic.com data:", "img-src 'self' data: blob: https:", "media-src 'self' blob: https:",
  "connect-src 'self' https://cdn.jsdelivr.net", "worker-src 'self' blob:", frameable ? "frame-ancestors *" : "frame-ancestors 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'",
  ...(process.env.COOKIE_SECURE === 'true' ? ['upgrade-insecure-requests'] : [])].join('; ');

// ---- SEO: canonical link, absolute share image, structured data (who we are, how to contact us) ----
const SITE_DEFAULTS = (() => { try { const t = fs.readFileSync(path.join(PUBLIC, 'js', 'site-config.js'), 'utf8'), g = k => (t.match(new RegExp(k + ":\\s*'([^']*)'")) || [])[1] || '';
  return { brand: g('brand'), email: g('email'), phone: g('phone'), whatsapp: g('whatsapp'), github: g('github') }; } catch { return {}; } })();
function seoHead(file, base) {
  const rel = '/' + path.relative(PUBLIC, file).replace(/\\/g, '/').replace(/index\.html$/, '').replace(/\.html$/, '');
  const c = { ...SITE_DEFAULTS, ...(db.site && db.site.contact) };
  let out = `<link rel="canonical" href="${base}${rel}"><meta property="og:url" content="${base}${rel}"><meta property="og:image" content="${base}/img/og.png"><meta name="twitter:image" content="${base}/img/og.png">`;
  if (/[\\/](index|about)\.html$/.test(file)) {
    const team = (db.site && db.site.members || []).filter(m => m.visible !== false && /founder/i.test(m.role));
    const org = { '@context': 'https://schema.org', '@type': 'ProfessionalService', name: c.brand || 'Abhi Developers', url: base + '/', logo: base + '/img/icon-512.png', image: base + '/img/og.png',
      description: 'Websites, web and mobile apps, chatbots, AI agents and automations — designed, built and run by one team.',
      email: c.email || undefined, telephone: c.phone || undefined, address: c.address ? { '@type': 'PostalAddress', streetAddress: c.address } : undefined,
      founder: team.map(m => ({ '@type': 'Person', name: m.name, jobTitle: m.role })), sameAs: [c.github, c.linkedin, c.instagram].filter(Boolean),
      knowsAbout: ['Web development', 'Mobile apps', 'Chatbots', 'AI agents', 'Automation', 'Cyber security', '3D web'] };
    out += `<script type="application/ld+json">${JSON.stringify(org).replace(/</g, '\\u003c')}</script>`;
    if (/index\.html$/.test(file)) out += `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'WebSite', name: c.brand || 'Abhi Developers', url: base + '/' })}</script>`;
  }
  if (/[\\/]services\.html$/.test(file)) out += `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'OfferCatalog', name: 'Services', url: base + '/services',
    itemListElement: LEADS.SECTORS.map(x => ({ '@type': 'Offer', url: `${base}/start?sector=${x.id}`, itemOffered: { '@type': 'Service', name: x.name, description: x.blurb, serviceType: x.services.join(', '), provider: { '@type': 'Organization', name: c.brand || 'Abhi Developers', url: base + '/' } } })) }).replace(/</g, '\\u003c')}</script>`;
  return out;
}
const isPrivatePage = file => /[\\/](portal[\\/]|404\.html|login\.html|proposal\.html)/.test(file); // sign-in and private proposal pages stay out of Google
// ---- project pages are filled in on the server: content, title and links are in the HTML from the first moment ----
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let EN_TEXT = null;
const enText = k => { if (!EN_TEXT) { try { EN_TEXT = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'js', 'i18n.js'), 'utf8').match(/const T = \{ en: (\{[\s\S]*?\}) \};/)[1]); } catch { EN_TEXT = {}; } } return EN_TEXT[k] || ''; };
const span = k => `<span data-i18n="${k}">${esc(enText(k))}</span>`;

// facts and points for the panel on a project page without client details (same in site.js and server.js)
function glanceOf(p) {
  if (p.category === 'client' && p.trust) return null;
  const pts = String(p.body || '').replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+(?=[A-Z"(])/).map(s => s.trim().replace(/\.$/, '')).filter(s => s.length > 12).slice(0, 8);
  const live = /^https?:\/\//i.test(p.live || ''), gh = /^https?:\/\//i.test(p.github || '');
  const facts = [['Type', (p.tags || []).slice(0, 2).join(', ') || (p.category === 'client' ? 'Client project' : 'Own product')],
    ['Year', p.year ? String(p.year) : ''], ['Built with', (p.stack || []).slice(0, 4).join(', ')],
    ['Status', live && gh ? 'Live demo and open source code' : live ? 'Live demo online' : gh ? 'Open source on GitHub' : p.video ? 'Demo video available' : 'Built and tested'],
    ['Made by', p.category === 'client' && p.client ? 'Abhi Developers for ' + p.client : 'Abhi Developers']].filter(f => f[1]);
  return { facts, points: pts.length >= 2 ? pts : [] };
}
function glanceMarkup(p) {
  const g = glanceOf(p); if (!g) return '';
  return `<section class="block trust-box glance-box" aria-labelledby="glance-h"><div class="trust-head"><span class="trust-seal" aria-hidden="true">✓</span><div><h2 id="glance-h">Project at a glance</h2><p>What it is, what it does and what it is built with.</p></div></div>
      <dl class="trust-facts">${g.facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      ${g.points.length ? `<h3 class="h-sm">What it does</h3><ul class="trust-list">${g.points.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</section>`;
}
// the plain description paragraph is shown only when the panel did not already list it
const showBody = p => !!p.body && !(glanceOf(p) || { points: [] }).points.length;
function trustMarkup(p) { // proof panel for client work: who the client is, what was delivered, where it stands (same as public/project.html)
  const t = p.trust; if (p.category !== 'client' || !t) return '';
  const facts = (t.facts || []).filter(f => Array.isArray(f) && f[0] && f[1]), done = (t.delivered || []).filter(Boolean);
  if (!facts.length && !done.length) return '';
  return `<section class="block trust-box" aria-labelledby="trust-h"><div class="trust-head"><span class="trust-seal" aria-hidden="true">✓</span><div><h2 id="trust-h">Verified client work</h2><p>A real project for a real company. The details below can be checked with the client and on the live site.</p></div></div>
      ${facts.length ? `<dl class="trust-facts">${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
      ${done.length ? `<h3 class="h-sm">What we delivered</h3><ul class="trust-list">${done.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</section>`;
}
function projectMarkup(p) {
  const safeUrl = u => /^https?:\/\//i.test(String(u || '')) ? String(u) : '';
  const media = p.video ? `<div class="video-frame"><video controls preload="none" playsinline poster="${esc(thumbOf(p.poster))}" src="${esc(p.video)}" id="vid"></video></div>`
    : p.poster ? `<img src="${esc(thumbOf(p.poster))}" alt="${esc(p.title)}" class="video-frame" fetchpriority="high">` : '';
  const live = safeUrl(p.live), gh = safeUrl(p.github);
  return `<a href="/projects" class="btn btn-sm" data-i18n="proj.back">${esc(enText('proj.back'))}</a>
      <div class="detail-hero" style="margin-top:2rem">
        <div>${media}</div>
        <div><span class="badge ${p.category === 'client' ? 'client' : ''}">${esc(enText(p.category === 'client' ? 'projects.client' : 'projects.personal'))}</span>
          <h1 style="font-size:var(--step-3);margin-top:1rem">${esc(p.title)}</h1><p class="lede">${esc(p.summary)}</p>
          ${p.client ? `<p><strong>Client:</strong> ${esc(p.client)}</p>` : ''}
          <div class="detail-links">
            ${p.video ? `<a href="#vid" id="watch">▶ <span>${span('proj.watch')}</span></a>` : ''}
            ${live ? `<a href="${esc(live)}" target="_blank" rel="noopener" data-track="${esc(live)}" data-track-type="project.link" data-project="${esc(p.id)}">↗ <span>${span('proj.live')}<small>${esc(live)}</small></span></a>` : ''}
            ${gh ? `<a href="${esc(gh)}" target="_blank" rel="noopener" data-track="${esc(gh)}" data-track-type="project.link" data-project="${esc(p.id)}">{ } <span>${span('proj.code')}<small>${esc(gh)}</small></span></a>` : ''}
          </div>
          ${(p.stack || []).length ? `<h2 class="h-sm" data-i18n="proj.stack">${esc(enText('proj.stack'))}</h2><div class="chips">${p.stack.map(x => `<span class="chip">${esc(x)}</span>`).join('')}</div>` : ''}
        </div></div>
      ${trustMarkup(p)}${glanceMarkup(p)}
      ${showBody(p) ? `<section class="block" style="padding-bottom:1rem"><p style="font-size:var(--step-1);max-width:70ch">${esc(p.body).replace(/\n/g, '<br>')}</p></section>` : ''}
      ${(p.images || []).length ? `<section class="block" style="padding-top:1rem"><h2 data-i18n="proj.gallery">${esc(enText('proj.gallery'))}</h2><div class="gallery">${p.images.map((x, i) => `<img src="${esc(x)}" alt="${esc(p.title)} — picture ${i + 1}" loading="lazy" tabindex="0">`).join('')}</div></section>` : ''}`;
}
function fillJobs(html) { // open roles are in the careers page HTML from the start
  const jobs = db.careers.filter(c => c.open);
  const inner = jobs.length ? jobs.map(j => `<article class="job"><div><h3>${esc(j.title)}</h3><p class="job-meta">${esc(j.type)} · ${esc(j.location)}</p><p>${esc(j.description)}</p>
      ${(j.requirements || []).length ? `<ul>${j.requirements.map(r => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}</div>
      <button class="btn btn-taxi" data-job="${esc(j.id)}" data-title="${esc(j.title)}" data-i18n="careers.apply">${esc(enText('careers.apply'))}</button></article>`).join('') : `<p class="empty" data-i18n="careers.none">${esc(enText('careers.none'))}</p>`;
  return html.replace('<div class="jobs" id="jobs"><div class="spinner"></div></div>', `<div class="jobs" id="jobs" data-ready="1">${inner}</div>`);
}
const thumbOf = u => { // smaller copy when there is one, with a version number so browsers keep it for a year
  const m = /^\/uploads\/([\w.-]+)$/.exec(String(u || '')); if (!m) return u || '';
  const name = fs.existsSync(upFile(m[1] + '.thumb.webp')) ? m[1] + '.thumb.webp' : m[1], v = fileVer(upFile(name));
  return `/uploads/${name}${v ? '?v=' + v : ''}`;
};
const withThumb = p => ({ ...p, thumb: thumbOf(p.poster || (p.images && p.images[0])), posterThumb: thumbOf(p.poster) });
function projectCardHtml(p, i) { // same card as projectCard() in public/js/site.js
  const media = thumbOf(p.poster || (p.images && p.images[0]));
  return `<a class="project-card" href="/project?id=${encodeURIComponent(p.id)}" data-track="${esc(p.title)}" data-track-type="click" data-project="${esc(p.id)}">
    <div class="project-media">${media ? `<img src="${esc(media)}" alt="" ${i < 3 ? `fetchpriority="${i === 0 ? 'high' : 'auto'}"` : 'loading="lazy"'} decoding="async">` : `<div class="halftone" style="height:100%;background-color:var(--taxi)"></div>`}
      <span class="badge ${p.category === 'client' ? 'client' : ''}">${esc(enText(p.category === 'client' ? 'projects.client' : 'projects.personal'))}</span></div>
    <div class="project-body"><h3>${esc(p.title)}</h3><p>${esc(p.summary)}</p>
      <div class="chips">${(p.tags || []).slice(0, 4).map(x => `<span class="chip">${esc(x)}</span>`).join('')}</div></div></a>`;
}
const FOLDERS = [['client', 'Client projects', 'Work delivered for real companies, with proof you can check.'], ['personal', 'Personal projects', 'Products and experiments we built ourselves.']];
function foldersHtml(list) { // the All view: one folder per kind, client work first
  let i = 0; return FOLDERS.map(([k, name, note]) => { const items = list.filter(p => p.category === k); if (!items.length) return '';
    return `<div class="pf-folder pf-folder-${k}"><span class="pf-folder-ico" aria-hidden="true"></span><div><h3>${name} <span class="pff-count">${items.length}</span></h3><p>${note}</p></div><a class="btn btn-sm" href="/projects?category=${k}">Open folder</a></div>` + items.map(p => projectCardHtml(p, i++)).join(''); }).join('');
}
function fillProjects(html, search) {
  const want = new URLSearchParams(search).get('category') || '', cat = ['personal', 'client'].includes(want) ? want : ''; // only real categories; anything else shows all
  const list = db.projects.filter(p => p.published && (!cat || p.category === cat)).sort((a, b) => (a.order || 99) - (b.order || 99) || b.createdAt.localeCompare(a.createdAt));
  const inner = !list.length ? '' : cat ? list.map(projectCardHtml).join('') : foldersHtml(list); if (list.length) return html.replace('<div class="project-grid" id="grid" role="tabpanel"><div class="spinner"></div></div>', `<div class="project-grid" id="grid" role="tabpanel" data-ready="${esc(cat)}">${inner}</div>`);
  const inner0 = list.length ? list.map(projectCardHtml).join('') : `<p class="empty" data-i18n="projects.empty">${esc(enText('projects.empty'))}</p>`;
  return html.replace('<div class="project-grid" id="grid" role="tabpanel"><div class="spinner"></div></div>', `<div class="project-grid" id="grid" role="tabpanel" data-ready="${esc(cat)}">${inner0}</div>`);
}
function fillProject(html, p, base) {
  const url = `${base}/project?id=${encodeURIComponent(p.id)}`, title = `${p.title} — Abhi Developers`, desc = String(p.summary || '').slice(0, 160);
  return html.replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*(")/, `$1${esc(desc)}$2`).replace(/(<meta property="og:title" content=")[^"]*(")/, `$1${esc(title)}$2`)
    .replace(/(<meta property="og:description" content=")[^"]*(")/, `$1${esc(desc)}$2`)
    .replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${url}$2`).replace(/(<meta property="og:url" content=")[^"]*(")/, `$1${url}$2`)
    .replace('<div class="wrap page-head" id="detail"><div class="spinner"></div></div>', `<div class="wrap page-head" id="detail" data-ready="${esc(p.id)}">${projectMarkup(p)}</div>`)
    .replace('</head>', `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'CreativeWork', name: p.title, description: desc, url, creator: { '@type': 'Organization', name: 'Abhi Developers' } }).replace(/</g, '\\u003c')}</script>\n</head>`);
}
// ---- version numbers on local files, so browsers can keep them for a year and still get every update at once ----
const FILEV = new Map(); // abs path -> { mt, v }
function fileVer(abs) { try { const mt = Math.floor(fs.statSync(abs).mtimeMs), hit = FILEV.get(abs); if (hit && hit.mt === mt) return hit.v; const v = md5(fs.readFileSync(abs)).slice(0, 10); FILEV.set(abs, { mt, v }); return v; } catch { return ''; } }
let JSV = { at: 0, v: '' }; // one version for all scripts: modules import each other, so a change in one must refresh them all
function jsVer() {
  if (JSV.v && Date.now() - JSV.at < 2000) return JSV.v;
  const h = crypto.createHash('md5');
  (function walk(d) { for (const f of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (f.name.endsWith('.js')) h.update(f.name).update(fs.readFileSync(p)); } })(path.join(PUBLIC, 'js'));
  // scripts add stylesheets (e.g. assistant.css), so a changed stylesheet must change the script version too,
  // otherwise returning visitors keep a cached script that still points at the old stylesheet
  try { for (const f of fs.readdirSync(path.join(PUBLIC, 'css')).sort()) if (f.endsWith('.css')) h.update(f).update(fs.readFileSync(path.join(PUBLIC, 'css', f))); } catch { /* no css folder */ }
  JSV = { at: Date.now(), v: h.digest('hex').slice(0, 10) }; return JSV.v;
}
const verFor = rel => (rel.endsWith('.js') && rel.startsWith('/js/') ? jsVer() : fileVer(path.join(PUBLIC, rel)));
// quoted absolute paths like "/js/site.js", '/css/site.css' or "/img/x.webp" get ?v=...
const versionRefs = s => s.replace(/(["'])(\/(?:js|css|img)\/[\w./-]+?\.(?:js|css|webp|png|jpe?g|svg|gif|avif|woff2?|ico))\1/g, (m, q, u) => { const v = verFor(u); return v ? `${q}${u}?v=${v}${q}` : m; });
// inside scripts: relative imports ("./i18n.js", "../site.js") get the same version as the page uses
const versionImports = s => versionRefs(s).replace(/(\bfrom\s*|\bimport\s*\(\s*)(["'])(\.{1,2}\/[\w./-]+?\.js)\2/g, (m, a, q, u) => `${a}${q}${u}?v=${jsVer()}${q}`);
const MOD_PRELOAD = ['site-config', 'format', 'theme', 'loader'].map(n => `<link rel="modulepreload" href="/js/${n}.js">`).join('');
// Runs first on every page: a Trusted Types default policy (HTML handed to innerHTML loses <script> tags, on*= handlers and
// javascript: links; scripts may only come from this site or the jsDelivr CDN), then background stylesheets switch on.
const TT_BOOT = `<script>(function(){var T=window.trustedTypes;if(T&&T.createPolicy&&!T.defaultPolicy){T.createPolicy('default',{createHTML:function(s){return String(s).replace(/<script\\b[\\s\\S]*?<\\/script\\s*>/gi,'').replace(/<\\/?script\\b[^>]*>/gi,'').replace(/\\s+on[a-z]+\\s*=\\s*("[^"]*"|'[^']*'|[^\\s>]+)/gi,'').replace(/((?:href|src|action|formaction|xlink:href)\\s*=\\s*["']?)\\s*javascript:/gi,'$1#blocked:')},createScriptURL:function(u){var x=new URL(u,location.href);if(x.origin===location.origin||x.hostname==='cdn.jsdelivr.net')return u;throw new TypeError('Blocked script URL: '+u)},createScript:function(){throw new TypeError('Blocked inline script')}})}var L=document.querySelectorAll('link[data-async-css]');for(var i=0;i<L.length;i++)L[i].rel='stylesheet'})()</script>`;

async function renderHtml(file, base) { // version numbers on scripts, styles and images (long browser caching) + SEO tags
  let html = await fsp.readFile(file, 'utf8');
  // the browser learns about every script the first screen needs at once, instead of one after another
  html = html.replace('<link rel="modulepreload" href="/js/i18n.js">', '<link rel="modulepreload" href="/js/i18n.js">' + MOD_PRELOAD);
  // English pages only need two fonts; Telugu, Hindi and Arabic fonts (~400 KB) load when someone picks that language (i18n.js)
  html = html.replace(/https:\/\/fonts\.googleapis\.com\/css2\?family=Anton&family=Manrope:wght@400;500;600;700;800&[^"]*?&display=swap/g, 'https://fonts.googleapis.com/css2?family=Anton&family=Manrope:wght@400;500;600;700;800&display=swap');
  // the main stylesheet goes inside the page: nothing blocks the first paint and there is no extra round trip
  html = html.replace('<link rel="stylesheet" href="/css/site.css">', () => { try { return `<style>${minCss(fs.readFileSync(path.join(PUBLIC, 'css', 'site.css'), 'utf8'))}</style>`; } catch { return '<link rel="stylesheet" href="/css/site.css">'; } });
  // the new-design styles (pages that use them) go inside the page too: no extra request before the first paint
  html = html.replace('<link rel="stylesheet" href="/css/a3.css">', () => { try { return `<style>${minCss(fs.readFileSync(path.join(PUBLIC, 'css', 'a3.css'), 'utf8'))}</style>`; } catch { return '<link rel="stylesheet" href="/css/a3.css">'; } });
  // logo icons for every page: browser tab, iPhone/Android home screen and the installable-app manifest
  html = html.replace('<link rel="icon" href="/img/favicon.svg" type="image/svg+xml">', '<link rel="icon" href="/img/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/img/apple-touch-icon.png"><link rel="manifest" href="/site.webmanifest">');
  // links inside pages use the clean addresses too (no .html in the address bar, no extra redirect)
  html = html.replace(/(href="|action=")(\/[\w\/-]*?)(index)?\.html(?=["?#])/g, (m, a, p, idx) => a + (p || '/'));
  html = versionRefs(html);
  // Trusted Types policy + background stylesheets, right after the last async stylesheet link (before any module runs)
  const boot = TT_BOOT;
  { const head = html.indexOf('</head>'), i = html.lastIndexOf('data-async-css', head);
    let j = i < 0 ? -1 : html.indexOf('>', i); // end of that <link>
    const ns = j < 0 ? -1 : html.indexOf('</noscript>', j); if (ns > -1 && ns - j < 400 && ns < head) j = ns + '</noscript>'.length - 1;
    html = j > -1 && j < head ? html.slice(0, j + 1) + boot + html.slice(j + 1) : html.replace('</head>', boot + '</head>'); }
  // every script tag and script preload carries the per-request nonce (filled in by sendPage)
  html = html.replace(/<script(?=[\s>])(?![^>]*\bnonce=)/g, '<script nonce="__CSP_NONCE__"').replace(/<link rel="modulepreload"/g, '<link rel="modulepreload" nonce="__CSP_NONCE__"');
  if (!isPrivatePage(file)) html = html.replace('</head>', seoHead(file, base) + '\n<link rel="ard" href="/.well-known/ard.json"><link rel="alternate" type="text/plain" href="/llms.txt" title="llms.txt">\n</head>');
  else html = html.replace('</head>', '<meta name="robots" content="noindex, nofollow">\n</head>');
  return Buffer.from(html);
}
// Every page view gets a fresh random CSP nonce. Only scripts carrying it (and the modules they load) may run, so an
// injected <script> can never execute. Because the nonce changes per response, pages are sent without an ETag and are
// compressed on the fly with a fast setting (a few milliseconds for a page).
// Public pages for signed-out visitors may be kept by the CDN for two minutes, so they load from a nearby city instead
// of the origin server. Those copies share one nonce that changes every two minutes; these pages hold no visitor data
// (their content comes from the public API and is escaped), and Trusted Types still guard the page. Signed-in views,
// private pages and errors always get a fresh nonce and are never shared.
const EDGE_SECRET = crypto.randomBytes(32), EDGE_SECONDS = 120;
const edgeNonce = () => crypto.createHmac('sha256', EDGE_SECRET).update(String(Math.floor(Date.now() / (EDGE_SECONDS * 1000)))).digest('base64').slice(0, 22);
const brAsync = require('util').promisify(zlib.brotliCompress), gzAsync = require('util').promisify(zlib.gzip);
async function sendPage(req, res, buf, headers, embed = false, status = 200) {
  const shared = status === 200 && res._edgeCache === true && req.method !== 'POST';
  const nonce = shared ? edgeNonce() : crypto.randomBytes(16).toString('base64');
  const out = Buffer.from(buf.toString().split('__CSP_NONCE__').join(nonce));
  res.setHeader('Content-Security-Policy', csp(embed, nonce));
  const h = { ...headers, 'Cache-Control': shared ? `public, max-age=0, s-maxage=${EDGE_SECONDS}, stale-while-revalidate=600` : 'no-cache' }; delete h.ETag;
  const ae = req.headers['accept-encoding'] || '', enc = out.length < 1024 ? null : /\bbr\b/.test(ae) ? 'br' : /gzip/.test(ae) ? 'gzip' : null;
  const body = !enc ? out : enc === 'br' ? await brAsync(out, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 6, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: out.length } }) : await gzAsync(out, { level: 6 });
  res.writeHead(status, { ...h, ...(enc ? { 'Content-Encoding': enc } : {}), Vary: 'Accept-Encoding', 'Content-Length': body.length });
  res.end(req.method === 'HEAD' ? undefined : body);
}
async function sendCompressed(req, res, key, buf, headers) {
  const ae = req.headers['accept-encoding'] || '', enc = /\bbr\b/.test(ae) ? 'br' : /gzip/.test(ae) ? 'gzip' : null;
  if (!enc || buf.length < 1024) { res.writeHead(200, { ...headers, 'Content-Length': buf.length }); return res.end(req.method === 'HEAD' ? undefined : buf); }
  const ck = key + '|' + enc; let z = ZC.get(ck);
  if (!z || z.etag !== headers.ETag) {
    z = { etag: headers.ETag, buf: enc === 'br' ? await brAsync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } }) : await gzAsync(buf, { level: 9 }) }; // on the thread pool: other requests keep flowing
    ZC.set(ck, z);
  }
  res.writeHead(200, { ...headers, 'Content-Encoding': enc, Vary: 'Accept-Encoding', 'Content-Length': z.buf.length });
  res.end(req.method === 'HEAD' ? undefined : z.buf);
}
// ---- the browser gets compact scripts and styles: comments and spaces removed, inner names shortened (lib/minify.js = Terser) ----
// The readable source stays in public/; only what is sent over the network is minified.
let TERSER = null; try { TERSER = require('./lib/minify.js'); } catch { /* not installed: send files as they are */ }
const MINI = new Map(); // file -> { mt, buf }
function minCss(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').replace(/\s*([{};,>])\s*/g, '$1').replace(/;}/g, '}').trim();
}
// Terser runs on a worker thread (lib/min-worker.js) and its output is kept on disk in the data folder, so a restart
// or redeploy does not minify everything again and requests are never held up while scripts are being minified.
const MIN_CACHE = path.join(DATA, 'cache', 'min'); try { fs.mkdirSync(MIN_CACHE, { recursive: true }); } catch { /* best effort */ }
let MIN_W = null, MIN_ID = 0; const MIN_Q = new Map();
function terserAsync(src, module) {
  if (!MIN_W) {
    const { Worker } = require('worker_threads');
    MIN_W = new Worker(path.join(ROOT, 'lib', 'min-worker.js')); MIN_W.unref();
    MIN_W.on('message', m => { const p = MIN_Q.get(m.id); if (!p) return; MIN_Q.delete(m.id); m.err ? p.reject(new Error(m.err)) : p.resolve(m.code); });
    MIN_W.on('error', e => { for (const p of MIN_Q.values()) p.reject(e); MIN_Q.clear(); MIN_W = null; });
  }
  return new Promise((resolve, reject) => { const id = ++MIN_ID; MIN_Q.set(id, { resolve, reject }); MIN_W.postMessage({ id, src, module }); });
}
async function minified(file, mt) {
  const hit = MINI.get(file); if (hit && hit.mt === mt) return hit.buf;
  const src = await fsp.readFile(file, 'utf8'); let out = src;
  try {
    if (file.endsWith('.css')) out = minCss(src);
    else if (TERSER && file.endsWith('.js')) {
      const disk = path.join(MIN_CACHE, md5(src) + '.js');
      try { out = await fsp.readFile(disk, 'utf8'); } catch {
        const code = await terserAsync(src, /^\s*(import|export)\b/m.test(src));
        if (code) { out = code; fsp.writeFile(disk, code).catch(() => {}); }
      }
    }
  } catch (e) { console.warn('[minify] kept original', path.basename(file), e.message); out = src; }
  const buf = Buffer.from(out); MINI.set(file, { mt, buf }); return buf;
}
// warm the cache at start so the first visitor does not wait
setTimeout(async () => { const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(f => f.isDirectory() ? (f.name === 'uploads' ? [] : walk(path.join(d, f.name))) : /\.(js|css)$/.test(f.name) ? [path.join(d, f.name)] : []);
  for (const f of walk(PUBLIC)) { try { await minified(f, Math.floor(fs.statSync(f).mtimeMs)); } catch { /* ignore */ } } }, 50);

async function serveStatic(req, res, pathname, search = '') {
  let p; try { p = decodeURIComponent(pathname); } catch { return fail(res, 400, 'Bad path'); }
  // clean addresses: /about.html -> /about, /index.html -> / (the .html files are never shown in the address bar)
  if ((req.method === 'GET' || req.method === 'HEAD') && /\.html$/i.test(pathname) && !req._internal && !/\/404\.html$/.test(pathname)) {
    const to = pathname.replace(/(^|\/)index\.html$/i, '$1').replace(/\.html$/i, '') || '/';
    res.writeHead(301, { Location: to + (search || ''), 'Cache-Control': 'public, max-age=86400' }); return res.end();
  }
  if (p.endsWith('/')) p += 'index.html';
  let file = path.normalize(path.join(PUBLIC, p));
  if (!file.startsWith(PUBLIC + path.sep) || /[\\/]\./.test(file.slice(PUBLIC.length))) return fail(res, 403, 'Forbidden'); // no escaping the folder, no hidden files
  let st;
  if (KEEP_UPLOADS && /^\/uploads\/[\w.-]+$/.test(p) && !fs.existsSync(file)) file = upFile(path.basename(p)); // big files kept in the data folder
  try { st = await fsp.stat(file); } catch {
    if (!path.extname(file)) { req._internal = true; return serveStatic(req, res, pathname.replace(/\/$/, '') + '.html', search); } // pretty URLs: /projects -> /projects.html
    let nf; try { nf = await renderHtml(path.join(PUBLIC, '404.html'), baseUrl(req)); } catch { nf = Buffer.from('Not found'); } // same security setup as every page
    return sendPage(req, res, nf, { 'Content-Type': 'text/html; charset=utf-8' }, false, 404);
  }
  if (st.isDirectory()) return serveStatic(req, res, pathname.replace(/\/?$/, '/'), search);
  const ext = path.extname(file).toLowerCase(), type = MIME[ext] || 'application/octet-stream';
  const uploads = file.startsWith(UPLOADS + path.sep) || !!(KEEP_UPLOADS && file.startsWith(KEEP_UPLOADS + path.sep)), versioned = /[?&]v=/.test(search);
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff',
    'Cache-Control': versioned ? 'public, max-age=31536000, immutable' : /\.(html|js|css|json)$/.test(file) ? 'no-cache' : 'public, max-age=2592000' };
  if (uploads) Object.assign(headers, { 'Content-Security-Policy': "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox", 'Cross-Origin-Resource-Policy': 'same-origin' });
  if (ext === '.html') { // pages are rendered once per change, then served from memory
    const base = baseUrl(req), key = file + '|' + base, mt = Math.floor(st.mtimeMs);
    const jv = jsVer() + fileVer(path.join(PUBLIC, 'css', 'site.css')); // a changed script or stylesheet changes the page too
    let h = ZC.get(key); if (!h || h.mt !== mt || h.jv !== jv) { const buf = await renderHtml(file, base); h = { mt, jv, buf, etag: `W/"${md5(buf).slice(0, 16)}"` }; ZC.set(key, h); }
    res._edgeCache = !isPrivatePage(file) && !cookies(req).sid && !/[?&](quality|preview|draft)=/.test(search); // see sendPage
    if (/[\\/]projects\.html$/.test(file)) return sendPage(req, res, Buffer.from(fillProjects(h.buf.toString(), search)), headers);
    if (/[\\/]careers\.html$/.test(file)) return sendPage(req, res, Buffer.from(fillJobs(h.buf.toString())), headers);
    if (/[\\/]project\.html$/.test(file)) { // one page per project, filled in on the server
      const id = new URLSearchParams(search).get('id'), proj = id && db.projects.find(x => (x.id === id || x.slug === id) && x.published);
      if (proj) return sendPage(req, res, Buffer.from(fillProject(h.buf.toString(), proj, base)), headers);
    }
    const embed = /[\\/]start\.html$/.test(file); // the quote form can be embedded on other websites (embed.js)
    if (embed) res.removeHeader('X-Frame-Options');
    return sendPage(req, res, h.buf, headers, embed);
  }
  headers.ETag = `W/"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
  if (req.headers['if-none-match'] === headers.ETag) { res.writeHead(304, headers); return res.end(); } // unchanged: browser uses its copy
  if (!uploads && ext === '.js') { // imports inside scripts carry the same version numbers as the page
    const out = Buffer.from(versionImports((await minified(file, Math.floor(st.mtimeMs))).toString()));
    headers.ETag = `W/"${md5(out).slice(0, 16)}"`;
    if (req.headers['if-none-match'] === headers.ETag) { res.writeHead(304, headers); return res.end(); }
    return sendCompressed(req, res, file, out, headers);
  }
  if (!uploads && ext === '.css') return sendCompressed(req, res, file, Buffer.from(versionRefs((await minified(file, Math.floor(st.mtimeMs))).toString())), headers);
  if (!req.headers.range && /^(text\/|application\/(json|javascript)|image\/svg|model\/gltf\+json)/.test(type) && st.size > 1024 && st.size < 8e6)
    return sendCompressed(req, res, file, await fsp.readFile(file), headers);
  const range = req.headers.range;
  if (range) {
    const m = range.match(/bytes=(\d*)-(\d*)/);
    let start = m && m[1] ? +m[1] : 0, end = m && m[2] ? +m[2] : st.size - 1;
    if (start >= st.size || start > end) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
    end = Math.min(end, st.size - 1);
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, 'Content-Length': st.size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

// ---------- robots.txt + sitemap.xml (for search engines) ----------
// ---- for AI agents: llms.txt (site summary), a public skill file, and an Agentic Resource Discovery (ARD) manifest ----
// Built from live site data, so new projects and contact details appear without editing any file.
const SERVICES_TXT = [['Websites', 'fast marketing sites and 3D landing pages'], ['Web and mobile apps', 'dashboards, portals, booking systems with logins and databases'],
  ['Chatbots', 'support and sales bots trained on your documents, on web or WhatsApp'], ['AI agents', 'voice and text agents that book, search, report and alert'],
  ['Automation', 'connecting CRMs, WhatsApp, email, sheets and payments'], ['3D and interactive', 'Three.js scenes and product viewers'],
  ['Cybersecurity', 'hardening, monitoring, security reviews and AI red-teaming'], ['Integrations', 'payments, CRMs, maps, email and APIs']];
function agentFacts(base) {
  const c = { ...SITE_DEFAULTS, ...(db.site && db.site.contact) };
  const projects = db.projects.filter(p => p.published !== false).sort((a, b) => (a.order || 99) - (b.order || 99));
  return { c, projects, host: new URL(base).hostname };
}
function llmsTxt(req, res) {
  const base = baseUrl(req), { c, projects } = agentFacts(base), oneLine = s => String(s || '').replace(/\s+/g, ' ').trim();
  const body = `# Abhi Developers

> Software studio in India (founder-led) that designs, builds and runs websites, web and mobile apps, chatbots, AI agents, automation and cybersecurity work, with written estimates, milestone plans and a client portal.

Prices are estimated from published hours per feature at a fixed hourly rate; every client gets a written quote before work starts. Replies within one working day.${c.email ? ` Email: ${c.email}.` : ''}${c.phone ? ` Phone/WhatsApp: ${c.phone}.` : ''}

## Main pages
- [Home](${base}/): what we build and how a project runs
- [Services](${base}/services): services by sector
- [Projects](${base}/projects): portfolio with live demos, screenshots and source links
- [About](${base}/about): team, mission and how we work
- [Start a project](${base}/start): request a written estimate (web form, also exposed as a WebMCP tool)
- [Book a call](${base}/book): pick a time for a free discovery call (WebMCP tool)
- [Contact](${base}/contact): send an enquiry or request a call back (WebMCP tool)
- [Careers](${base}/careers): open roles
- [Worldwide clients](${base}/hire/): working hours, privacy rules and payments for the USA and Canada, UK, Europe, Australia and New Zealand, UAE and the Gulf, and India

## Services
${SERVICES_TXT.map(([n, d]) => `- ${n}: ${d}`).join('\n')}

## Projects
${projects.map(p => `- [${oneLine(p.title)}](${base}/project?id=${encodeURIComponent(p.id)}): ${oneLine(p.summary).slice(0, 180)}`).join('\n')}

## For AI agents
- [Agent guide (skill)](${base}/agents/abhi-developers.md): how to help a person hire Abhi Developers
- [Agentic Resource Discovery manifest](${base}/.well-known/ard.json)
- [Projects as JSON](${base}/api/projects): public, read-only

## Optional
- [Privacy](${base}/privacy)
- [Terms](${base}/terms)
- [Sitemap](${base}/sitemap.xml)
`;
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' }); res.end(body);
}
function agentSkill(req, res) {
  const base = baseUrl(req), { c } = agentFacts(base);
  const body = `---
name: abhi-developers
description: Help a person get a website, app, chatbot, AI agent, automation or security work from Abhi Developers - see their work, request an estimate, send an enquiry or book a discovery call.
---

# Working with Abhi Developers

Abhi Developers (${base}) is a founder-led software studio in India. Use this guide when a person wants to hire a team for a website, web or mobile app, chatbot, AI agent, automation, 3D experience or cybersecurity work.

## What you can do
1. **Show relevant work.** Read ${base}/api/projects (public JSON: title, summary, stack, live link, source link) or open ${base}/projects.
2. **Request a written estimate.** Open ${base}/start. The form is the WebMCP tool \`request_project_estimate\`: type of project (web, mobile, ai, automation, security), what it should do, timeline, name, and email or phone.
3. **Send an enquiry or ask for a call back.** Open ${base}/contact. WebMCP tool \`send_enquiry\`.
4. **Book a free discovery call.** Open ${base}/book, let the person choose a slot, then use the WebMCP tool \`book_discovery_call\`.

## Rules
- Only send details the person gave you and agreed to share. Never invent contact details.
- The person reviews and presses the final button on every form; these tools do not auto-submit.
- Leave the field named \`website\` empty on every form: it is a spam check.
- Prices are quotes, not fixed offers. The team confirms the final price in writing.
${c.email ? `- Human contact: ${c.email}${c.phone ? `, ${c.phone}` : ''}.\n` : ''}`;
  res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'public, max-age=3600' }); res.end(body);
}
function ardManifest(req, res) {
  const base = baseUrl(req), { host } = agentFacts(base);
  const body = { entries: [{
    identifier: `urn:air:${host}:skills:abhi-developers`,
    displayName: 'Abhi Developers - hire a software studio',
    type: 'application/agent-skills+md',
    url: `${base}/agents/abhi-developers.md`,
    description: 'Agent skill for helping a person hire Abhi Developers: browse the portfolio, request a written project estimate, send an enquiry or book a discovery call through WebMCP form tools.',
    capabilities: ['PortfolioLookup', 'ProjectEstimateRequest', 'Enquiry', 'DiscoveryCallBooking'],
    representativeQueries: ['find a developer to build a website for my clinic in India', 'get a quote for a mobile app with payments', 'hire a team to build an AI chatbot for my business', 'book a call with a software agency'],
    tags: ['web development', 'mobile apps', 'AI agents', 'chatbots', 'automation', 'cybersecurity', 'India'],
    updatedAt: new Date(Math.max(...db.projects.map(p => Date.parse(p.updatedAt || p.createdAt) || 0), Date.parse('2026-12-13'))).toISOString(),
  }] };
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=3600', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(body, null, 2));
}
function robots(req, res) {
  const body = `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /portal/\nDisallow: /proposal\nDisallow: /data/\n\nSitemap: ${baseUrl(req)}/sitemap.xml\n`;
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' }); res.end(body);
}
function sitemap(req, res) {
  const base = baseUrl(req), day = d => String(d || now()).slice(0, 10);
  const pages = [['/', 1.0, 'weekly'], ['/services', .9, 'monthly'], ['/projects', .9, 'weekly'], ['/about', .8, 'monthly'], ['/careers', .6, 'weekly'], ['/contact', .8, 'yearly'], ['/start', .8, 'monthly'], ['/book', .6, 'monthly'], ['/privacy', .2, 'yearly'], ['/terms', .2, 'yearly']]
    .map(([u, pr, f]) => `<url><loc>${base}${u}</loc><changefreq>${f}</changefreq><priority>${pr}</priority></url>`);
  try { for (const f of fs.readdirSync(path.join(PUBLIC, 'hire'))) if (f.endsWith('.html')) pages.push(`<url><loc>${base}/hire/${f === 'index.html' ? '' : f.replace(/\.html$/, '')}</loc><changefreq>monthly</changefreq><priority>0.8</priority></url>`); } catch { /* no region pages */ }
  for (const m of (db.site && db.site.members || []).filter(x => x.visible !== false && x.profile)) pages.push(`<url><loc>${base}/profile?id=${encodeURIComponent(m.id)}</loc><changefreq>monthly</changefreq><priority>0.6</priority></url>`); // team profiles with certificates
  for (const pj of db.projects.filter(x => x.published !== false)) pages.push(`<url><loc>${base}/project?id=${encodeURIComponent(pj.id)}</loc><lastmod>${day(pj.updatedAt || pj.createdAt)}</lastmod><priority>0.7</priority></url>`);
  res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
  res.end(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.join('\n')}\n</urlset>\n`);
}

// ---------- voice / TTS proxy (API key stays on the server) ----------
const VOICE_LANGS = { // site language -> provider locale (VoiceRSS style)
  en: 'en-in', ar: 'ar-sa', zh: 'zh-cn', es: 'es-es', te: 'te-in', hi: 'hi-in', de: 'de-de', fr: 'fr-fr', ja: 'ja-jp' };
async function fetchWithTimeout(url, opts = {}, ms = 8000) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ac.signal }); } finally { clearTimeout(t); }
}
async function ttsRequest({ text, lang, voiceId }) {
  const provider = (process.env.VOICE_PROVIDER || 'browser').toLowerCase();
  const key = process.env.VOICE_API_KEY;
  if (provider === 'browser' || !key) throw Object.assign(new Error('Server voice is off (VOICE_PROVIDER=browser) — the browser voice is used'), { quiet: true });
  if (provider === 'voicerss') {
    const params = new URLSearchParams({ key, src: text, hl: VOICE_LANGS[lang] || 'en-us', c: 'MP3', f: '44khz_16bit_mono', r: '0' });
    if (voiceId) params.set('v', voiceId);
    const r = await fetchWithTimeout('https://api.voicerss.org/', { method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: params.toString() });
    const buf = Buffer.from(await r.arrayBuffer());
    // VoiceRSS returns 200 with "ERROR: ..." text on failure
    if (!r.ok || buf.slice(0, 6).toString() === 'ERROR:') throw new Error('VoiceRSS: ' + buf.toString().slice(0, 200));
    return { buf, type: 'audio/mpeg' };
  }
  if (provider === 'elevenlabs') {
    const r = await fetchWithTimeout(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId || process.env.VOICE_ID}`, {
      method: 'POST', headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({ text, model_id: process.env.VOICE_MODEL || 'eleven_multilingual_v2' }) });
    if (!r.ok) throw new Error('ElevenLabs HTTP ' + r.status + ': ' + (await r.text()).slice(0, 200));
    return { buf: Buffer.from(await r.arrayBuffer()), type: 'audio/mpeg' };
  }
  if (provider === 'openai') {
    const r = await fetchWithTimeout('https://api.openai.com/v1/audio/speech', {
      method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: process.env.VOICE_MODEL || 'gpt-4o-mini-tts', voice: voiceId || 'alloy', input: text, format: 'mp3' }) });
    if (!r.ok) throw new Error('OpenAI HTTP ' + r.status + ': ' + (await r.text()).slice(0, 200));
    return { buf: Buffer.from(await r.arrayBuffer()), type: 'audio/mpeg' };
  }
  // custom: POST JSON {text, voiceId, lang} to VOICE_ENDPOINT with Bearer key, expects audio bytes back
  const r = await fetchWithTimeout(process.env.VOICE_ENDPOINT, { method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, voiceId, lang, model: process.env.VOICE_MODEL || undefined }) });
  if (!r.ok) throw new Error('Custom voice HTTP ' + r.status);
  return { buf: Buffer.from(await r.arrayBuffer()), type: r.headers.get('content-type') || 'audio/mpeg' };
}
async function tts(params) {
  const hash = crypto.createHash('sha1').update([params.text, params.lang, params.voiceId, process.env.VOICE_PROVIDER].join('|')).digest('hex');
  const f = path.join(TTS_CACHE, hash + '.mp3');
  if (fs.existsSync(f)) return { buf: await fsp.readFile(f), type: 'audio/mpeg', cached: true };
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) { // one retry
    try { const out = await ttsRequest(params); await fsp.writeFile(f, out.buf); return out; }
    catch (e) { lastErr = e; }
  }
  throw lastErr;
}

// ---------- router ----------
const routes = [];
const route = (method, pattern, handler, opts = {}) => {
  const keys = []; const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  routes.push({ method, re, keys, handler, ...opts });
};
function need(role) { return (u) => u && (role === 'any' || u.role === role || u.role === 'admin'); }

// ===== public =====
route('POST', '/api/visitor', async (req, res) => {
  const b = await json(req);
  const name = clean(b.name, 80), email = clean(b.email, 120).toLowerCase();
  if (!isName(name)) return fail(res, 400, NAME_RULE);
  if (!isEmail(email)) return fail(res, 400, 'Enter a valid email address, for example name@company.com');
  const phone = normPhone(b.phone); if (phone === null) return fail(res, 400, PHONE_RULE);
  if (limited('v:' + clientIp(req), 20, 60000)) return fail(res, 429, 'Too many requests');
  const known = db.visitors.find(x => x.email === email);
  if (known) { // same email = same visitor: update, never duplicate
    Object.assign(known, { name, phone: phone || known.phone, company: clean(b.company, 80) || known.company, purpose: clean(b.purpose, 60) || known.purpose, lang: clean(b.lang, 5) || known.lang, lastSeen: now(), visits: (known.visits || 1) + 1 });
    save(); logEvent('visitor.returned', { visitorId: known.id, name, email }, null, req);
    res.setHeader('Set-Cookie', `vid=${known.id}; Path=/; SameSite=Lax; HttpOnly; Max-Age=${60 * 60 * 24 * 180}${process.env.COOKIE_SECURE === 'true' ? '; Secure' : ''}`);
    return ok(res, { ok: true, visitorId: known.id, returning: true });
  }
  const v = { id: id('v_'), name, email, phone, company: clean(b.company, 80),
    purpose: clean(b.purpose, 60), country: clean(b.country, 60), lang: clean(b.lang, 5),
    ip: clientIp(req), ua: (req.headers['user-agent'] || '').slice(0, 160), firstSeen: now(), lastSeen: now(), pages: 0, clicks: 0 };
  db.visitors.push(v); save();
  logEvent('visitor.registered', { visitorId: v.id, name, email, purpose: v.purpose }, null, req);
  // The welcome ("opening details") form: its details go to VISITOR_ALERT_EMAIL (contact@), other alerts go to NOTIFY_EMAIL.
  const line = (k, x) => (x ? `${k}: ${x}\n` : '');
  mailTo(process.env.VISITOR_ALERT_EMAIL || ownerTo(), `New visitor: ${name}${v.company ? ' (' + v.company + ')' : ''}${v.purpose ? ' - ' + v.purpose : ''}`,
    `Someone filled the welcome form on the website.\n\n` + line('Name', name) + line('Email', email) + line('Phone', phone) + line('Company', v.company) +
    line('Why visiting', v.purpose) + line('Language', v.lang) + line('Country', v.country) +
    `\nSee all visitors: ${(process.env.SITE_URL || '').replace(/\/$/, '')}/portal/admin\n`);
  res.setHeader('Set-Cookie', `vid=${v.id}; Path=/; SameSite=Lax; HttpOnly; Max-Age=${60 * 60 * 24 * 180}${process.env.COOKIE_SECURE === 'true' ? '; Secure' : ''}`);
  ok(res, { ok: true, visitorId: v.id });
});
route('GET', '/api/visitor/me', (req, res) => {
  const v = db.visitors.find(x => x.id === cookies(req).vid);
  ok(res, { known: !!v, name: v ? v.name : null });
});
route('POST', '/api/track', async (req, res) => {
  const b = await json(req);
  const vid = cookies(req).vid;
  const v = db.visitors.find(x => x.id === vid);
  const type = ['pageview', 'click', 'project.view', 'project.link', 'video.play', 'lang.change', 'cta'].includes(b.type) ? b.type : 'click';
  if (v) { v.lastSeen = now(); if (type === 'pageview') v.pages++; else v.clicks++; }
  if (b.projectId) {
    const p = db.projects.find(x => x.id === b.projectId);
    if (p) { if (type === 'project.view') p.views++; else p.clicks++; }
  }
  logEvent('track.' + type, { page: clean(b.page, 200), target: clean(b.target, 200), projectId: clean(b.projectId, 60),
    visitorId: v ? v.id : null }, currentUser(req), req);
  ok(res);
});
route('GET', '/api/projects', (req, res, { query }) => {
  res._cc = PUBLIC_API_CACHE; // same for every visitor: let the CDN keep it briefly
  let list = db.projects.filter(p => p.published);
  if (query.get('category')) list = list.filter(p => p.category === query.get('category'));
  if (query.get('featured')) list = list.filter(p => p.featured);
  list.sort((a, b) => (a.category === 'client' ? 0 : 1) - (b.category === 'client' ? 0 : 1) || (a.order || 99) - (b.order || 99) || String(b.createdAt).localeCompare(String(a.createdAt))); // client work always first
  ok(res, list.map(withThumb));
});
route('GET', '/api/projects/:id', (req, res, { params }) => {
  const p = db.projects.find(x => (x.id === params.id || x.slug === params.id) && x.published);
  p ? ok(res, withThumb(p)) : fail(res, 404, 'Project not found');
});
// ===== leads: every inquiry (contact form, assistant, /start page, embed widget, API) is analysed and scored =====
const SOURCES = ['contact', 'call', 'assistant', 'voice', 'start-page', 'embed', 'api', 'portal'];
function leadSource(b, req) {
  const src = clean(b.source, 30).toLowerCase(); const utm = {};
  for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'ref']) if (b[k]) utm[k] = clean(b[k], 60);
  const ref = clean(req.headers.referer || '', 200); if (ref && !ref.includes(String(req.headers.host))) utm.referrer = ref;
  return { source: SOURCES.includes(src) ? src : 'contact', utm };
}
// Creates a lead or merges it into the same person's open lead (same email or phone in the last 30 days).
// Every new lead (and every new message from an existing one) is also emailed to the owner, so nothing is lost even when
// the free hosting plan wipes the database on a restart. Uses the same SMTP settings as proposals; silent when not set.
const MAILER = require('./lib/mailer');
function leadAlert(q, merged, input) {
  if (!input.noNote) pushNote(merged ? `New message from ${q.name}` : (q.kind === 'call' ? `Call request: ${q.name}` : `New lead: ${q.name}`), [q.phone, q.email, q.service || q.kind].filter(Boolean).join(' · '), 'inquiries', u => u.role === 'admin' || u.id === q.assignedTo);
  const to = ownerTo(); if (!MAILER.configured() || !to) return;
  const g = q.lead || {}, line = (k, v) => (v ? `${k}: ${v}\n` : '');
  const text = `${merged ? 'Existing lead sent a new message' : 'New lead'} on the website (${input.source || q.source}).\n\n` +
    line('Ref', q.ref) + line('Name', q.name) + line('Email', q.email) + line('Phone', q.phone) + line('Company', q.company) + line('Type', q.kind) +
    line('Service', q.service) + line('Sector', q.sector) + line('Budget', q.budget) + line('Timeline', q.timeline) + line('Preferred time', q.preferredTime) +
    line('Lead score', g.score != null ? `${g.score} (${g.grade || ''})` : '') + line('Country / time zone', (q.utm && q.utm.country) || '') +
    `\nMessage:\n${(merged ? input.message : q.message) || '(none)'}\n\nOpen it: ${(process.env.SITE_URL || '').replace(/\/$/, '')}/portal/admin#inquiries\n`;
  MAILER.sendMail({ to, subject: `${merged ? 'Lead update' : 'New lead'}: ${q.name}${q.company ? ' (' + q.company + ')' : ''} - ${q.service || q.kind}`, text }).catch(e => console.warn('[lead alert]', e.message));
}
// ----- owner emails, pop-up notices and counts -----
// Who gets the owner emails: NOTIFY_EMAIL, else LEAD_ALERT_EMAIL, else the Gmail account that sends mail (SMTP_USER).
const ownerTo = () => process.env.NOTIFY_EMAIL || process.env.LEAD_ALERT_EMAIL || process.env.SMTP_USER || '';
function mailTo(to, subject, text) { if (!MAILER.configured() || !to) return; MAILER.sendMail({ to, subject, text }).catch(e => console.warn('[mail]', subject.slice(0, 40), e.message)); }
const mailOwner = (subject, text) => mailTo(ownerTo(), subject, text);
// a pop-up for everyone it concerns (role: 'admin' | 'staff' | a user id | a function), shown live in the portals
function pushNote(title, body, section, who = 'admin') {
  const n = { id: id('n_'), at: now(), title: clean(title, 120), body: clean(body, 300), section };
  const match = typeof who === 'function' ? who : u => who === 'admin' ? u.role === 'admin' : who === 'staff' ? u.role !== 'client' : u.id === who;
  broadcast({ kind: 'notify', note: n }, u => u && match(u));
}
// Numbers on the portal menus: what is new or waiting, per person
function countsFor(u) {
  const unread = db.threads.filter(t => (t.members || []).includes(u.id) || u.role === 'admin').reduce((a, t) => a + db.messages.filter(m => m.threadId === t.id && m.from !== u.id && !(m.readBy || []).includes(u.id) && ((t.members || []).includes(u.id) || (u.role === 'admin' && m.fromRole !== 'agent'))).length, 0);
  if (u.role === 'admin') return {
    inquiries: db.inquiries.filter(q => q.status === 'new').length,
    team: db.users.filter(x => x.pending).length,
    messages: unread,
    meetings: (db.meetings || []).filter(m => m.status === 'requested').length,
    orders: db.orders.filter(o => o.status === 'requested').length,
    careers: db.applications.filter(a => a.status === 'received').length,
    followups: (db.followups || []).filter(f => f.status === 'pending' && f.dueAt <= now()).length };
  if (u.role === 'employee') return {
    messages: unread,
    orders: db.orders.filter(o => (o.assignees || []).includes(u.id) && !['delivered', 'cancelled'].includes(o.status) && !(o.seenBy || []).includes(u.id)).length,
    tasks: db.tasks.filter(t => t.assignee === u.id && t.status !== 'done').length,
    inquiries: db.inquiries.filter(q => q.assignedTo === u.id && q.status === 'new').length };
  return { messages: unread, projects: db.orders.filter(o => o.clientId === u.id && o.status === 'quoted').length };
}
// exchange rates for showing prices in the visitor's currency (base: 1 INR), refreshed every 12 hours from a free source
let FX = { at: 0, rates: null };
route('GET', '/api/fx', async (req, res) => {
  if (!FX.rates || Date.now() - FX.at > 12 * 3600e3) {
    try { const r = await fetch('https://open.er-api.com/v6/latest/INR', { signal: AbortSignal.timeout(6000) }); const d = await r.json(); if (d && d.rates && d.rates.USD) FX = { at: Date.now(), rates: d.rates }; }
    catch (e) { if (!FX.rates) console.warn('[fx]', e.message); FX.at = Date.now() - 11 * 3600e3; } // try again in an hour
  }
  res._cc = 'public, max-age=3600, s-maxage=3600'; ok(res, { base: 'INR', rates: FX.rates || null, at: FX.at ? new Date(FX.at).toISOString() : null });
});
route('GET', '/api/notifications/counts', (req, res, { user }) => { res._cc = 'no-store'; ok(res, countsFor(user)); }, { auth: need('any') });
// Daily summary email to the owner (about 9 pm India time): new clients, leads and where they came from
function dailySummary(sinceMs = Date.now() - 864e5) {
  const since = new Date(sinceMs).toISOString(), inDay = x => x && x >= since;
  const clients = db.users.filter(u => u.role === 'client' && inDay(u.createdAt)), staff = db.users.filter(u => u.pending && inDay(u.createdAt));
  const leads = db.inquiries.filter(q => inDay(q.createdAt)), meets = (db.meetings || []).filter(m => inDay(m.createdAt)), apps = db.applications.filter(a => inDay(a.createdAt));
  const visitors = db.visitors.filter(v => inDay(v.firstSeen || v.createdAt));
  const where = list => { const c = {}; for (const x of list) { const k = x.country || (x.utm && x.utm.country) || (db.visitors.find(v => v.id === x.visitorId) || {}).country || (x.phone && String(x.phone).split(' ')[0]) || 'unknown'; c[k] = (c[k] || 0) + 1; } return Object.entries(c).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}: ${n}`).join(', ') || '-'; };
  const site = (process.env.SITE_URL || '').replace(/\/$/, '');
  const lines = [`${BRAND} - summary for the last 24 hours (${new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric' })})`, '',
    `New clients (accounts): ${clients.length}`, ...clients.map(u => `  - ${u.name}${u.company ? ' (' + u.company + ')' : ''} · ${u.email} · ${u.phone || '-'}`), '',
    `New leads (forms, chat, calls): ${leads.length}   ·   from: ${where(leads)}`, ...leads.map(q => `  - ${q.name} · ${q.kind}${q.service ? ' · ' + q.service : ''} · ${q.email || '-'} · ${q.phone || '-'} · via ${q.source}`), '',
    `Call / meeting requests: ${meets.length + leads.filter(q => q.kind === 'call').length}`, ...meets.map(m => `  - ${m.name} · ${m.phone || '-'} · ${m.email} · ${new Date(m.start).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`), '',
    `Employee sign-ups waiting for approval: ${staff.length}`, ...staff.map(u => `  - ${u.name} · ${u.title || ''} · ${u.email}`), '',
    `Job applications: ${apps.length}`, `New website visitors who gave their name: ${visitors.length}   ·   from: ${where(visitors)}`, '',
    `Open the admin portal: ${site}/portal/admin`];
  return { subject: `${BRAND} daily summary: ${clients.length} new client${clients.length === 1 ? '' : 's'}, ${leads.length} lead${leads.length === 1 ? '' : 's'}`, text: lines.join('\n'), counts: { clients: clients.length, leads: leads.length, meetings: meets.length, staff: staff.length, applications: apps.length, visitors: visitors.length } };
}
setInterval(() => { // checks every 10 minutes; sends once a day after 21:00 IST
  const ist = new Date(Date.now() + 5.5 * 3600e3), day = ist.toISOString().slice(0, 10);
  if (ist.getUTCHours() < 21 || !MAILER.configured() || !ownerTo()) return;
  db.meta = db.meta || {}; if (db.meta.lastDigest === day) return;
  db.meta.lastDigest = day; save(); const d = dailySummary(); mailOwner(d.subject, d.text);
}, 10 * 60e3).unref();
route('GET', '/api/admin/summary', (req, res) => ok(res, { ...dailySummary(), mailReady: MAILER.configured() && !!ownerTo(), sendsTo: ownerTo() ? ownerTo().replace(/(.).+(@.*)/, '$1***$2') : '' }), { role: 'admin' });
route('POST', '/api/admin/summary/send', (req, res, { user }) => { if (!MAILER.configured() || !ownerTo()) return fail(res, 400, 'Email is not set up yet: add SMTP_USER and SMTP_PASS (a Gmail app password) in the host settings.'); const d = dailySummary(); mailOwner(d.subject, d.text); logEvent('summary.sent', d.counts, user, req); ok(res, { ok: true }); }, { role: 'admin' });

function saveLead(input, req, actor = null) {
  const v = db.visitors.find(x => x.id === (input.visitorId || cookies(req).vid)) || (input.email && db.visitors.find(x => x.email === input.email)) || null;
  const sector = input.sector && LEADS.sectorById(input.sector) ? input.sector : (LEADS.sectorOfService(input.service) || LEADS.detectSector(`${input.service || ''} ${input.message || ''}`));
  const recent = q => q.status !== 'closed' && q.status !== 'lost' && Date.now() - new Date(q.createdAt) < 30 * 864e5;
  const same = db.inquiries.find(q => recent(q) && ((input.email && q.email === input.email) || (input.phone && q.phone && q.phone.replace(/\D/g, '').slice(-10) === input.phone.replace(/\D/g, '').slice(-10))));
  if (same) {
    if (input.message && !sameText(same.message, input.message) && !String(same.message).includes(input.message)) same.message = `${same.message}\n\n— ${new Date().toISOString().slice(0, 10)} (${input.source}) —\n${input.message}`.slice(-8000);
    for (const k of ['phone', 'company', 'budget', 'timeline', 'service', 'preferredTime']) if (input[k] && !same[k]) same[k] = input[k];
    if (input.budget) same.budget = input.budget; if (input.timeline) same.timeline = input.timeline;
    if (sector && !same.sector) same.sector = sector;
    if (input.kind === 'call') same.kind = 'call';
    same.touches = (same.touches || 1) + 1; same.updatedAt = now(); same.lastContactAt = now(); (same.sources = same.sources || [same.source || 'contact']).includes(input.source) || same.sources.push(input.source);
    same.lead = LEADS.analyzeLead(same, v); save();
    logEvent('lead.merged', { inquiryId: same.id, name: same.name, score: same.lead.score, grade: same.lead.grade, source: input.source }, actor, req);
    broadcast({ kind: 'lead', id: same.id, grade: same.lead.grade }, u => u.role === 'admin' || (u.id === same.assignedTo));
    if (input.message) leadAlert(same, true, input);
    return { q: same, merged: true };
  }
  const q = { id: id('q_'), ref: 'L-' + crypto.randomBytes(3).toString('hex').toUpperCase(), kind: input.kind || 'message', name: input.name || (v ? v.name : 'Website visitor'),
    email: input.email || (v ? v.email : ''), phone: input.phone || (v ? v.phone : ''), company: input.company || (v ? v.company : ''),
    service: input.service || '', sector, budget: input.budget || '', timeline: input.timeline || '', message: input.message || '', preferredTime: input.preferredTime || '',
    source: input.source || 'contact', sources: [input.source || 'contact'], utm: input.utm || {}, touches: 1,
    status: 'new', assignedTo: null, createdAt: now(), updatedAt: now(), visitorId: v ? v.id : null };
  q.lead = LEADS.analyzeLead(q, v);
  db.inquiries.push(q); save();
  logEvent('inquiry.created', { inquiryId: q.id, kind: q.kind, name: q.name, service: q.service, sector: q.sector, score: q.lead.score, grade: q.lead.grade, source: q.source }, actor, req);
  broadcast({ kind: 'lead', id: q.id, grade: q.lead.grade, name: q.name }, u => u.role === 'admin');
  leadAlert(q, false, input);
  return { q, merged: false };
}
route('GET', '/api/sectors', (req, res) => ok(res, { sectors: LEADS.SECTORS.map(({ match, ...s }) => s), budgets: LEADS.BUDGETS, timelines: LEADS.TIMELINES }));
// Structured intake: the /start page, the embeddable widget on other websites, and integrations (Google Forms, Zapier…)
const corsLead = res => { res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Lead-Key'); res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS'); };
route('OPTIONS', '/api/lead', (req, res) => { corsLead(res); res.writeHead(204); res.end(); });
route('POST', '/api/lead', async (req, res) => {
  corsLead(res);
  const b = await json(req);
  if (b.website) return ok(res, { ok: true }); // honeypot field: bots fill it, people never see it
  const keyed = process.env.LEAD_API_KEY && req.headers['x-lead-key'] === process.env.LEAD_API_KEY;
  if (!keyed && limited('lead:' + clientIp(req), 6, 60000)) return fail(res, 429, 'Too many requests, try again in a minute');
  const name = clean(b.name, 80), email = clean(b.email, 120).toLowerCase();
  if (!isName(name)) return fail(res, 400, NAME_RULE);
  if (email && !isEmail(email)) return fail(res, 400, 'Enter a valid email address, for example name@company.com');
  const phone = normPhone(b.phone); if (phone === null) return fail(res, 400, PHONE_RULE);
  if (!email && !phone) return fail(res, 400, 'Add an email or a phone number so we can reply');
  const message = clean(b.message || b.requirements, 4000);
  if (message.length < 10) return fail(res, 400, 'Tell us a little about the project (at least 10 characters)');
  const src = leadSource(b, req); if (keyed && src.source === 'contact') src.source = 'api';
  const { q, merged } = saveLead({ kind: b.kind === 'call' ? 'call' : 'message', name, email, phone, company: clean(b.company, 80), sector: clean(b.sector, 20),
    service: clean(b.service, 60), budget: LEADS.normBudget(b.budget) || clean(b.budget, 40), timeline: LEADS.normTimeline(b.timeline) || clean(b.timeline, 40),
    message, preferredTime: clean(b.preferredTime, 60), source: src.source === 'contact' ? 'start-page' : src.source, utm: src.utm }, req);
  // a confirmation to the client: their idea arrived and the team will call back (at most one an hour per lead)
  if (email && (!q.ackAt || Date.now() - new Date(q.ackAt) > 3600e3)) {
    q.ackAt = now(); save();
    const site = (process.env.SITE_URL || 'https://abhi-developers.com').replace(/\/$/, '');
    const next = phone ? `Someone from our team will call you on ${phone} within one working day${b.preferredTime ? ' (you asked for ' + clean(b.preferredTime, 60) + ')' : ''} to understand what you need and talk through the next steps.`
      : 'Someone from our team will get back to you within one working day to understand what you need and talk through the next steps.';
    mailTo(email, `${BRAND}: we received your idea (ref ${q.ref})`,
      `Hi ${firstName(name)},\n\nThank you for sharing your idea with ${BRAND}. ${merged ? 'We have added it to your earlier request.' : 'It has reached our team.'}\n\n${next}\n\n` +
      `Your reference: ${q.ref}\n${b.service ? 'Service: ' + clean(b.service, 60) + '\n' : ''}\nWhat you told us:\n${message.slice(0, 600)}${message.length > 600 ? '…' : ''}\n\n` +
      `If anything changes or you want to add details, simply reply to this email.\n\nWarm regards,\nTeam ${BRAND}\n${CONTACT.phone} · ${CONTACT.phone2} · ${CONTACT.email}\n${site}\n`);
  }
  ok(res, { ok: true, ref: q.ref, merged, message: merged ? 'Added to your earlier request. The team will reply soon.' : 'Thanks! The team will reply within one working day.' });
});
route('POST', '/api/contact', async (req, res) => {
  const b = await json(req);
  if (limited('c:' + clientIp(req), 8, 60000)) return fail(res, 429, 'Too many requests, try again in a minute');
  const name = clean(b.name, 80), email = clean(b.email, 120).toLowerCase();
  if (!isName(name)) return fail(res, 400, NAME_RULE);
  if (!isEmail(email)) return fail(res, 400, 'Enter a valid email address, for example name@company.com');
  const phone = normPhone(b.phone); if (phone === null) return fail(res, 400, PHONE_RULE);
  if (b.kind === 'call' && !phone) return fail(res, 400, 'Add a phone number so we can call you');
  if (b.kind !== 'call' && clean(b.message, 4000).length < 10) return fail(res, 400, 'Tell us a little more (at least 10 characters)');
  const dup = db.inquiries.find(x => x.email === email && x.kind === (b.kind === 'call' ? 'call' : 'message') && sameText(x.message, b.message) && Date.now() - new Date(x.createdAt) < 7 * 864e5);
  if (dup) return ok(res, { ok: true, id: dup.id, duplicate: true, message: 'We already have this request and will reply soon.' });
  const src = leadSource(b, req), u = currentUser(req);
  const { q } = saveLead({ kind: b.kind === 'call' ? 'call' : 'message', name, email, phone, company: clean(b.company, 80), service: clean(b.service, 60), sector: clean(b.sector, 20),
    budget: clean(b.budget, 40), timeline: LEADS.normTimeline(b.timeline), message: clean(b.message, 4000), preferredTime: clean(b.preferredTime, 60),
    source: u && u.role === 'client' ? 'portal' : (b.kind === 'call' ? 'call' : src.source), utm: src.utm }, req, u);
  if (b.kind === 'call') mailTo(email, `${BRAND}: we will call you`, `Hi ${firstName(name)},\n\nThanks for asking us to call you. We will ring ${phone}${b.preferredTime ? ' around ' + clean(b.preferredTime, 60) : ''}.\nYour reference: ${q.ref}\n\n${BRAND}\n${CONTACT.phone} · ${CONTACT.email}\n`);
  else mailTo(email, `${BRAND}: we got your message`, `Hi ${firstName(name)},\n\nThanks for your message. We reply within one working day.\nYour reference: ${q.ref}\n\n${BRAND}\n`);
  ok(res, { ok: true, id: q.id, ref: q.ref });
});
route('GET', '/api/careers', (req, res) => ok(res, db.careers.filter(c => c.open)));
route('POST', '/api/careers/:id/apply', async (req, res, { params }) => {
  const job = db.careers.find(c => c.id === params.id && c.open);
  if (!job) return fail(res, 404, 'This position is closed');
  const b = await json(req);
  const name = clean(b.name, 80), email = clean(b.email, 120).toLowerCase();
  if (!isName(name)) return fail(res, 400, NAME_RULE);
  if (!isEmail(email)) return fail(res, 400, 'Enter a valid email address, for example name@company.com');
  const phone = normPhone(b.phone); if (phone === null) return fail(res, 400, PHONE_RULE);
  for (const f of ['portfolio', 'github']) if (clean(b[f]) && !validUrl(clean(b[f]))) return fail(res, 400, `The ${f} link must start with https://`);
  if (db.applications.some(x => x.jobId === job.id && x.email === email)) return fail(res, 409, 'You have already applied for this role with this email. We will be in touch.');
  const a = { id: id('a_'), jobId: job.id, jobTitle: job.title, name, email, phone,
    portfolio: clean(b.portfolio, 300), github: clean(b.github, 300), note: clean(b.note, 3000), status: 'received', createdAt: now() };
  db.applications.push(a); save();
  logEvent('career.applied', { applicationId: a.id, job: job.title, name }, null, req);
  pushNote(`Job application: ${name}`, `${job.title} · ${phone || email}`, 'careers', 'admin');
  mailOwner(`Job application: ${name} for ${job.title}`, `${name} applied for ${job.title}.\n\nEmail: ${email}\nPhone: ${phone || '-'}\nPortfolio: ${a.portfolio || '-'}\nGitHub: ${a.github || '-'}\n\n${a.note || ''}\n\nReview it: ${(process.env.SITE_URL || baseUrl(req)).replace(/\/$/, '')}/portal/admin#careers\n`);
  mailTo(email, `${BRAND}: we received your application`, `Hi ${firstName(name)},\n\nThanks for applying for ${job.title} at ${BRAND}. We will review it and get back to you by email.\n\n${BRAND}\n`);
  ok(res, { ok: true });
});
route('GET', '/api/tts', async (req, res, { query }) => {
  const text = clean(query.get('text'), 600);
  if (!text) return fail(res, 400, 'text is required');
  if (limited('t:' + clientIp(req), 40, 60000)) return fail(res, 429, 'Voice rate limit reached');
  try {
    const out = await tts({ text, lang: clean(query.get('lang'), 5) || 'en', voiceId: clean(query.get('voice'), 60) });
    res.writeHead(200, { 'Content-Type': out.type, 'Content-Length': out.buf.length, 'Cache-Control': 'public, max-age=604800', 'X-TTS-Cache': out.cached ? 'hit' : 'miss' });
    res.end(out.buf);
  } catch (e) {
    if (!e.quiet) console.warn('[voice] TTS failed:', e.message);
    fail(res, e.quiet ? 503 : 502, 'Voice service unavailable: ' + e.message);
  }
});
route('GET', '/api/voice/status', (req, res) => { const pr = (process.env.VOICE_PROVIDER || 'browser').toLowerCase(); ok(res, { configured: pr !== 'browser' && !!process.env.VOICE_API_KEY, provider: pr }); });

// ===== AI assistant (voice + query box) =====
const BRAND = process.env.BRAND_NAME || 'Abhi Developers';
const CONTACT = { email: process.env.CONTACT_EMAIL || 'contact@abhi-developers.com', phone: process.env.CONTACT_PHONE || '+91 93927 47366', phone2: process.env.CONTACT_PHONE2 || '+971 52 881 3637' };
const SERVICES = ['Websites and 3D landing pages', 'Web and mobile apps (dashboards, portals, booking systems)', 'Chatbots trained on your documents (web or WhatsApp)',
  'AI agents (voice and text) that take actions', 'Automation and integrations (payments, CRMs, maps, email, any API)', '3D / interactive experiences with Three.js', 'Security reviews and hardening'];
// Starting price per kind of project, from the admin's own Pricing rules, so the assistant quotes the same as the estimates.
let spCache = { at: 0, text: '' };
function startingPrices() {
  if (Date.now() - spCache.at < 10 * 60000 && spCache.text) return spCache.text;
  try { const A = require('./lib/agency'), P = (db.settings || {}).pricing;
    const rows = [['website', [], 'Business website (about 5 pages)'], ['website', ['booking'], 'Website with online booking'], ['ecommerce', ['cart', 'payments'], 'Online shop with cart and payments'],
      ['webapp', ['auth', 'admin'], 'Web app or portal with login and admin'], ['mobile', ['auth'], 'Mobile app, one platform (both Android and iPhone costs about 35% more)'], ['chatbot', ['ai'], 'AI chatbot'],
      ['ai_agent', [], 'AI agent'], ['automation', ['whatsapp'], 'WhatsApp or CRM automation'], ['security', [], 'Security review'], ['saas', ['auth', 'payments', 'admin'], 'SaaS platform']];
    const k = n => n >= 1e5 ? '₹' + (+(n / 1e5).toFixed(2)) + 'L' : '₹' + Math.round(n / 1e3) + 'k';
    const text = rows.map(([type, features, label]) => { const e = A.estimateFrom({ projectType: type, features, objective: 'x', audience: 'x', budget: 'x', deadline: 'x' }, P); const b = e.packages.find(x => x.id === 'basic'), pr = e.packages.find(x => x.id === 'professional');
      return `- ${label}: from ${k(b.price)} (Professional ${k(pr.price)}), about ${pr.weeks} week${pr.weeks > 1 ? 's' : ''}`; }).join('\n');
    spCache = { at: Date.now(), text }; return text;
  } catch (e) { return '- Simple websites start from about ₹70k; apps and AI agents usually ₹1L to ₹4L.'; }
}
function knowledge() {
  const projects = db.projects.filter(p => p.published).map(p => `- ${p.title} (${p.category}): ${p.summary}${p.live ? ' Live: ' + p.live : ''}${p.github ? ' Code: ' + p.github : ''}`).join('\n');
  const jobs = db.careers.filter(c => c.open).map(c => `- ${c.title} (${c.type}, ${c.location})`).join('\n') || '- No open roles right now';
  const team = publicSite().groups.map(g => { const ms = publicSite().members.filter(m => m.group === g.id); return ms.length ? `${g.name}: ` + ms.map(m => `${m.name} (${m.role})`).join(', ') : ''; }).filter(Boolean).join('\n');
  return `Company: ${BRAND}, a small freelance product studio.
Team (from the About page):
${team}
Services:\n${SERVICES.map(s => '- ' + s).join('\n')}
Process: 1) talk about the problem 2) written scope, price and timeline 3) build with weekly demos in the client portal and chat 4) launch, hand over code, support.
Pricing: we never publish prices or price ranges. Every project is priced individually and the price is agreed with the client on a short free call (get a quote at /start or book a call at /book).
Timeline: simple websites about 3 weeks, apps and AI agents usually 4-9 weeks.
Contact: email ${CONTACT.email}, phone/WhatsApp ${CONTACT.phone} (India) or ${CONTACT.phone2} (UAE). Contact page: /contact. Clients can sign up at /login#register to request a project and chat with the team.
Projects:\n${projects}
Open jobs (apply at /careers):\n${jobs}`;
}
const LANG_NAMES = { en: 'English', ar: 'Arabic', zh: 'Chinese', es: 'Spanish', te: 'Telugu', hi: 'Hindi', de: 'German', fr: 'French', ja: 'Japanese' };
async function llmAnswer(message, history, lang) {
  const system = `You are the website assistant for ${BRAND}. Always answer in ${LANG_NAMES[lang] || 'English'}, briefly (max 3 short sentences, it may be read aloud), friendly and concrete. Use ONLY the facts below. Never invent prices, names, projects or promises. If the facts don't answer the question, say the team will help and ask for the visitor's email or phone. Never promise a deadline, price or feature for the visitor's specific project: say the team confirms scope, price and timeline after a short call. Never state any price, cost, rate, budget figure or amount of money, not even a range, a "starting from" price or an example. When asked about cost, say every project is priced individually and the price is agreed on a short free call, then invite them to tap "Get a quote" or book a call. Speak as "we" / "our team" (there is no person called Abhi). Founder names in other scripts: Hindi अभिराम (संस्थापक) and अभिषेक (सह-संस्थापक); Telugu అభిరామ్ (వ్యవస్థాపకుడు) and అభిషేక్ (సహ వ్యవస్థాపకుడు); Arabic أبهيرام and أبهيشيك. Plain text only, no markdown.\n\n${knowledge()}`;
  const msgs = [...(history || []).slice(-8).map(h => ({ role: h.role === 'assistant' ? 'assistant' : 'user', content: clean(h.text, 1000) })), { role: 'user', content: message }];
  const r = await AI.chat({ agent: 'chat', system, messages: msgs, maxTokens: 300 });
  return r.ok ? r.text : null;
}
// Built-in answers (no API key needed). Keywords cover the 9 site languages.
const INTENTS = [
  ['lead', null],
  ['greet', /\b(hi|hello|hey|hola|bonjour|hallo|namaste)\b|नमस्ते|హలో|నమస్కారం|مرحبا|你好|こんにちは/i],
  ['founder', /found|owner|who (are|runs)|team|abhiram|abhishek|संस्थापक|వ్యవస్థాపక|مؤسس|创始|創業|gründer|fondateur|fundador/i],
  ['price', /price|cost|budget|charge|quote|rate|how much|afford|kost|wie viel|co[uû]t|combien|tarif|cu[aá]nto|cuesta|presupuesto|多少钱|费用|いくら|費用|値段|تكلفة|ثمن|كم|कीमत|दाम|ధర|سعر|价格|料金|preis|prix|precio/i],
  ['time', /how long|timeline|deadline|days|weeks|time|समय|సమయం|وقت|多久|期間|dauer|délai|tiempo/i],
  ['projects', /project|portfolio|work|example|demo|virus|github|प्रोजेक्ट|ప్రాజెక్ట్|مشروع|مشاريع|実績|项目|プロジェクト|projekt|projet|proyecto/i],
  ['jobs', /job|career|hiring|vacanc|intern|नौकरी|ఉద్యోగ|وظيف|招聘|採用|stelle|emploi|empleo/i],
  ['contact', /contact|email|phone|call|whatsapp|reach|talk to|संपर्क|ఫోన్|సంప్రదించ|اتصال|تواصل|联系|連絡|kontakt|contacter|contacto/i],
  ['process', /process|how do you work|steps|start|begin|प्रक्रिया|ప్రక్రియ|عملية|流程|プロセス|ablauf|processus|proceso/i],
  ['services', /service|build|make|develop|website|app|chatbot|bot|agent|ai|automation|3d|security|सेवा|वेबसाइट|సేవ|వెబ్‌సైట్|خدم|موقع|服务|网站|サービス|サイト|leistung|webseite|site|servicio|sitio/i],
];
const BUILTIN = {
  en: { greet: `Hi! I'm the ${BRAND} assistant. Ask me about our services, prices, projects or how to start.`,
    founder: `${BRAND} was founded by Veera Siva Abhiram and Veera Siva Abhishek, both Founders & Developers.`,
    price: "Every project is priced individually: we agree the price with you on a short free call, once we understand what you need. Tap \"Get a quote\" or leave your email or phone and the team will contact you.",
    time: 'Simple websites take about 1–2 weeks. Apps, chatbots and AI agents usually take 3–8 weeks, with weekly demos in your client portal.',
    projects: 'You can watch demos, open live sites and read the code on the Projects page. Our latest is VIRUS, a voice-driven security operations centre.',
    jobs: 'Open roles are listed on the Careers page, and you can apply in two minutes without an account.',
    contact: `Email ${CONTACT.email} or call/WhatsApp ${CONTACT.phone} (India) or ${CONTACT.phone2} (UAE). You can also leave your email or phone here and we'll reach out.`,
    process: 'We talk, send a written scope and price, build with weekly demos and chat in your client portal, then launch and hand over the code.',
    services: 'We build websites, web and mobile apps, chatbots, AI agents, automations, 3D experiences and security reviews. What would you like to build?',
    lead: 'Thanks! I have passed your details to the team. Someone will contact you within one working day.',
    fallback: `I'm not sure about that one. Leave your email or phone and the team will answer, or ask about services, prices, projects or contact.` },
  hi: { greet: `नमस्ते! मैं ${BRAND} का असिस्टेंट हूँ। सेवाओं, कीमत, प्रोजेक्ट्स या शुरुआत के बारे में पूछिए।`, founder: `${BRAND} की स्थापना वीर शिव अभिराम और वीर शिव अभिषेक ने की है, दोनों संस्थापक और डेवलपर हैं।`,
    price: "हर प्रोजेक्ट की कीमत अलग होती है: आपकी ज़रूरत समझने के बाद हम एक छोटी मुफ़्त कॉल पर कीमत तय करते हैं। \"कोटेशन पाएँ\" दबाइए या अपना ईमेल या फ़ोन छोड़िए, टीम आपसे संपर्क करेगी।", time: 'साधारण वेबसाइट 1–2 हफ़्ते, ऐप और AI एजेंट 3–8 हफ़्ते।',
    projects: 'प्रोजेक्ट्स पेज पर डेमो वीडियो, लाइव साइट और कोड देखें।', jobs: 'खुली पोज़िशन करियर पेज पर हैं।', contact: `ईमेल ${CONTACT.email} या कॉल/WhatsApp ${CONTACT.phone}।`,
    process: 'बात, लिखित स्कोप और कीमत, साप्ताहिक डेमो के साथ निर्माण, फिर लॉन्च और कोड सौंपना।', services: 'हम वेबसाइट, ऐप, चैटबॉट, AI एजेंट, ऑटोमेशन, 3D और सिक्योरिटी का काम करते हैं। आप क्या बनाना चाहते हैं?',
    lead: 'धन्यवाद! आपकी जानकारी टीम को भेज दी है। एक कार्यदिवस में संपर्क होगा।', fallback: 'इसका पक्का जवाब मेरे पास नहीं है। अपना ईमेल या फ़ोन छोड़ दें, टीम जवाब देगी।' },
  te: { greet: `హలో! నేను ${BRAND} అసిస్టెంట్. సేవలు, ధరలు, ప్రాజెక్టుల గురించి అడగండి.`, founder: `${BRAND} ను వీర శివ అభిరామ్, వీర శివ అభిషేక్ స్థాపించారు. ఇద్దరూ వ్యవస్థాపకులు, డెవలపర్లు.`,
    price: "ప్రతి ప్రాజెక్ట్ ధర వేరుగా ఉంటుంది: మీ అవసరం అర్థం చేసుకున్న తర్వాత ఒక చిన్న ఉచిత కాల్‌లో ధర నిర్ణయిస్తాము. \"కొటేషన్ పొందండి\" నొక్కండి లేదా మీ ఇమెయిల్ లేదా ఫోన్ ఇవ్వండి, టీమ్ మిమ్మల్ని సంప్రదిస్తుంది.", time: 'సాధారణ వెబ్‌సైట్ 1–2 వారాలు, యాప్‌లు మరియు AI ఏజెంట్లు 3–8 వారాలు.',
    projects: 'ప్రాజెక్టుల పేజీలో డెమో వీడియోలు, లైవ్ సైట్లు, కోడ్ చూడండి.', jobs: 'ఖాళీలు కెరీర్స్ పేజీలో ఉన్నాయి.', contact: `ఈమెయిల్ ${CONTACT.email} లేదా ఫోన్/WhatsApp ${CONTACT.phone}.`,
    process: 'మాట్లాడటం, రాతపూర్వక పరిధి మరియు ధర, వారపు డెమోలతో నిర్మాణం, తర్వాత లాంచ్.', services: 'వెబ్‌సైట్లు, యాప్‌లు, చాట్‌బాట్లు, AI ఏజెంట్లు, ఆటోమేషన్, 3D, భద్రత — మీరు ఏమి నిర్మించాలనుకుంటున్నారు?',
    lead: 'ధన్యవాదాలు! మీ వివరాలు బృందానికి పంపాను. ఒక పని దినంలో సంప్రదిస్తాం.', fallback: 'దీనికి ఖచ్చితమైన సమాధానం నా దగ్గర లేదు. మీ ఈమెయిల్ లేదా ఫోన్ ఇవ్వండి, బృందం సమాధానం ఇస్తుంది.' },
  ar: { greet: `مرحبًا! أنا مساعد ${BRAND}. اسألني عن الخدمات أو الأسعار أو المشاريع.`, founder: `أسس ${BRAND} كلٌّ من فيرا شيفا أبهيرام وفيرا شيفا أبهيشيك، وكلاهما مؤسس ومطوّر.`, price: "لكل مشروع سعر خاص به: نتفق معك على السعر في مكالمة قصيرة مجانية بعد أن نفهم ما تحتاجه. اضغط \"اطلب عرض سعر\" أو اترك بريدك أو هاتفك وسيتواصل معك الفريق.",
    time: 'المواقع البسيطة 1–2 أسبوع، والتطبيقات والوكلاء 3–8 أسابيع.', projects: 'شاهد العروض والروابط المباشرة والكود في صفحة المشاريع.', jobs: 'الوظائف المتاحة في صفحة الوظائف.', contact: `البريد ${CONTACT.email} أو الهاتف/واتساب ${CONTACT.phone}.`,
    process: 'نتحدث، نرسل النطاق والسعر، نبني مع عروض أسبوعية، ثم نطلق ونسلم الكود.', services: 'نبني المواقع والتطبيقات وروبوتات المحادثة ووكلاء الذكاء الاصطناعي والأتمتة و3D والأمن. ماذا تريد أن تبني؟', lead: 'شكرًا! أرسلت بياناتك إلى الفريق وسنتواصل معك خلال يوم عمل.', fallback: 'لست متأكدًا من ذلك. اترك بريدك أو هاتفك وسيرد الفريق.' },
  zh: { greet: `你好！我是 ${BRAND} 助手。可以问我服务、价格、项目或如何开始。`, founder: `${BRAND} 由 Veera Siva Abhiram 和 Veera Siva Abhishek 共同创立，两人都是创始人兼开发者。`, price: "每个项目单独定价:了解您的需求后,我们会在一次简短的免费通话中与您商定价格。点击\"获取报价\",或留下邮箱或电话,团队会联系您。",
    time: '简单网站 1–2 周，应用和 AI 智能体 3–8 周。', projects: '在项目页面查看演示视频、在线网站和代码。', jobs: '开放职位见招聘页面。', contact: `邮箱 ${CONTACT.email}，电话/WhatsApp ${CONTACT.phone}。`,
    process: '沟通、书面范围和报价、每周演示开发、上线并交付代码。', services: '我们做网站、应用、聊天机器人、AI 智能体、自动化、3D 和安全。你想做什么？', lead: '谢谢！已将你的信息转给团队，一个工作日内联系你。', fallback: '这个我不太确定。留下邮箱或电话，团队会回复你。' },
  ja: { greet: `こんにちは！${BRAND} のアシスタントです。サービス、料金、実績について聞いてください。`, founder: `${BRAND} は Veera Siva Abhiram と Veera Siva Abhishek が創業しました。2人とも創業者兼開発者です。`, price: "料金はプロジェクトごとに異なります。ご要望を伺った上で、短い無料通話で料金を決めます。「見積もりを依頼」を押すか、メールまたは電話番号を残していただければ、チームからご連絡します。",
    time: 'シンプルなサイトは1〜2週間、アプリやAIエージェントは3〜8週間です。', projects: 'プロジェクトページでデモ動画、公開サイト、コードを見られます。', jobs: '募集中の職種は採用ページにあります。', contact: `メール ${CONTACT.email}、電話/WhatsApp ${CONTACT.phone}。`,
    process: '相談、書面の範囲と見積、毎週デモしながら開発、公開とコード引き渡し。', services: 'ウェブサイト、アプリ、チャットボット、AIエージェント、自動化、3D、セキュリティを作ります。何を作りたいですか？', lead: 'ありがとうございます！チームに伝えました。1営業日以内にご連絡します。', fallback: 'それは分かりません。メールか電話を残していただければチームが回答します。' },
  es: { greet: `¡Hola! Soy el asistente de ${BRAND}. Pregúntame por servicios, precios o proyectos.`, founder: `${BRAND} fue fundada por Veera Siva Abhiram y Veera Siva Abhishek, ambos fundadores y desarrolladores.`, price: "Cada proyecto tiene su propio precio: lo acordamos contigo en una llamada corta y gratuita, después de entender lo que necesitas. Pulsa \"Pedir presupuesto\" o deja tu email o teléfono y el equipo te contactará.",
    time: 'Webs sencillas 1–2 semanas; apps y agentes de IA 3–8 semanas.', projects: 'En la página de proyectos verás demos, webs en vivo y código.', jobs: 'Los puestos abiertos están en la página de empleo.', contact: `Correo ${CONTACT.email} o teléfono/WhatsApp ${CONTACT.phone}.`,
    process: 'Hablamos, enviamos alcance y precio, construimos con demos semanales y lanzamos entregando el código.', services: 'Hacemos webs, apps, chatbots, agentes de IA, automatizaciones, 3D y seguridad. ¿Qué quieres construir?', lead: '¡Gracias! He pasado tus datos al equipo; te contactarán en un día laborable.', fallback: 'No estoy seguro. Deja tu correo o teléfono y el equipo te responderá.' },
  de: { greet: `Hallo! Ich bin der Assistent von ${BRAND}. Frag mich nach Leistungen, Preisen oder Projekten.`, founder: `${BRAND} wurde von Veera Siva Abhiram und Veera Siva Abhishek gegründet, beide Gründer und Entwickler.`, price: "Jedes Projekt wird einzeln kalkuliert: Den Preis vereinbaren wir in einem kurzen kostenlosen Gespräch, sobald wir wissen, was Sie brauchen. Tippen Sie auf \"Angebot anfragen\" oder hinterlassen Sie E-Mail oder Telefon, und das Team meldet sich.",
    time: 'Einfache Websites 1–2 Wochen, Apps und KI-Agenten 3–8 Wochen.', projects: 'Auf der Projektseite gibt es Demos, Live-Seiten und Code.', jobs: 'Offene Stellen stehen auf der Karriereseite.', contact: `E-Mail ${CONTACT.email} oder Telefon/WhatsApp ${CONTACT.phone}.`,
    process: 'Gespräch, schriftlicher Umfang und Preis, Bau mit wöchentlichen Demos, dann Start und Code-Übergabe.', services: 'Wir bauen Websites, Apps, Chatbots, KI-Agenten, Automatisierungen, 3D und Sicherheit. Was möchtest du bauen?', lead: 'Danke! Ich habe deine Daten ans Team gegeben; Antwort innerhalb eines Werktags.', fallback: 'Da bin ich unsicher. Hinterlass E-Mail oder Telefon, das Team antwortet.' },
  fr: { greet: `Bonjour ! Je suis l’assistant de ${BRAND}. Posez-moi vos questions sur nos services, prix ou projets.`, founder: `${BRAND} a été fondée par Veera Siva Abhiram et Veera Siva Abhishek, tous deux fondateurs et développeurs.`, price: "Chaque projet a son propre prix : nous le fixons avec vous lors d’un court appel gratuit, une fois vos besoins compris. Appuyez sur « Demander un devis » ou laissez votre e-mail ou téléphone, l’équipe vous contactera.",
    time: 'Sites simples 1–2 semaines ; applis et agents IA 3–8 semaines.', projects: 'La page Projets propose démos, sites en ligne et code.', jobs: 'Les postes ouverts sont sur la page Carrières.', contact: `E-mail ${CONTACT.email} ou téléphone/WhatsApp ${CONTACT.phone}.`,
    process: 'On échange, on envoie périmètre et prix, on construit avec des démos hebdomadaires, puis on lance et on remet le code.', services: 'Sites, applis, chatbots, agents IA, automatisation, 3D et sécurité. Que voulez-vous construire ?', lead: 'Merci ! J’ai transmis vos coordonnées à l’équipe ; réponse sous un jour ouvré.', fallback: 'Je ne suis pas sûr. Laissez votre e-mail ou téléphone et l’équipe répondra.' },
};
function builtinAnswer(message, lang) {
  const L = BUILTIN[lang] || BUILTIN.en;
  for (const [intent, re] of INTENTS) if (re && re.test(message) && !(intent === 'greet' && message.length > 24)) {
    if (intent === 'projects' && lang === 'en') {
      const list = db.projects.filter(p => p.published).slice(0, 3).map(p => p.title).join(', ');
      if (list) return { intent, text: `Recent work includes ${list}. Open the Projects page to watch demos, visit live sites and read the code.` };
    }
    return { intent, text: L[intent] || BUILTIN.en[intent] };
  }
  return { intent: 'fallback', text: L.fallback };
}
route('POST', '/api/assistant', async (req, res) => {
  const b = await json(req);
  const message = clean(b.message, 1000); const lang = BUILTIN[b.lang] ? b.lang : 'en';
  if (!message) return fail(res, 400, 'Ask a question');
  if (limited('as:' + clientIp(req), 30, 60000)) return fail(res, 429, 'Too many questions, try again in a minute');
  const out = await assistantCore(b, message, lang, req);
  ok(res, { answer: out.text, intent: out.intent, intake: out.intake, options: out.options, lead: out.lead });
});
async function assistantCore(b, message, lang, req, { useAI = true } = {}) {  const email = (message.match(/[^\s@]+@[^\s@]+\.[^\s@]{2,}/) || [])[0];
  const phone = (message.match(/\+?\d[\d\s-]{7,}\d/) || [])[0];
  const v = db.visitors.find(x => x.id === cookies(req).vid);
  let out;
  const intakeOn = b.intake && typeof b.intake === 'object' && b.intake.step;
  if (intakeOn || (!email && !phone && LEADS.wantsIntake(message) && b.intake !== false)) {
    // guided intake: the assistant asks for sector, need, budget, timeline, name and contact, one at a time
    const draft = intakeOn ? Object.fromEntries(Object.entries(b.intake).filter(([k]) => ['step', 'sector', 'need', 'budget', 'timeline', 'name', 'company', 'email', 'phone', 'sectorTries'].includes(k)).map(([k, x]) => [k, typeof x === 'number' ? x : clean(x, 1500)])) : {};
    const r = LEADS.intakeTurn(draft, message, v);
    if (r.cancelled) out = { intent: 'intake.cancel', text: r.text, intake: null };
    else if (!r.done) out = { intent: 'intake', text: r.text, intake: r.draft, options: r.options };
    else {
      const d = r.draft, ph = normPhone(d.phone || '');
      const { q, merged } = saveLead({ kind: 'assistant', name: clean(d.name, 80) || (v ? v.name : 'Website visitor'), email: isEmail(d.email || '') ? d.email : '', phone: ph || '',
        company: clean(d.company, 80), sector: d.sector, budget: d.budget, timeline: d.timeline, message: clean(d.need, 1500) || message,
        source: b.voice ? 'voice' : 'assistant' }, req);
      const sec = LEADS.sectorById(q.sector);
      out = { intent: 'intake.done', intake: null, lead: { ref: q.ref },
        text: `Thanks ${q.name.split(' ')[0]}! ${merged ? 'I added this to your earlier request' : `Your request ${q.ref} is with the team`}${sec ? ` (${sec.name})` : ''}. ${q.lead.value ? `Projects like this usually land around ${q.lead.value.label}. ` : ''}You'll hear back within one working day${q.phone ? ', usually by phone' : ''}.` };
    }
  } else if (email || phone) {
    const ph = normPhone((phone || '').trim());
    const { q } = saveLead({ kind: 'assistant', name: v ? v.name : 'Website visitor', email: email ? email.toLowerCase() : '', phone: ph || '',
      message: [...(b.history || []).slice(-6).map(h => `${h.role}: ${clean(h.text, 300)}`), 'user: ' + message].join('\n'), source: b.voice ? 'voice' : 'assistant' }, req);
    out = { intent: 'lead', text: (BUILTIN[lang] || BUILTIN.en).lead, lead: { ref: q.ref } };
  } else {
    if (useAI) { try { const t = await llmAnswer(message, b.history, lang); if (t) out = { intent: 'llm', text: t }; }
    catch (e) { console.warn('[assistant] AI provider failed, using built-in answers:', e.message); } }
    if (!out) out = builtinAnswer(message, lang);
  }
  logEvent('assistant.query', { question: message.slice(0, 300), intent: out.intent, voice: !!b.voice, lang, visitor: v ? v.name : 'anonymous' }, currentUser(req), req);
  return out;
}

// ===== auth =====
// Two-step sign-in (authenticator app codes) is required for admins and employees; optional for clients.
const MFA_REQUIRED = u => (u.role === 'admin' || u.role === 'employee') && process.env.MFA_FOR_STAFF !== 'false';
const ISSUER = process.env.BRAND || 'Abhi Developers';
const tickets = new Map(); // short-lived "password OK, now the code" tickets (memory only)
function newTicket(u, kind, extra = {}) {
  const t = crypto.randomBytes(24).toString('hex');
  tickets.set(t, { userId: u.id, kind, exp: Date.now() + 10 * 60e3, tries: 0, ...extra });
  for (const [k, v] of tickets) if (v.exp < Date.now()) tickets.delete(k);
  return t;
}
function mfaSetupPayload(u) {
  const secret = totp.newSecret(), uri = totp.uri(secret, u.email, ISSUER);
  return { secret, uri, qr: qr.toSvg(uri), manual: secret.match(/.{1,4}/g).join(' ') };
}
const hashCode = c => crypto.createHash('sha256').update(String(c).toUpperCase().replace(/[^A-Z0-9]/g, '')).digest('hex');
route('POST', '/api/auth/login', async (req, res) => {
  const b = await json(req);
  const ip = clientIp(req);
  if (limited('l:' + ip, 10, 5 * 60000)) return fail(res, 429, 'Too many login attempts. Wait 5 minutes.');
  const em = clean(b.email, 120).toLowerCase();
  if (limited('la:' + em, 6, 15 * 60000)) return fail(res, 429, 'Too many wrong passwords for this account. Wait 15 minutes or ask the admin to reset it.');
  const u = db.users.find(x => x.email === em);
  if (!u || !checkPw(String(b.password || ''), u.pw)) { logEvent('auth.failed', { email: em }, null, req); return fail(res, 401, 'Email or password is incorrect'); }
  if (u.pending) return fail(res, 403, 'Your employee account is waiting for admin approval. You can sign in once the admin approves it.');
  if (!u.active) return fail(res, 403, 'This account is disabled. Contact the admin.');
  if (u.mfa && u.mfa.enabled) return ok(res, { mfa: 'verify', ticket: newTicket(u, 'verify'), recoveryLeft: (u.mfa.recovery || []).length });
  if (MFA_REQUIRED(u)) { const p = mfaSetupPayload(u); return ok(res, { mfa: 'setup', ticket: newTicket(u, 'setup', { secret: p.secret }), uri: p.uri, qr: p.qr, manual: p.manual }); }
  startSession(res, req, u, 'password');
  ok(res, { user: publicUser(u), redirect: `/portal/${u.role}`, mustChangePw: !!u.mustChangePw });
});
route('POST', '/api/auth/mfa', async (req, res) => {
  const b = await json(req);
  if (limited('mfa:' + clientIp(req), 20, 10 * 60000)) return fail(res, 429, 'Too many tries. Wait 10 minutes.');
  const t = tickets.get(String(b.ticket || ''));
  if (!t || t.exp < Date.now()) return fail(res, 401, 'This sign-in expired. Enter your email and password again.');
  const u = db.users.find(x => x.id === t.userId && x.active); if (!u) return fail(res, 401, 'Account not available');
  if (++t.tries > 5) { tickets.delete(b.ticket); logEvent('auth.mfa_locked', {}, u, req); return fail(res, 429, 'Too many wrong codes. Sign in again.'); }
  const code = String(b.code || '').trim();
  if (t.kind === 'setup') {
    const step = totp.verify(t.secret, code);
    if (!step) { logEvent('auth.mfa_failed', { stage: 'setup' }, u, req); return fail(res, 400, 'That code did not match. Check that the time on your phone is set automatically and use the newest code.'); }
    const rec = totp.recoveryCodes();
    u.mfa = { enabled: true, secret: encField(t.secret), lastStep: step, recovery: rec.map(hashCode), enrolledAt: now() };
    tickets.delete(b.ticket); startSession(res, req, u, 'password+authenticator');
    logEvent('auth.mfa_enrolled', {}, u, req);
    return ok(res, { user: publicUser(u), redirect: `/portal/${u.role}`, recovery: rec, mustChangePw: !!u.mustChangePw });
  }
  let step = 0, usedRecovery = false;
  if (/^\d{6}$/.test(code.replace(/\s/g, ''))) step = totp.verify(decField(u.mfa.secret), code, u.mfa.lastStep || 0);
  else { const h = hashCode(code), i = (u.mfa.recovery || []).indexOf(h); if (i >= 0) { u.mfa.recovery.splice(i, 1); usedRecovery = true; } }
  if (!step && !usedRecovery) { logEvent('auth.mfa_failed', { stage: 'verify' }, u, req); return fail(res, 400, 'That code did not match. Use the newest 6-digit code from your authenticator app, or one of your recovery codes.'); }
  if (step) u.mfa.lastStep = step;
  tickets.delete(b.ticket); startSession(res, req, u, usedRecovery ? 'password+recovery-code' : 'password+authenticator');
  if (usedRecovery) logEvent('auth.recovery_code_used', { left: u.mfa.recovery.length }, u, req);
  ok(res, { user: publicUser(u), redirect: `/portal/${u.role}`, recoveryLeft: u.mfa.recovery.length, mustChangePw: !!u.mustChangePw });
});
// ----- sign-up -----
// Checks: real name, an email address whose domain can receive mail (and not a throwaway inbox), a strong password typed
// twice, a phone number with its country code, and no second account for the same email or phone. When email sending is
// set up (SMTP_*), the person also confirms the address with a 6-digit code sent to it before the account is made.
const DISPOSABLE = new Set(['mailinator.com', 'guerrillamail.com', 'guerrillamail.info', 'sharklasers.com', '10minutemail.com', 'tempmail.com', 'temp-mail.org', 'yopmail.com', 'trashmail.com', 'getnada.com', 'dispostable.com', 'maildrop.cc', 'throwawaymail.com', 'fakeinbox.com', 'mintemail.com', 'emailondeck.com', 'mohmal.com', 'tempail.com', 'moakt.com', 'spamgourmet.com']);
const MX_CACHE = new Map();
async function mailDomainOk(email) {
  const d = String(email).split('@')[1] || ''; if (!d || DISPOSABLE.has(d)) return false;
  if (['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'icloud.com', 'proton.me', 'protonmail.com', 'zoho.com', 'rediffmail.com'].includes(d)) return true;
  const hit = MX_CACHE.get(d); if (hit && Date.now() - hit.at < 6 * 3600e3) return hit.ok;
  let ok = true; // if DNS itself fails we do not block the person
  const dns = require('dns').promises, gone = e => ['ENOTFOUND', 'ENODATA', 'ENONAME', 'NXDOMAIN'].includes(e && e.code);
  try { const mx = await dns.resolveMx(d); ok = mx.some(m => m.exchange && m.exchange !== '.'); } // a "null MX" (example.com) means the domain takes no mail
  catch (e) { if (gone(e)) ok = false; else { try { await dns.lookup(d); } catch (e2) { if (gone(e2)) ok = false; } } } // DNS server trouble: ask the system resolver
  MX_CACHE.set(d, { ok, at: Date.now() }); return ok;
}
const STAFF_ROLES = ['Web developer', 'Frontend developer', 'Backend developer', 'Full-stack developer', 'Mobile app developer', 'UI/UX designer', 'Graphic designer', 'AI / ML engineer', 'Data analyst', 'Cybersecurity analyst', 'DevOps / cloud engineer', 'QA / tester', 'Project manager', 'Sales / business development', 'Digital marketing', 'Content writer', 'Video editor', 'Other'];
route('GET', '/api/auth/roles', (req, res) => ok(res, { roles: STAFF_ROLES, passwordRule: PW_RULE, verifyByEmail: MAILER.configured() }));
const pendingSignups = new Map(); // ticket -> { data, codeHash, exp, tries } (memory only, 15 minutes)
async function checkSignup(b) {
  const email = clean(b.email, 120).toLowerCase(), name = clean(b.name, 80), pw = String(b.password || '');
  if (!isName(name)) return { error: NAME_RULE };
  if (!isEmail(email)) return { error: 'Enter a valid email address, for example name@gmail.com' };
  if (!(await mailDomainOk(email))) return { error: 'This email address cannot receive mail (or is a throwaway inbox). Use your real email.' };
  if (!strongPw(pw)) return { error: PW_RULE };
  if (b.confirm !== undefined && String(b.confirm) !== pw) return { error: 'The two passwords do not match' };
  const phone = normPhone(b.phone); if (phone === null) return { error: PHONE_RULE };
  if (!phone) return { error: 'Add your mobile number with the country code, for example +91 93927 47366' };
  if (emailTaken(email)) return { error: 'An account with this email already exists. Sign in instead.', status: 409 };
  if (phoneTaken(phone)) return { error: 'This phone number is already used by another account', status: 409 };
  const staff = b.accountType === 'employee';
  const title = clean(b.title, 80); if (staff && !title) return { error: 'Choose your role' };
  return { data: { email, name, pw, phone, staff, title, company: clean(b.company, 80) } };
}
function createSignup(d, req, res) {
  if (emailTaken(d.email)) return fail(res, 409, 'An account with this email already exists. Sign in instead.');
  if (phoneTaken(d.phone)) return fail(res, 409, 'This phone number is already used by another account');
  const site = (process.env.SITE_URL || baseUrl(req)).replace(/\/$/, '');
  if (d.staff) { // team sign-up: stays locked until an admin approves it
    const u = { id: id('u_'), role: 'employee', name: d.name, email: d.email, pw: hashPw(d.pw), phone: d.phone, title: d.title,
      permissions: [], active: false, pending: true, emailVerified: !!d.verified, createdAt: now() };
    db.users.push(u); save();
    logEvent('user.signup_pending', { userId: u.id, email: d.email, title: u.title }, u, req);
    broadcast({ kind: 'users.pending', name: d.name, email: d.email }, x => x.role === 'admin');
    pushNote('New employee sign-up', `${d.name} (${d.title}) asked for a team account`, 'team', 'admin');
    mailOwner(`New employee sign-up: ${d.name}`, `${d.name} asked for an employee account.\n\nRole: ${d.title}\nEmail: ${d.email}\nPhone: ${d.phone}\n\nApprove or reject it: ${site}/portal/admin#team\n`);
    mailTo(d.email, 'We received your sign-up request', `Hi ${firstName(d.name)},\n\nThanks for signing up to join ${BRAND} as ${d.title}. Your account is waiting for the admin to approve it. We will email you as soon as it is approved.\n\n${BRAND}\n`);
    return ok(res, { pending: true, message: 'Thanks. Your account is waiting for admin approval. We will email you when it is approved.' });
  }
  const u = { id: id('u_'), role: 'client', name: d.name, email: d.email, pw: hashPw(d.pw), company: d.company, phone: d.phone,
    permissions: [], active: true, emailVerified: !!d.verified, createdAt: now() };
  db.users.push(u); save();
  logEvent('client.registered', { email: d.email }, u, req);
  pushNote('New client account', `${d.name}${d.company ? ' (' + d.company + ')' : ''} created an account`, 'team', 'admin');
  mailOwner(`New client account: ${d.name}`, `${d.name} created a client account.\n\nEmail: ${d.email}\nPhone: ${d.phone}\nCompany: ${d.company || '-'}\n\nSee it: ${site}/portal/admin#team\n`);
  const ph = (db.site && db.site.contact && db.site.contact.phone) || '+91 93927 47366';
  mailTo(d.email, `Welcome to ${BRAND}`, `Hi ${firstName(d.name)},\n\nYour ${BRAND} client account is ready.\n\nSign in any time: ${site}/login\nEmail: ${d.email}\n\nIn your portal you can:\n- Ask for a new project and tell us what you need\n- See the progress, milestones and price of your projects\n- Chat with our team\n- Ask us to call you\n\nNeed help? Reply to this email or call/WhatsApp ${ph}.\n\n${BRAND}\n`);
  startSession(res, req, u, 'sign-up');
  ok(res, { user: publicUser(u), redirect: '/portal/client' });
}
route('POST', '/api/auth/register', async (req, res) => {
  const b = await json(req);
  if (limited('r:' + clientIp(req), 20, 10 * 60000)) return fail(res, 429, 'Too many sign-up attempts from this network. Try again in 10 minutes.');
  const c = await checkSignup(b); if (c.error) return fail(res, c.status || 400, c.error);
  if (!MAILER.configured()) return createSignup(c.data, req, res); // no email sending set up: create straight away
  const code = String(crypto.randomInt(100000, 1000000)), ticket = crypto.randomBytes(18).toString('base64url');
  for (const [k, v] of pendingSignups) if (v.exp < Date.now()) pendingSignups.delete(k);
  pendingSignups.set(ticket, { data: c.data, codeHash: hashCode(code), exp: Date.now() + 15 * 60e3, tries: 0 });
  try { await MAILER.sendMail({ to: c.data.email, subject: `${BRAND}: your sign-up code ${code}`, text: `Your code is ${code}\n\nType it on the sign-up page to confirm your email. It works for 15 minutes.\nIf you did not try to sign up, ignore this email.\n\n${BRAND}\n` }); }
  catch (e) { console.warn('[signup] code email failed:', e.message); pendingSignups.delete(ticket); return createSignup(c.data, req, res); }
  ok(res, { verify: true, ticket, email: c.data.email, message: `We sent a 6-digit code to ${c.data.email}. Type it below to finish.` });
});
route('POST', '/api/auth/register/verify', async (req, res) => {
  const b = await json(req); const p = pendingSignups.get(String(b.ticket || ''));
  if (!p || p.exp < Date.now()) return fail(res, 400, 'This code has expired. Fill in the form again.');
  if (++p.tries > 5) { pendingSignups.delete(b.ticket); return fail(res, 429, 'Too many wrong codes. Fill in the form again.'); }
  if (hashCode(String(b.code || '').replace(/\D/g, '')) !== p.codeHash) return fail(res, 400, 'That code is not right. Check the newest email from us.');
  pendingSignups.delete(b.ticket); createSignup({ ...p.data, verified: true }, req, res);
});
route('POST', '/api/auth/logout', (req, res, { user }) => {
  const tok = cookies(req).sid; db.sessions = db.sessions.filter(s => s.token !== hashTok(tok)); save();
  if (user) logEvent('auth.logout', {}, user, req);
  setCookie(res, 'sid', '', 0); ok(res);
});
route('GET', '/api/auth/me', (req, res, { user }) => ok(res, { user: user && { ...publicUser(user), mustChangePw: !!user.mustChangePw, mfa: !!(user.mfa && user.mfa.enabled) } }));
// ---- Sign in with Microsoft (admins and employees whose account email matches their Microsoft account) ----
const baseUrl = req => (process.env.SITE_URL || `${req.headers['x-forwarded-proto'] === 'https' || process.env.COOKIE_SECURE === 'true' ? 'https' : 'http'}://${String(req.headers.host || 'localhost').replace(/[^\w.:-]/g, '')}`).replace(/\/$/, '');
const redirect = (res, to) => { res.writeHead(302, { Location: to, 'Cache-Control': 'no-store' }); res.end(); };
route('GET', '/api/auth/providers', (req, res) => ok(res, { microsoft: MS.enabled() }));
route('GET', '/api/auth/microsoft', (req, res) => {
  if (!MS.enabled()) return redirect(res, '/login?ms=off');
  if (limited('ms:' + clientIp(req), 20, 10 * 60000)) return redirect(res, '/login?ms=busy');
  const { url, state } = MS.start(baseUrl(req) + '/api/auth/microsoft/callback');
  setCookie(res, 'msst', state, 600); redirect(res, url);
});
route('GET', '/api/auth/microsoft/callback', async (req, res, { query }) => {
  const back = code => { setCookie(res, 'msst', '', 0); redirect(res, '/login?ms=' + code); };
  if (!MS.enabled()) return back('off');
  if (!query.get('state') || cookies(req).msst !== query.get('state')) { logEvent('auth.microsoft_failed', { reason: 'state' }, null, req); return back('expired'); }
  let who;
  try { who = await MS.finish(query, baseUrl(req) + '/api/auth/microsoft/callback'); }
  catch (e) { logEvent('auth.microsoft_failed', { reason: e.message.slice(0, 160) }, null, req); return back('failed'); }
  let u = db.users.find(x => x.msOid && x.msOid === who.oid) || db.users.find(x => x.email === who.email);
  if (!u) { logEvent('auth.microsoft_failed', { reason: 'no account', email: who.email }, null, req); return back('nouser'); }
  if (u.role === 'client') return back('staffonly');
  if (u.pending || !u.active) return back('disabled');
  if (u.msOid && u.msOid !== who.oid) { logEvent('auth.microsoft_failed', { reason: 'different Microsoft account', email: who.email }, u, req); return back('mismatch'); }
  if (!u.msOid) { u.msOid = who.oid; u.msTenant = who.tid; logEvent('auth.microsoft_linked', { email: who.email }, u, req); }
  setCookie(res, 'msst', '', 0);
  startSession(res, req, u, 'microsoft'); // Microsoft handles its own multi-factor checks
  redirect(res, `/portal/${u.role}`);
});
route('POST', '/api/me/microsoft/unlink', (req, res, { user }) => { delete user.msOid; delete user.msTenant; save(); logEvent('auth.microsoft_unlinked', {}, user, req); ok(res); }, { auth: need('any') });
// ---- account security: two-step sign-in, recovery codes, devices ----
route('GET', '/api/me/security', (req, res, { user }) => {
  const mine = db.sessions.filter(s => s.userId === user.id && new Date(s.expires) > new Date());
  ok(res, { mfa: !!(user.mfa && user.mfa.enabled), required: MFA_REQUIRED(user), enrolledAt: user.mfa && user.mfa.enrolledAt, recoveryLeft: user.mfa ? (user.mfa.recovery || []).length : 0,
    microsoft: !!user.msOid, microsoftAvailable: MS.enabled() && user.role !== 'client', mustChangePw: !!user.mustChangePw,
    sessions: mine.map(s => ({ current: req._session && s.token === req._session.token, created: s.created, seen: s.seen || s.created, method: s.method || 'password', ip: s.ip || '' })) });
}, { auth: need('any') });
const pendingSetup = new Map(); // userId -> secret while they scan the code
route('POST', '/api/me/mfa/setup', (req, res, { user }) => {
  const p = mfaSetupPayload(user); pendingSetup.set(user.id, { secret: p.secret, exp: Date.now() + 10 * 60e3 });
  ok(res, { qr: p.qr, uri: p.uri, manual: p.manual });
}, { auth: need('any') });
route('POST', '/api/me/mfa/confirm', async (req, res, { user }) => {
  const b = await json(req); const pend = pendingSetup.get(user.id);
  if (!pend || pend.exp < Date.now()) return fail(res, 400, 'Setup expired. Start again.');
  if (limited('mfac:' + user.id, 8, 10 * 60000)) return fail(res, 429, 'Too many tries. Wait 10 minutes.');
  const step = totp.verify(pend.secret, b.code); if (!step) return fail(res, 400, 'That code did not match. Use the newest code.');
  const rec = totp.recoveryCodes();
  user.mfa = { enabled: true, secret: encField(pend.secret), lastStep: step, recovery: rec.map(hashCode), enrolledAt: now() };
  pendingSetup.delete(user.id); revokeSessions(user.id, req._session && req._session.token); save();
  logEvent('auth.mfa_enrolled', {}, user, req); ok(res, { recovery: rec });
}, { auth: need('any') });
route('POST', '/api/me/mfa/recovery', async (req, res, { user }) => { // new recovery codes (needs a current code)
  const b = await json(req); if (!user.mfa || !user.mfa.enabled) return fail(res, 400, 'Two-step sign-in is not on');
  if (limited('mfar:' + user.id, 8, 10 * 60000)) return fail(res, 429, 'Too many tries. Wait 10 minutes.');
  const step = totp.verify(decField(user.mfa.secret), b.code, user.mfa.lastStep || 0); if (!step) return fail(res, 400, 'That code did not match');
  const rec = totp.recoveryCodes(); user.mfa.lastStep = step; user.mfa.recovery = rec.map(hashCode); save();
  logEvent('auth.recovery_codes_renewed', {}, user, req); ok(res, { recovery: rec });
}, { auth: need('any') });
route('POST', '/api/me/mfa/disable', async (req, res, { user }) => {
  const b = await json(req); if (MFA_REQUIRED(user)) return fail(res, 403, 'Two-step sign-in is required for team accounts');
  if (!user.mfa || !user.mfa.enabled) return ok(res);
  if (!totp.verify(decField(user.mfa.secret), b.code, user.mfa.lastStep || 0)) return fail(res, 400, 'That code did not match');
  delete user.mfa; save(); logEvent('auth.mfa_disabled', {}, user, req); ok(res);
}, { auth: need('any') });
route('POST', '/api/me/sessions/revoke-others', (req, res, { user }) => {
  revokeSessions(user.id, req._session && req._session.token); save(); logEvent('auth.signed_out_elsewhere', {}, user, req); ok(res);
}, { auth: need('any') });
route('POST', '/api/admin/users/:id/reset-mfa', (req, res, { params, user }) => {
  const u = db.users.find(x => x.id === params.id); if (!u) return fail(res, 404, 'User not found');
  delete u.mfa; revokeSessions(u.id); save();
  logEvent('auth.mfa_reset_by_admin', { userId: u.id, email: u.email }, user, req); ok(res);
}, { role: 'admin' });
route('POST', '/api/auth/password', async (req, res, { user }) => {
  const b = await json(req);
  if (limited('pw:' + user.id, 8, 15 * 60000)) return fail(res, 429, 'Too many tries. Wait 15 minutes.');
  if (!checkPw(String(b.current || ''), user.pw)) return fail(res, 400, 'Current password is incorrect');
  if (!strongPw(String(b.next || ''))) return fail(res, 400, PW_RULE);
  if (String(b.next) === String(b.current)) return fail(res, 400, 'Choose a new password that is different from the current one');
  user.pw = hashPw(String(b.next)); delete user.mustChangePw;
  revokeSessions(user.id, req._session && req._session.token); save(); // other devices are signed out
  logEvent('auth.password_changed', {}, user, req); ok(res);
}, { auth: need('any') });

// ===== admin: projects =====
const PROJECT_FIELDS = ['title', 'summary', 'body', 'category', 'video', 'poster', 'github', 'live', 'client', 'year', 'order', 'published', 'featured'];
function applyProject(p, b) {
  for (const f of PROJECT_FIELDS) if (b[f] !== undefined) p[f] = typeof b[f] === 'string' ? clean(b[f], f === 'body' ? 20000 : 2000) : b[f];
  if (Array.isArray(b.tags)) p.tags = b.tags.map(t => clean(t, 40)).filter(Boolean).slice(0, 12);
  if (Array.isArray(b.stack)) p.stack = b.stack.map(t => clean(t, 40)).filter(Boolean).slice(0, 20);
  if (Array.isArray(b.images)) p.images = b.images.map(t => clean(t, 300)).filter(Boolean).slice(0, 20);
  if (!['personal', 'client'].includes(p.category)) p.category = 'personal';
  for (const f of ['github', 'live']) if (p[f] && !/^https?:\/\//i.test(p[f])) p[f] = 'https://' + p[f];
  p.updatedAt = now();
}
route('GET', '/api/admin/projects', (req, res) => ok(res, db.projects), { perm: 'projects.edit' });
route('POST', '/api/admin/projects', async (req, res, { user }) => {
  const b = await json(req);
  if (!clean(b.title)) return fail(res, 400, 'Title is required');
  const slug = slugify(b.slug || b.title);
  const p = { id: db.projects.find(x => x.id === slug) ? id('p_') : slug, slug, tags: [], stack: [], images: [], clicks: 0, views: 0, createdAt: now(), published: true };
  applyProject(p, b); db.projects.push(p); save();
  logEvent('project.created', { projectId: p.id, title: p.title, category: p.category }, user, req);
  broadcast({ kind: 'projects.changed' });
  ok(res, p);
}, { perm: 'projects.edit' });
route('PUT', '/api/admin/projects/:id', async (req, res, { params, user }) => {
  const p = db.projects.find(x => x.id === params.id); if (!p) return fail(res, 404, 'Project not found');
  applyProject(p, await json(req)); save();
  logEvent('project.updated', { projectId: p.id, title: p.title, published: p.published }, user, req);
  broadcast({ kind: 'projects.changed' });
  ok(res, p);
}, { perm: 'projects.edit' });
route('DELETE', '/api/admin/projects/:id', (req, res, { params, user }) => {
  const i = db.projects.findIndex(x => x.id === params.id); if (i < 0) return fail(res, 404, 'Project not found');
  const [p] = db.projects.splice(i, 1); save();
  logEvent('project.deleted', { projectId: p.id, title: p.title }, user, req); ok(res);
}, { perm: 'projects.edit' });
// raw upload: body = file bytes, header X-Filename
route('POST', '/api/admin/upload', async (req, res, { user }) => {
  const name = clean(decodeURIComponent(req.headers['x-filename'] || 'file'), 120);
  const ext = path.extname(name).toLowerCase();
  if (!['.mp4', '.webm', '.mov', '.jpg', '.jpeg', '.png', '.webp', '.gif', '.glb', '.gltf', '.mp3', '.wav', '.ogg', '.pdf'].includes(ext)) return fail(res, 400, 'File type not allowed');
  // a small WebP copy made by the browser for an image just uploaded (shown in cards and pages; the original stays for full view)
  const thumbFor = String(req.headers['x-thumb-for'] || '').replace(/^\/uploads\//, '');
  if (thumbFor && (!/^[\w.-]+\.(png|jpe?g|webp|gif)$/i.test(thumbFor) || ext !== '.webp' || !fs.existsSync(path.join(UPLOADS, thumbFor)))) return fail(res, 400, 'Bad thumbnail');
  const fname = thumbFor ? thumbFor + '.thumb.webp' : Date.now().toString(36) + '-' + slugify(path.basename(name, ext)) + ext;
  const dest = path.join(UPLOADS, fname);
  let size = 0; const out = fs.createWriteStream(dest);
  await new Promise((resolve, reject) => {
    req.on('data', c => { size += c.length; if (size > MAX_UPLOAD) { out.destroy(); req.destroy(); reject(new Error('File too large')); } });
    req.pipe(out); out.on('finish', resolve); out.on('error', reject); req.on('error', reject);
  }).catch(e => { fs.rmSync(dest, { force: true }); throw Object.assign(e, { status: 413 }); });
  const fd = fs.openSync(dest, 'r'), head = Buffer.alloc(64); fs.readSync(fd, head, 0, 64, 0); fs.closeSync(fd);
  if (!typeOk(ext, head)) { fs.rmSync(dest, { force: true }); return fail(res, 400, 'This file does not look like a real ' + ext.slice(1).toUpperCase() + ' file'); }
  if (KEEP_UPLOADS) try { fs.copyFileSync(dest, path.join(KEEP_UPLOADS, fname)); } catch (e) { console.warn('[uploads] Could not keep a copy:', e.message); }
  logEvent('file.uploaded', { file: fname, bytes: size }, user, req);
  ok(res, { url: '/uploads/' + fname, bytes: size });
}, { perm: ['projects.edit', 'site.edit'], raw: true });

// ===== admin: users / employees =====
route('GET', '/api/admin/users', (req, res) => ok(res, db.users.map(u => ({ ...publicUser(u), mfa: !!(u.mfa && u.mfa.enabled), microsoft: !!u.msOid, active: u.active, pending: !!u.pending, lastLogin: u.lastLogin, createdAt: u.createdAt, company: u.company || '', phone: u.phone || '' }))), { role: 'admin' });
route('POST', '/api/admin/users', async (req, res, { user }) => {
  const b = await json(req);
  const email = clean(b.email, 120).toLowerCase(), name = clean(b.name, 80);
  if (!isName(name)) return fail(res, 400, NAME_RULE);
  if (!isEmail(email)) return fail(res, 400, 'Enter a valid email address, for example name@company.com');
  if (emailTaken(email)) return fail(res, 409, 'That email already has an account');
  const phone = normPhone(b.phone); if (phone === null) return fail(res, 400, PHONE_RULE);
  if (phoneTaken(phone)) return fail(res, 409, 'This phone number is already used by another account');
  if (b.password && !strongPw(String(b.password))) return fail(res, 400, PW_RULE);
  const role = ['employee', 'admin', 'client'].includes(b.role) ? b.role : 'employee';
  const pw = String(b.password || '') || genPw();
  const u = { id: id('u_'), role, name, email, pw: hashPw(pw), mustChangePw: true, title: clean(b.title, 80), phone, company: clean(b.company, 80),
    permissions: (b.permissions || []).filter(p => PERMISSIONS.includes(p)), active: true, createdAt: now(), createdBy: user.id };
  db.users.push(u); save();
  logEvent('user.created', { userId: u.id, email, role, permissions: u.permissions }, user, req);
  ok(res, { user: publicUser(u), tempPassword: b.password ? undefined : pw });
}, { role: 'admin' });
route('PUT', '/api/admin/users/:id', async (req, res, { params, user }) => {
  const u = db.users.find(x => x.id === params.id); if (!u) return fail(res, 404, 'User not found');
  const b = await json(req);
  if (b.name !== undefined) { if (!isName(clean(b.name, 80))) return fail(res, 400, NAME_RULE); u.name = clean(b.name, 80); }
  if (b.title !== undefined) u.title = clean(b.title, 80);
  if (b.company !== undefined) u.company = clean(b.company, 80);
  if (b.phone !== undefined) { const ph = normPhone(b.phone); if (ph === null) return fail(res, 400, PHONE_RULE); if (phoneTaken(ph, u.id)) return fail(res, 409, 'This phone number is already used by another account'); u.phone = ph; }
  if (b.password && !strongPw(String(b.password))) return fail(res, 400, PW_RULE);
  if (Array.isArray(b.permissions)) u.permissions = b.permissions.filter(p => PERMISSIONS.includes(p));
  if (b.active !== undefined && u.id !== user.id) { u.active = !!b.active; if (!u.active) revokeSessions(u.id); }
  if (b.password) { u.pw = hashPw(String(b.password)); u.mustChangePw = true; revokeSessions(u.id); } // they choose their own at next sign-in
  save(); logEvent('user.updated', { userId: u.id, active: u.active, permissions: u.permissions }, user, req);
  ok(res, publicUser(u));
}, { role: 'admin' });
route('POST', '/api/admin/users/:id/approve', async (req, res, { params, user }) => {
  const u = db.users.find(x => x.id === params.id); if (!u) return fail(res, 404, 'User not found');
  const b = await json(req);
  u.pending = false; u.active = true; u.approvedBy = user.id; u.approvedAt = now();
  if (Array.isArray(b.permissions)) u.permissions = b.permissions.filter(p => PERMISSIONS.includes(p));
  if (b.title !== undefined) u.title = clean(b.title, 80);
  let member = null;
  if (b.showOnTeam) { // automation: approved staff can appear on the About page straight away
    const group = ensureGroup(b.group || 'Team');
    member = { id: id('m_'), name: u.name, role: u.title || clean(b.group, 60) || 'Team member', group: group.id, photo: '', order: 50, userId: u.id };
    db.site.members.push(member);
    broadcast({ kind: 'site.changed' });
  }
  save();
  logEvent('user.approved', { userId: u.id, email: u.email, permissions: u.permissions, addedToTeam: !!member }, user, req);
  mailTo(u.email, `${BRAND}: your account is approved`, `Hi ${firstName(u.name)},\n\nGood news: your ${BRAND} team account is approved. You can sign in now:\n${(process.env.SITE_URL || baseUrl(req)).replace(/\/$/, '')}/login\n\nEmail: ${u.email}\nUse the password you chose when you signed up. On your first sign-in you will set up two-step sign-in with an authenticator app.\n\n${BRAND}\n`);
  ok(res, { user: publicUser(u), member });
}, { role: 'admin' });
route('POST', '/api/admin/users/:id/reject', (req, res, { params, user }) => {
  const i = db.users.findIndex(x => x.id === params.id && x.pending); if (i < 0) return fail(res, 404, 'No pending request found');
  const [u] = db.users.splice(i, 1); save();
  mailTo(u.email, `${BRAND}: about your sign-up request`, `Hi ${firstName(u.name)},\n\nThank you for your interest in joining ${BRAND}. We are not able to approve your team account at the moment.\n\n${BRAND}\n`);
  logEvent('user.rejected', { email: u.email, name: u.name }, user, req); ok(res);
}, { role: 'admin' });

// ===== site content: team groups, members, contact details, text overrides =====
// A member's public profile: headline, about, skills, experience, education and certificates (each with a link to verify it).
const httpsUrl = u => /^https:\/\/[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(String(u || '')) ? clean(u, 400) : '';
const words = (a, n, len) => (Array.isArray(a) ? a : []).slice(0, n).map(x => clean(x, len)).filter(Boolean);
function cleanProfile(p) {
  if (!p || typeof p !== 'object') return undefined;
  return { headline: clean(p.headline, 200), location: clean(p.location, 100), about: clean(p.about, 1500), skills: words(p.skills, 40, 50),
    experience: (Array.isArray(p.experience) ? p.experience : []).slice(0, 20).map(e => ({ title: clean(e.title, 120), org: clean(e.org, 120), period: clean(e.period, 60), place: clean(e.place, 80), points: words(e.points, 10, 300) })).filter(e => e.title),
    links: (Array.isArray(p.links) ? p.links : []).slice(0, 8).map(l => ({ label: clean(l.label, 40), url: httpsUrl(l.url) })).filter(l => l.label && l.url),
    projects: (Array.isArray(p.projects) ? p.projects : []).slice(0, 20).map(x => ({ name: clean(x.name, 120), period: clean(x.period, 40), url: /^\/project(\.html)?\?id=[\w-]{1,80}$/.test(String(x.url || '')) ? x.url : httpsUrl(x.url), summary: clean(x.summary, 600), tags: words(x.tags, 8, 40) })).filter(x => x.name),
    achievements: words(p.achievements, 20, 300),
    education: (Array.isArray(p.education) ? p.education : []).slice(0, 10).map(e => ({ school: clean(e.school, 120), degree: clean(e.degree, 160), period: clean(e.period, 60), grade: clean(e.grade, 40) })).filter(e => e.school),
    certifications: (Array.isArray(p.certifications) ? p.certifications : []).slice(0, 60).map(c => ({ name: clean(c.name, 160), issuer: clean(c.issuer, 100), issued: clean(c.issued, 30), expires: clean(c.expires, 30),
      credentialId: clean(c.credentialId, 80), url: httpsUrl(c.url), skills: words(c.skills, 10, 50), summary: clean(c.summary, 500) })).filter(c => c.name) };
}
function ensureGroup(name) {
  name = clean(name, 60) || 'Team';
  let g = db.site.groups.find(x => x.id === slugify(name) || x.name.toLowerCase() === name.toLowerCase());
  if (!g) { g = { id: slugify(name) || id('g_'), name, order: db.site.groups.length + 1 }; db.site.groups.push(g); }
  return g;
}
const publicSite = () => ({ contact: db.site.contact, text: db.site.text,
  groups: [...db.site.groups].sort((a, b) => a.order - b.order),
  members: [...db.site.members].filter(m => m.visible !== false).sort((a, b) => (a.order - b.order) || a.name.localeCompare(b.name)).map(({ userId, ...m }) => m) });
const PUBLIC_API_CACHE = 'public, max-age=60, s-maxage=60, stale-while-revalidate=600'; // public data only: edits show within a minute
route('GET', '/api/site', (req, res) => { res._cc = PUBLIC_API_CACHE; ok(res, publicSite()); });
// Live security facts for the home page (no secrets, only what is switched on)
route('GET', '/api/security/status', (req, res) => {
  let backups = []; try { backups = fs.readdirSync(BACKUPS).filter(f => f.endsWith('.enc')).sort(); } catch { /* none yet */ }
  const today = new Date().toISOString().slice(0, 10);
  const failedToday = db.events.filter(e => e.type === 'auth.failed' && e.ts.startsWith(today)).length;
  let encrypted = false; try { const fd = fs.openSync(DB_FILE, 'r'), b = Buffer.alloc(ENC_MAGIC.length); fs.readSync(fd, b, 0, b.length, 0); fs.closeSync(fd); encrypted = b.toString() === ENC_MAGIC; } catch { /* new install */ }
  ok(res, { encryption: 'AES-256-GCM', encrypted, backups: backups.length, lastBackup: backups.length ? backups[backups.length - 1].slice(3, 13) : null,
    passwords: 'scrypt', sessions: 'SHA-256', rateLimits: true, headers: ['Content-Security-Policy', 'X-Frame-Options', 'X-Content-Type-Options', 'Referrer-Policy', 'Permissions-Policy'],
    https: process.env.COOKIE_SECURE === 'true', stoppedToday: (SEC.day === today ? SEC.blockedToday : 0) + failedToday, checkedAt: now() });
});
route('GET', '/api/admin/site', (req, res) => ok(res, db.site), { perm: 'site.edit' });
route('PUT', '/api/admin/site/team', async (req, res, { user }) => {
  const b = await json(req);
  if (!Array.isArray(b.groups) || !Array.isArray(b.members)) return fail(res, 400, 'groups and members are required');
  const groups = b.groups.slice(0, 40).map((g, i) => ({ id: clean(g.id, 60) || slugify(g.name) || id('g_'), name: clean(g.name, 60) || 'Team', order: +g.order || i + 1 }));
  const gids = new Set(groups.map(g => g.id));
  const members = b.members.slice(0, 300).map((m, i) => ({ id: clean(m.id, 40) || id('m_'), name: clean(m.name, 80), role: clean(m.role, 80), group: gids.has(m.group) ? m.group : groups[0]?.id,
    photo: /^(\/uploads\/|https:\/\/)/.test(m.photo || '') ? clean(m.photo, 300) : '', order: +m.order || i + 1, visible: m.visible !== false,
    linkedin: /^https:\/\//.test(m.linkedin || '') ? clean(m.linkedin, 300) : '',
    ...(() => { const p = m.profile !== undefined ? cleanProfile(m.profile) : (db.site.members || []).find(x => x.id === m.id)?.profile; return p ? { profile: p } : {}; })() })).filter(m => m.name); // the team editor keeps each member's profile
  if (!groups.length) return fail(res, 400, 'Keep at least one team group');
  db.site.groups = groups; db.site.members = members; save();
  logEvent('site.team_updated', { groups: groups.length, members: members.length }, user, req);
  broadcast({ kind: 'site.changed' }); ok(res, db.site);
}, { perm: 'site.edit' });
route('PUT', '/api/admin/site/contact', async (req, res, { user }) => {
  const b = await json(req); const c = {};
  for (const k of ['brand', 'email', 'phone', 'whatsapp', 'github', 'linkedin', 'instagram', 'address', 'copyright', 'designer']) if (clean(b[k], 200)) c[k] = clean(b[k], 200);
  if (c.email && !isEmail(c.email)) return fail(res, 400, 'Email looks wrong');
  for (const k of ['whatsapp', 'github', 'linkedin', 'instagram']) if (c[k] && !/^https:\/\//.test(c[k])) c[k] = 'https://' + c[k].replace(/^\/+/, '');
  if (c.phone) c.phoneHref = c.phone.replace(/[^+\d]/g, '');
  db.site.contact = c; save();
  logEvent('site.contact_updated', c, user, req); broadcast({ kind: 'site.changed' }); ok(res, c);
}, { perm: 'site.edit' });
route('PUT', '/api/admin/site/text', async (req, res, { user }) => {
  const b = await json(req);
  const lang = clean(b.lang, 5), key = clean(b.key, 80);
  if (!/^[a-z]{2}$/.test(lang) || !/^[\w.-]+$/.test(key)) return fail(res, 400, 'Language and key are required');
  db.site.text[lang] = db.site.text[lang] || {};
  const value = String(b.value ?? '').slice(0, 2000).trim();
  if (value) db.site.text[lang][key] = value; else delete db.site.text[lang][key];
  save(); logEvent('site.text_updated', { lang, key, value: value.slice(0, 120), reset: !value }, user, req);
  broadcast({ kind: 'site.changed' }); ok(res, { lang, key, value });
}, { perm: 'site.edit' });

route('GET', '/api/permissions', (req, res) => ok(res, PERMISSIONS), { auth: need('any') });

// ===== admin: visitors, logs, stats =====
route('GET', '/api/admin/visitors', (req, res) => ok(res, [...db.visitors].reverse()), { perm: 'visitors.view' });
route('GET', '/api/admin/logs', (req, res, { query }) => {
  let list = db.events; const t = query.get('type'); const q = (query.get('q') || '').toLowerCase();
  if (t) list = list.filter(e => e.type.startsWith(t));
  if (q) list = list.filter(e => JSON.stringify(e).toLowerCase().includes(q));
  ok(res, list.slice(-+(query.get('limit') || 500)).reverse());
}, { perm: 'logs.view' });
function dayKey(iso) { return iso.slice(0, 10); }
function lastDays(n) { const out = []; for (let i = n - 1; i >= 0; i--) out.push(new Date(Date.now() - i * 864e5).toISOString().slice(0, 10)); return out; }
route('GET', '/api/admin/stats', (req, res) => {
  const days = lastDays(30);
  const series = (filter) => { const m = {}; db.events.filter(filter).forEach(e => { const k = dayKey(e.ts); m[k] = (m[k] || 0) + 1; }); return days.map(d => m[d] || 0); };
  const purposes = {}; db.visitors.forEach(v => { purposes[v.purpose || 'Not given'] = (purposes[v.purpose || 'Not given'] || 0) + 1; });
  const services = {}; db.inquiries.forEach(q => { const k = (LEADS.sectorById(q.sector) || {}).name || q.service || 'Other'; services[k] = (services[k] || 0) + 1; });
  ok(res, {
    totals: { visitors: db.visitors.length, pageviews: db.events.filter(e => e.type === 'track.pageview').length,
      clicks: db.events.filter(e => e.type.startsWith('track.') && e.type !== 'track.pageview').length,
      inquiries: db.inquiries.length, openInquiries: db.inquiries.filter(q => !['won', 'lost', 'closed'].includes(q.status)).length,
      clients: db.users.filter(u => u.role === 'client').length, employees: db.users.filter(u => u.role === 'employee').length,
      orders: db.orders.length, activeOrders: db.orders.filter(o => !['delivered', 'cancelled'].includes(o.status)).length,
      projects: db.projects.length, applications: db.applications.length, messages: db.messages.length,
      assistant: db.events.filter(e => e.type === 'assistant.query').length },
    days,
    visitorsSeries: (() => { const m = {}; db.visitors.forEach(v => { const k = dayKey(v.firstSeen); m[k] = (m[k] || 0) + 1; }); return days.map(d => m[d] || 0); })(),
    pageviewSeries: series(e => e.type === 'track.pageview'),
    clickSeries: series(e => e.type.startsWith('track.') && e.type !== 'track.pageview'),
    projectClicks: db.projects.map(p => ({ id: p.id, title: p.title, clicks: p.clicks || 0, views: p.views || 0, category: p.category })),
    purposes, services,
    orderStatus: db.orders.reduce((m, o) => (m[o.status] = (m[o.status] || 0) + 1, m), {})
  });
}, { role: 'admin' });

// ===== inquiries =====
route('GET', '/api/inquiries', (req, res, { user }) => {
  const list = user.role === 'admin' ? db.inquiries : db.inquiries.filter(q => q.assignedTo === user.id);
  ok(res, [...list].reverse());
}, { perm: 'inquiries' });
route('PUT', '/api/inquiries/:id', async (req, res, { params, user }) => {
  const q = db.inquiries.find(x => x.id === params.id); if (!q) return fail(res, 404, 'Inquiry not found');
  if (user.role !== 'admin' && q.assignedTo !== user.id) return fail(res, 403, 'Not assigned to you');
  const b = await json(req);
  if (b.status && require('./lib/agency').CRM_STATUSES.includes(b.status)) { q.status = b.status; (q.stageLog = q.stageLog || []).push({ at: now(), status: b.status, by: user.name }); }
  if (b.note) (q.notes = q.notes || []).push({ by: user.name, text: clean(b.note, 2000), at: now() });
  if (user.role === 'admin' && b.assignedTo !== undefined) { const was = q.assignedTo; q.assignedTo = b.assignedTo || null;
    const m = q.assignedTo && q.assignedTo !== was && db.users.find(x => x.id === q.assignedTo);
    if (m) { pushNote('New lead for you', `${q.name}${q.phone ? ' · ' + q.phone : ''}`, 'inquiries', m.id);
      if (m.role === 'employee') mailTo(m.email, `${BRAND}: new lead for you - ${q.name}`, `Hi ${firstName(m.name)},\n\nThe lead ${q.name} was given to you.\nEmail: ${q.email || '-'}\nPhone: ${q.phone || '-'}\nAbout: ${(q.message || q.service || '').slice(0, 300)}\n\nOpen it: ${(process.env.SITE_URL || baseUrl(req)).replace(/\/$/, '')}/portal/employee#inquiries\n\n${BRAND}\n`); } }
  save(); logEvent('inquiry.updated', { inquiryId: q.id, status: q.status, assignedTo: q.assignedTo }, user, req);
  ok(res, q);
}, { perm: 'inquiries' });

// ===== orders (client project requests — freelance model) =====
const ORDER_STATUS = ['requested', 'quoted', 'accepted', 'in_progress', 'review', 'delivered', 'cancelled'];
route('GET', '/api/orders', (req, res, { user }) => {
  let list = db.orders;
  if (user.role === 'client') list = list.filter(o => o.clientId === user.id);
  else if (user.role === 'employee') { list = list.filter(o => (o.assignees || []).includes(user.id)); let ch = false; for (const o of list) if (!(o.seenBy || []).includes(user.id)) { o.seenBy = [...(o.seenBy || []), user.id]; ch = true; } if (ch) save(); }
  ok(res, [...list].reverse().map(({ seenBy, ...o }) => ({ ...o, estimate: user.role === 'client' && !(o.estimate && o.estimate.sharedWithClient) ? null : o.estimate,
    contract: user.role === 'client' && !(o.contract && o.contract.sharedWithClient) ? null : o.contract, clientName: (db.users.find(u => u.id === o.clientId) || {}).name,
    assigneeNames: (o.assignees || []).map(a => (db.users.find(u => u.id === a) || {}).name).filter(Boolean) })));
}, { auth: need('any') });
route('POST', '/api/orders', async (req, res, { user }) => {
  const b = await json(req);
  const title = clean(b.title, 140); if (title.length < 3) return fail(res, 400, 'Give your project a title (at least 3 characters)');
  const clientId = user.role === 'client' ? user.id : clean(b.clientId, 40);
  if (!db.users.some(u => u.id === clientId && u.role === 'client')) return fail(res, 400, 'Pick a client');
  if (db.orders.some(x => x.clientId === clientId && sameText(x.title, title) && !['delivered', 'cancelled'].includes(x.status))) return fail(res, 409, 'There is already an open project with this title for this client');
  if (b.deadline && (!/^\d{4}-\d{2}-\d{2}$/.test(b.deadline) || new Date(b.deadline) < new Date(new Date().toDateString()))) return fail(res, 400, 'The deadline must be a date in the future');
  if (b.pages !== undefined && b.pages !== '' && !(Number.isInteger(+b.pages) && +b.pages >= 0 && +b.pages <= 200)) return fail(res, 400, 'Number of pages must be a whole number from 0 to 200');
  const o = { id: id('o_'), clientId: user.role === 'client' ? user.id : clean(b.clientId, 40), title,
    service: clean(b.service, 60), sector: LEADS.sectorById(b.sector) ? b.sector : LEADS.sectorOfService(clean(b.service, 60)), budget: clean(b.budget, 40), deadline: clean(b.deadline, 20), details: clean(b.details, 6000),
    pages: Math.max(0, Math.min(200, +b.pages || 0)), features: (Array.isArray(b.features) ? b.features : []).map(f => clean(f, 30)).slice(0, 20),
    platforms: (Array.isArray(b.platforms) ? b.platforms : []).map(f => clean(f, 20)).slice(0, 5), languages: (Array.isArray(b.languages) ? b.languages : []).map(f => clean(f, 5)).slice(0, 9),
    status: 'requested', assignees: [], milestones: [], quote: null, progress: 0, createdAt: now(), updatedAt: now(),
    timeline: [{ at: now(), text: 'Project requested', by: user.name }] };
  db.orders.push(o);
  // every order gets a chat thread between the client and the team
  const t = { id: id('t_'), orderId: o.id, title, clientId: o.clientId, members: [o.clientId], createdAt: now(), lastAt: now() };
  db.threads.push(t); o.threadId = t.id; save();
  logEvent('order.created', { orderId: o.id, title, service: o.service, budget: o.budget }, user, req);
  automateNewOrder(o, req);
  broadcast({ kind: 'orders.changed' }, u => u.role !== 'client' || u.id === o.clientId);
  if (user.role === 'client') { pushNote('New project request', `${user.name}: ${o.title}`, 'orders', 'admin'); mailOwner(`New project request: ${o.title}`, `${user.name} (${user.email}${user.phone ? ', ' + user.phone : ''}) asked for a new project.\n\nTitle: ${o.title}\nService: ${o.service || '-'}\nBudget: ${o.budget || '-'}\n\n${o.details || ''}\n\nOpen it: ${(process.env.SITE_URL || baseUrl(req)).replace(/\/$/, '')}/portal/admin#orders\n`); }
  ok(res, o);
}, { auth: need('any') });
route('PUT', '/api/orders/:id', async (req, res, { params, user }) => {
  const o = db.orders.find(x => x.id === params.id); if (!o) return fail(res, 404, 'Project not found');
  const b = await json(req);
  const isClient = user.role === 'client';
  if (isClient && o.clientId !== user.id) return fail(res, 403, 'Not your project');
  if (!isClient && user.role !== 'admin' && !(o.assignees || []).includes(user.id)) return fail(res, 403, 'Not assigned to you');
  if (isClient) { // clients may accept a quote or cancel a request
    if (b.action === 'accept' && o.status === 'quoted') { o.status = 'accepted'; o.timeline.push({ at: now(), text: 'Quote accepted', by: user.name }); automateAccepted(o, req); }
    if (b.action === 'cancel' && ['requested', 'quoted'].includes(o.status)) { o.status = 'cancelled'; o.timeline.push({ at: now(), text: 'Cancelled by client', by: user.name }); }
  } else {
    if (b.status && ORDER_STATUS.includes(b.status) && b.status !== o.status) { o.status = b.status; o.timeline.push({ at: now(), text: 'Status: ' + b.status.replace('_', ' '), by: user.name }); }
    if (b.progress !== undefined) o.progress = Math.max(0, Math.min(100, +b.progress || 0));
    if (b.quote !== undefined) { o.quote = clean(b.quote, 60); if (o.status === 'requested') o.status = 'quoted'; o.timeline.push({ at: now(), text: 'Quote sent: ' + o.quote, by: user.name }); }
    if (b.milestone) o.milestones.push({ id: id('m_'), text: clean(b.milestone, 200), done: false, at: now() });
    if (b.toggleMilestone) { const m = o.milestones.find(x => x.id === b.toggleMilestone); if (m) m.done = !m.done; }
    if (user.role === 'admin' && Array.isArray(b.assignees)) {
      const before = o.assignees || [];
      o.assignees = b.assignees.filter(a => db.users.some(u => u.id === a && u.role !== 'client'));
      for (const a of o.assignees.filter(x => !before.includes(x))) { // tell each newly assigned person
        const m = db.users.find(x => x.id === a); o.seenBy = (o.seenBy || []).filter(x => x !== a);
        pushNote('New client project for you', `${o.title} (${clientOf(o).name})`, 'orders', a);
        if (m && m.role === 'employee') mailTo(m.email, `${BRAND}: you were assigned "${o.title}"`, `Hi ${firstName(m.name)},\n\nYou are now on the client project "${o.title}" for ${clientOf(o).name}.\nOpen it: ${(process.env.SITE_URL || baseUrl(req)).replace(/\/$/, '')}/portal/employee#orders\n\n${BRAND}\n`);
      }
      const t = db.threads.find(x => x.id === o.threadId); if (t) t.members = [o.clientId, ...o.assignees];
      o.timeline.push({ at: now(), text: 'Team assigned', by: user.name });
    }
  }
  o.updatedAt = now(); save();
  logEvent('order.updated', { orderId: o.id, status: o.status, progress: o.progress }, user, req);
  broadcast({ kind: 'orders.changed' });
  ok(res, o);
}, { auth: need('any') });

// ===== studio agent + automations =====
const AGENT = { id: 'agent', name: 'Studio agent', role: 'agent' };
function agentMessage(threadId, text) {
  const t = db.threads.find(x => x.id === threadId); if (!t) return;
  const m = { id: id('m_'), threadId, from: AGENT.id, fromName: AGENT.name, fromRole: 'agent', text, attachment: null, at: now(), readBy: [] };
  db.messages.push(m); t.lastAt = m.at; save();
  broadcast({ kind: 'message', message: m }, u => t.members.includes(u.id) || u.role === 'admin');
}
const firstName = (n) => (String(n || '').replace(/^(dr|mr|mrs|ms|miss|prof|sri|smt)\.?\s+/i, '').split(/\s+/)[0] || 'there');
function clientOf(o) { const u = db.users.find(x => x.id === o.clientId) || {}; return { name: u.name || 'Client', company: u.company || '', email: u.email || '', phone: u.phone || '' }; }
function runEstimate(o, by = 'Studio agent') {
  const e = estimate(o); o.estimate = { ...e, sharedWithClient: false, by };
  o.timeline.push({ at: now(), text: `Estimate drafted: ${inr(e.total)}, ${e.weeks} weeks`, by });
  o.updatedAt = now(); save(); return o.estimate;
}
function automateNewOrder(o, req) {
  try {
    runEstimate(o);
    // auto-assign to staff with the "agent" or "orders" permission who has the fewest active orders
    const staff = db.users.filter(u => u.active && u.role === 'employee' && (u.permissions || []).some(p => p === 'orders' || p === 'agent'));
    if (staff.length && !o.assignees.length) {
      const load = (uid) => db.orders.filter(x => (x.assignees || []).includes(uid) && !['delivered', 'cancelled'].includes(x.status)).length;
      const pick = staff.sort((a, b) => load(a.id) - load(b.id))[0];
      o.assignees = [pick.id]; const t = db.threads.find(x => x.id === o.threadId); if (t && !t.members.includes(pick.id)) t.members.push(pick.id);
      o.timeline.push({ at: now(), text: `Assigned to ${pick.name} automatically`, by: AGENT.name });
    }
    save();
    const c = clientOf(o);
    agentMessage(o.threadId, `Hi ${firstName(c.name)}, thanks for sending "${o.title}". Your request is in, and the team is reviewing it now. You'll get a written quote and a draft agreement right here, usually within one working day.`);
    logEvent('automation.order_intake', { orderId: o.id, estimate: o.estimate.total, assignees: o.assignees }, null, req);
    broadcast({ kind: 'orders.changed' });
  } catch (e) { console.error('[automation] intake failed', e); }
}
function tasksFromMilestones(o, assignee, by) {
  const start = new Date(); const made = [];
  for (const m of (o.estimate?.milestones || [])) {
    if (db.tasks.some(t => t.orderId === o.id && t.title === m.name)) continue;
    const t = { id: id('k_'), title: m.name, orderId: o.id, due: new Date(start.getTime() + m.week * 7 * 864e5).toISOString().slice(0, 10), assignee, status: 'todo', hours: 0, createdAt: now(), createdBy: by, doneAt: null };
    db.tasks.push(t); made.push(t);
  }
  if (!o.milestones.length && o.estimate) o.milestones = o.estimate.milestones.map(m => ({ id: id('m_'), text: `${m.name} (week ${m.week})`, done: false, at: now() }));
  save(); return made;
}
function automateAccepted(o, req) {
  try {
    const owners = o.assignees.length ? o.assignees : db.users.filter(u => u.role === 'admin').map(u => u.id).slice(0, 1);
    let n = 0; for (const a of owners) n += tasksFromMilestones(o, a, AGENT.id).length;
    o.status = 'in_progress'; o.timeline.push({ at: now(), text: `Project started: ${n} tasks created from the milestones`, by: AGENT.name }); save();
    agentMessage(o.threadId, `The agreement is accepted, and the project has started. First step: ${o.estimate?.milestones?.[0]?.name || 'kick-off call'}. Please share your logo, brand colours and any content you already have in this chat.`);
    logEvent('automation.project_started', { orderId: o.id, tasks: n }, null, req);
    broadcast({ kind: 'orders.changed' });
  } catch (e) { console.error('[automation] accept failed', e); }
}
async function agentLLM(system, user, max = 400) { // studio agent in the portals: local Ollama, then hosted, else null (callers use rules)
  const r = await AI.chat({ agent: 'studio', system, messages: [{ role: 'user', content: user }], maxTokens: max });
  return r.ok ? r.text : null;
}
function orderForAgent(user, oid) {
  const o = db.orders.find(x => x.id === oid);
  if (!o) return null;
  if (user.role !== 'admin' && !(o.assignees || []).includes(user.id)) return null;
  return o;
}
const AGENT_ACTIONS = {
  async estimate(o, user) { const e = runEstimate(o, user.name); return { text: `Estimate ready: ${e.summary}`, estimate: e }; },
  async summary(o) {
    const e = o.estimate || estimate(o); const c = clientOf(o);
    const ai = await agentLLM('You summarise client project requests for a small dev studio. 4 short bullet points: goal, key features, risks or open questions, recommended next step. Plain text, start bullets with "- ".',
      `Client: ${c.name} ${c.company}\nTitle: ${o.title}\nService: ${o.service}\nBudget: ${o.budget}\nDeadline: ${o.deadline}\nBrief: ${o.details}\nEstimate: ${e.summary}`);
    return { text: ai || `- Goal: ${o.title}\n- Service: ${e.service}${e.pages ? ', ' + e.pages + ' pages' : ''}\n- Features: ${e.items.filter(i => !['base', 'pages', 'qa'].includes(i.key)).map(i => i.label).join(', ') || 'none detected'}\n- Estimate: ${e.summary}\n- Next step: confirm scope on a short call, then send the quote.` };
  },
  async reply(o, user, message) {
    const e = o.estimate || estimate(o); const c = clientOf(o);
    const ai = await agentLLM(`You write short, warm, professional replies from ${BRAND} to a client. 3-5 sentences. No markdown. Do not invent facts; use the estimate given. Sign off as "${user.name}, ${BRAND}".`,
      `Client: ${c.name}\nProject: ${o.title}\nStatus: ${o.status}\nEstimate: ${e.summary}\nEmployee instruction: ${message || 'Thank them, summarise the estimate, and propose a 15-minute call to confirm scope.'}`);
    return { text: ai || `Hi ${firstName(c.name)},\n\nThank you for the details on "${o.title}". Based on your brief, our first estimate is ${inr(e.total)} (range ${inr(e.range[0])}–${inr(e.range[1])}) over about ${e.weeks} weeks. Could we do a 15-minute call to confirm the scope? After that we'll send the final quote and agreement here.\n\n${user.name}, ${BRAND}`, draft: true };
  },
  async tasks(o, user) {
    if (!o.estimate) runEstimate(o, user.name);
    const made = tasksFromMilestones(o, user.id, user.id);
    return { text: made.length ? `Created ${made.length} tasks on your board: ${made.map(t => t.title + ' (due ' + t.due + ')').join('; ')}.` : 'Tasks for these milestones already exist on your board.' };
  },
  async contract(o, user) {
    if (!o.estimate) runEstimate(o, user.name);
    o.contract = { createdAt: now(), by: user.name, version: (o.contract?.version || 0) + 1, sharedWithClient: o.contract?.sharedWithClient || false }; save();
    o.timeline.push({ at: now(), text: `Contract draft v${o.contract.version} generated`, by: user.name }); save();
    return { text: `Contract draft v${o.contract.version} is ready.`, links: [{ label: 'Download contract (PDF)', url: `/api/orders/${o.id}/contract.pdf` }, { label: 'Download estimate (PDF)', url: `/api/orders/${o.id}/estimate.pdf` }] };
  },
  async send_quote(o, user) {
    if (!o.estimate) runEstimate(o, user.name);
    if (!o.contract) await AGENT_ACTIONS.contract(o, user);
    o.quote = `${inr(o.estimate.total)} · ${o.estimate.weeks} weeks`; o.estimate.sharedWithClient = true; o.contract.sharedWithClient = true;
    if (['requested'].includes(o.status)) o.status = 'quoted';
    o.timeline.push({ at: now(), text: `Quote and agreement sent: ${o.quote}`, by: user.name }); o.updatedAt = now(); save();
    agentMessage(o.threadId, `Your quote is ready: ${o.quote}. The estimate and the draft agreement are attached to your project. Open the project to review them and accept the quote when you're happy.`);
    broadcast({ kind: 'orders.changed' });
    return { text: `Sent to the client: ${o.quote}. They can download both PDFs and accept from their portal.` };
  },
};
route('GET', '/api/agent/orders', (req, res, { user }) => {
  const list = db.orders.filter(o => user.role === 'admin' || (o.assignees || []).includes(user.id));
  ok(res, [...list].reverse().map(o => ({ id: o.id, title: o.title, status: o.status, service: o.service, budget: o.budget, deadline: o.deadline, clientName: clientOf(o).name,
    estimate: o.estimate ? { total: o.estimate.total, weeks: o.estimate.weeks, summary: o.estimate.summary, budgetFit: o.estimate.budgetFit, items: o.estimate.items, sharedWithClient: o.estimate.sharedWithClient } : null,
    contract: o.contract || null, quote: o.quote })));
}, { perm: 'agent' });
route('POST', '/api/agent/run', async (req, res, { user }) => {
  const b = await json(req); const msg = clean(b.message, 2000);
  let action = clean(b.action, 30);
  if (!action && msg) { // natural-language routing
    const m = msg.toLowerCase();
    action = /contract|agreement|pdf/.test(m) ? 'contract' : /send (the )?quote|share (the )?quote|send to client/.test(m) ? 'send_quote' : /estimat|cost|price|quote/.test(m) ? 'estimate'
      : /task|milestone|plan/.test(m) ? 'tasks' : /reply|respond|message|email/.test(m) ? 'reply' : /summar|brief|overview/.test(m) ? 'summary' : 'chat';
  }
  let o = b.orderId ? orderForAgent(user, b.orderId) : null;
  if (b.orderId && !o) return fail(res, 404, 'That project is not assigned to you');
  if (action !== 'chat' && !o) return fail(res, 400, 'Pick a client project first');
  let out;
  if (action === 'chat') {
    const myTasks = db.tasks.filter(t => t.assignee === user.id && t.status !== 'done').map(t => `${t.title} (due ${t.due || '-'})`).join('; ') || 'none';
    const mine = db.orders.filter(x => (x.assignees || []).includes(user.id)).map(x => `${x.title} [${x.status}]`).join('; ') || 'none';
    const ai = await agentLLM(`You are the studio agent inside ${BRAND}'s employee portal. Help ${user.name} with estimates, scope, client replies and planning. Be brief and practical. Plain text.\nTheir open tasks: ${myTasks}\nTheir projects: ${mine}${o ? `\nSelected project: ${o.title}, ${o.estimate ? o.estimate.summary : ''}\nBrief: ${o.details}` : ''}`, msg, 350);
    out = { text: ai || `I can: estimate a project, write the client reply, create tasks from milestones, generate the contract PDF, or send the quote. Pick a project and an action.\nYour open tasks: ${myTasks}.` };
  } else if (AGENT_ACTIONS[action]) out = await AGENT_ACTIONS[action](o, user, msg);
  else return fail(res, 400, 'Unknown action');
  logEvent('agent.' + action, { orderId: o ? o.id : null, message: msg.slice(0, 200) }, user, req);
  const run = { id: id('r_'), at: now(), by: user.id, byName: user.name, orderId: o ? o.id : null, orderTitle: o ? o.title : '', action, input: msg.slice(0, 1000),
    text: String(out.text || '').slice(0, 6000), draft: !!out.draft, links: (out.links || []).slice(0, 4) };
  db.agentRuns.push(run); if (db.agentRuns.length > 3000) db.agentRuns.splice(0, db.agentRuns.length - 3000); save();
  broadcast({ kind: 'orders.changed' }); broadcast({ kind: 'agent.run', run }, u => u.role === 'admin' || u.id === user.id);
  ok(res, { action, ...out, runId: run.id });
}, { perm: 'agent' });
route('GET', '/api/agent/runs', (req, res, { user, query }) => { // employees see their own history; the admin sees everyone's
  const list = db.agentRuns.filter(r => user.role === 'admin' || r.by === user.id).slice(-(+query.get('limit') || 200)).reverse();
  ok(res, list);
}, { perm: 'agent' });
route('POST', '/api/agent/post-reply', async (req, res, { user }) => {
  const b = await json(req); const o = orderForAgent(user, clean(b.orderId, 40)); if (!o) return fail(res, 404, 'Project not found');
  const text = clean(b.text, 4000); if (!text) return fail(res, 400, 'Reply is empty');
  const t = db.threads.find(x => x.id === o.threadId); if (!t) return fail(res, 404, 'No chat for this project');
  const m = { id: id('m_'), threadId: t.id, from: user.id, fromName: user.name, fromRole: user.role, text, attachment: null, at: now(), readBy: [user.id] };
  db.messages.push(m); t.lastAt = m.at; if (!t.members.includes(user.id)) t.members.push(user.id); save();
  broadcast({ kind: 'message', message: m }, u => t.members.includes(u.id) || u.role === 'admin');
  logEvent('agent.reply_sent', { orderId: o.id }, user, req); ok(res);
}, { perm: 'agent' });
function docRoute(kind) {
  return (req, res, { params, user }) => {
    const o = db.orders.find(x => x.id === params.id); if (!o) return fail(res, 404, 'Project not found');
    const staff = user.role === 'admin' || (o.assignees || []).includes(user.id);
    const shared = kind === 'contract' ? o.contract?.sharedWithClient : o.estimate?.sharedWithClient;
    if (!staff && !(user.role === 'client' && o.clientId === user.id && shared)) return fail(res, 403, 'Not available yet');
    const e = o.estimate || runEstimate(o);
    const buf = kind === 'contract' ? contractPDF(o, clientOf(o), e) : estimatePDF(o, clientOf(o), e);
    logEvent('document.downloaded', { orderId: o.id, kind }, user, req);
    res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': buf.length, 'Content-Disposition': `inline; filename="${kind}-${o.id.slice(-6)}.pdf"`, 'Cache-Control': 'no-store' });
    res.end(buf);
  };
}
route('GET', '/api/orders/:id/contract.pdf', docRoute('contract'), { auth: need('any') });
route('GET', '/api/orders/:id/estimate.pdf', docRoute('estimate'), { auth: need('any') });

// ===== tasks (employee work items, feed the activity map) =====
route('GET', '/api/tasks', (req, res, { user, query }) => {
  let list = db.tasks;
  if (user.role !== 'admin') list = list.filter(t => t.assignee === user.id);
  else if (query.get('assignee')) list = list.filter(t => t.assignee === query.get('assignee'));
  ok(res, [...list].reverse());
}, { auth: (u) => u && u.role !== 'client' });
route('POST', '/api/tasks', async (req, res, { user }) => {
  const b = await json(req);
  const t = { id: id('k_'), title: clean(b.title, 200), orderId: clean(b.orderId, 40) || null, due: clean(b.due, 20),
    assignee: user.role === 'admin' && b.assignee ? b.assignee : user.id, status: 'todo', hours: 0, createdAt: now(), createdBy: user.id, doneAt: null };
  if (!t.title) return fail(res, 400, 'Task title is required');
  db.tasks.push(t); save(); logEvent('task.created', { taskId: t.id, title: t.title, assignee: t.assignee }, user, req); ok(res, t);
}, { auth: (u) => u && u.role !== 'client' });
route('PUT', '/api/tasks/:id', async (req, res, { params, user }) => {
  const t = db.tasks.find(x => x.id === params.id); if (!t) return fail(res, 404, 'Task not found');
  if (user.role !== 'admin' && t.assignee !== user.id) return fail(res, 403, 'Not your task');
  const b = await json(req);
  if (b.status && ['todo', 'doing', 'done'].includes(b.status)) { t.status = b.status; t.doneAt = b.status === 'done' ? now() : null; }
  if (b.hours !== undefined) t.hours = Math.max(0, +b.hours || 0);
  save(); logEvent('task.' + (t.status === 'done' ? 'completed' : 'updated'), { taskId: t.id, title: t.title }, user, req); ok(res, t);
}, { auth: (u) => u && u.role !== 'client' });

// per-user stats: contribution heatmap (365 days) + counts
function userStats(uid) {
  const days = lastDays(371);
  const m = {};
  db.events.filter(e => e.actor && e.actor.id === uid && !e.type.startsWith('track.')).forEach(e => { const k = dayKey(e.ts); m[k] = (m[k] || 0) + 1; });
  const tasks = db.tasks.filter(t => t.assignee === uid);
  const orders = db.orders.filter(o => (o.assignees || []).includes(uid));
  const msgs = db.messages.filter(x => x.from === uid);
  return {
    heatmap: days.map(d => ({ date: d, count: m[d] || 0 })),
    contributions: Object.values(m).reduce((a, b) => a + b, 0),
    tasks: { total: tasks.length, done: tasks.filter(t => t.status === 'done').length, doing: tasks.filter(t => t.status === 'doing').length,
      hours: tasks.reduce((a, t) => a + (t.hours || 0), 0) },
    orders: { total: orders.length, active: orders.filter(o => !['delivered', 'cancelled'].includes(o.status)).length,
      delivered: orders.filter(o => o.status === 'delivered').length },
    messages: msgs.length,
    weekly: lastDays(8 * 7).reduce((acc, d, i) => { acc[Math.floor(i / 7)] = (acc[Math.floor(i / 7)] || 0) + (m[d] || 0); return acc; }, [])
  };
}
route('GET', '/api/me/stats', (req, res, { user }) => ok(res, userStats(user.id)), { auth: need('any') });
route('GET', '/api/admin/users/:id/stats', (req, res, { params }) => ok(res, userStats(params.id)), { role: 'admin' });

// ===== team insights (ML): learns only from activity inside the portals =====
let MODEL = null; // the latest trained model (kept in memory; reports are saved)
function trainModel(by, req = null, actor = null) {
  MODEL = ML.train(db, { by });
  const flags = MODEL.employees.flatMap(e => e.flags.map(f => ({ name: e.name, ...f })));
  const rep = { id: id('ml_'), at: MODEL.trainedAt, by, samples: MODEL.samples, people: MODEL.employees.length, iterations: MODEL.iterations,
    clusters: MODEL.clusters.map(c => ({ name: c.name, members: c.members })), flags,
    summary: `${MODEL.employees.length} team member${MODEL.employees.length === 1 ? '' : 's'} analysed from ${MODEL.samples} weekly samples. ${flags.length ? flags.length + ' thing' + (flags.length > 1 ? 's' : '') + ' to look at.' : 'Nothing unusual this week.'}` };
  db.mlReports.push(rep); if (db.mlReports.length > 60) db.mlReports.splice(0, db.mlReports.length - 60); save();
  logEvent('ml.trained', { by, people: rep.people, flags: flags.length }, actor || { id: 'system', name: 'Insights model', role: 'automation' }, req);
  broadcast({ kind: 'ml.report', report: rep }, u => u.role === 'admin');
  return rep;
}
const mine = (u) => MODEL && MODEL.employees.find(e => e.id === u.id);
const modelMeta = () => MODEL && { trainedAt: MODEL.trainedAt, by: MODEL.by, ms: MODEL.ms, samples: MODEL.samples, weeks: MODEL.weeks, iterations: MODEL.iterations, inertia: MODEL.inertia, features: MODEL.features, log: MODEL.log };
route('POST', '/api/ml/train', (req, res, { user }) => {
  if (limited('ml:' + user.id, 6, 60000)) return fail(res, 429, 'Training is limited to a few runs a minute');
  const rep = trainModel(user.role === 'admin' ? `${user.name} (admin)` : `${user.name} (from the employee portal)`, req, user);
  if (user.role === 'admin') return ok(res, { model: modelMeta(), report: rep });
  ok(res, { model: modelMeta(), me: mine(user) || null, teamAvg: MODEL.teamAvg }); // employees only ever see their own results
}, { auth: (u) => u && u.role !== 'client' });
route('GET', '/api/ml/me', (req, res, { user }) => { if (!MODEL) trainModel('Automatic'); ok(res, { model: modelMeta(), me: mine(user) || null, teamAvg: MODEL.teamAvg }); }, { auth: (u) => u && u.role !== 'client' });
route('GET', '/api/admin/ml', (req, res) => { if (!MODEL) trainModel('Automatic'); ok(res, { model: modelMeta(), clusters: MODEL.clusters, teamAvg: MODEL.teamAvg, employees: MODEL.employees, reports: [...db.mlReports].reverse().slice(0, 20) }); }, { role: 'admin' });
// ---------- scheduled jobs ----------
// Each job runs on a timer inside the server AND can be started from outside: a cron job on the host calls
// /api/cron/tick with the CRON_KEY secret every minute. Hosts that stop or restart idle apps (shared hosting) still run every job on time;
// a job never runs twice within its own interval, whichever of the two starts it.
const JOBS = [];
function every(name, ms, fn) {
  const job = { name, ms, fn, last: 0, running: false }; JOBS.push(job);
  setInterval(() => runJob(job), ms).unref();
  return job;
}
async function runJob(job, force = false) {
  if (job.running || (!force && Date.now() - job.last < job.ms * .9)) return false;
  job.running = true; job.last = Date.now();
  try { await job.fn(); return true; } catch (e) { console.warn(`[job ${job.name}]`, e.message); return false; } finally { job.running = false; }
}
route('POST', '/api/cron/tick', async (req, res) => {
  const key = process.env.CRON_KEY || '', got = String(req.headers['x-cron-key'] || '');
  if (key.length < 24 || got.length !== key.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(key))) return fail(res, 404, 'Unknown API route'); // looks like any unknown route
  const ran = []; for (const j of JOBS) if (await runJob(j)) ran.push(j.name);
  ok(res, { ok: true, ran, jobs: JOBS.map(j => ({ name: j.name, last: j.last ? new Date(j.last).toISOString() : null })) });
});

setTimeout(() => { try { trainModel('Automatic (daily)'); } catch (e) { console.warn('[ml]', e.message); } }, 4000).unref();
every('ml-train', 24 * 36e5, () => trainModel('Automatic (daily)'));

// ===== leads pipeline (admin) =====
route('GET', '/api/admin/leads', (req, res) => {
  for (const q of db.inquiries) if (!q.lead) { q.sector = q.sector || LEADS.detectSector(`${q.service || ''} ${q.message || ''}`); q.lead = LEADS.analyzeLead(q, db.visitors.find(v => v.id === q.visitorId)); } // older inquiries
  const list = [...db.inquiries].sort((a, b) => (b.lead.score - a.lead.score) || b.createdAt.localeCompare(a.createdAt));
  const open = list.filter(q => !['won', 'lost', 'closed'].includes(q.status));
  const by = f => open.reduce((m, q) => (m[f(q) || 'other'] = (m[f(q) || 'other'] || 0) + 1, m), {});
  ok(res, { leads: list, summary: { open: open.length, hot: open.filter(q => q.lead.grade === 'Hot').length, warm: open.filter(q => q.lead.grade === 'Warm').length, cold: open.filter(q => q.lead.grade === 'Cold').length,
    pipeline: open.reduce((s, q) => s + (q.lead.value ? q.lead.value.total : 0), 0), won: list.filter(q => q.status === 'won').length,
    bySector: by(q => q.sector), bySource: by(q => q.source), sectors: LEADS.SECTORS.map(({ id: i, name }) => ({ id: i, name })) } });
}, { perm: 'inquiries' });
route('GET', '/api/admin/leads.csv', (req, res) => {
  const cols = ['ref', 'createdAt', 'name', 'email', 'phone', 'company', 'sector', 'service', 'budget', 'timeline', 'source', 'status', 'score', 'grade', 'value', 'nextAction', 'message'];
  const cell = x => { const t = String(x ?? '').replace(/"/g, '""'); return /^[=+\-@]/.test(t) ? `"'${t}"` : `"${t}"`; }; // no spreadsheet formulas
  const rows = db.inquiries.map(q => [q.ref, q.createdAt, q.name, q.email, q.phone, q.company, q.sector, q.service, q.budget, q.timeline, q.source, q.status,
    q.lead && q.lead.score, q.lead && q.lead.grade, q.lead && q.lead.value && q.lead.value.label, q.lead && q.lead.nextAction, q.message].map(cell).join(','));
  res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="leads-${now().slice(0, 10)}.csv"`, 'Cache-Control': 'no-store' });
  res.end('﻿' + cols.join(',') + '\n' + rows.join('\n'));
}, { perm: 'inquiries' });
route('GET', '/api/admin/capture', (req, res, { query }) => { // share links + QR code + embed snippet for the outside world
  const base = baseUrl(req), src = clean(query.get('src') || '', 30).replace(/[^\w-]/g, ''), link = `${base}/start${src ? '?src=' + src : ''}`;
  ok(res, { link, qr: qr.toSvg(link), embed: `<script src="${base}/embed.js" data-label="Get a quote" async></script>`, api: `${base}/api/lead` });
}, { perm: 'inquiries' });

// ===== API tokens for the agent CLI (cli/abhidev.py) =====
route('GET', '/api/admin/tokens', (req, res, { user }) => ok(res, db.apiTokens.filter(t => t.userId === user.id && !t.revoked).map(({ hash, ...t }) => t)), { role: 'admin' });
route('POST', '/api/admin/tokens', async (req, res, { user }) => {
  if (req._token) return fail(res, 403, 'Create tokens from the admin portal, not with another token');
  const b = await json(req), days = Math.max(1, Math.min(180, parseInt(b.days) || 90)), raw = 'adk_' + crypto.randomBytes(24).toString('base64url');
  const t = { id: id('tk_'), userId: user.id, name: clean(b.name, 60) || 'Agent CLI', hash: hashTok(raw), createdAt: now(), expires: new Date(Date.now() + days * 864e5).toISOString(), lastUsed: null };
  db.apiTokens.push(t); save(); logEvent('security.token_created', { name: t.name, days }, user, req);
  const { hash, ...pub } = t; ok(res, { ...pub, token: raw, note: 'Shown once. Store it like a password.' });
}, { role: 'admin' });
route('DELETE', '/api/admin/tokens/:id', (req, res, { params, user }) => { const t = db.apiTokens.find(x => x.id === params.id && x.userId === user.id); if (!t) return fail(res, 404, 'Not found');
  t.revoked = true; t.revokedAt = now(); save(); logEvent('security.token_revoked', { name: t.name }, user, req); ok(res); }, { role: 'admin' });
route('GET', '/api/admin/whoami', (req, res, { user }) => ok(res, { name: user.name, email: user.email, role: user.role, via: req._token ? 'token' : 'session', site: baseUrl(req) }), { role: 'admin' });

// ===== agency system: chat agent, requirements, estimates, proposals, CRM, meetings, discovery, projects =====
const ORCH = require('./lib/agency').createOrchestrator({ db, save, broadcast, id, now });
require('./lib/agency-routes')({ every, route, db, save, ok, fail, json, clean, isEmail, isName, normPhone, limited, clientIp, cookies, currentUser, logEvent, broadcast, id, now, saveLead, LEADS, AI, assistantCore, knowledge, BRAND, CONTACT, baseUrl, hashPw, ORCH, mailOwner, mailTo, pushNote });
AI.status(true).then(s => console.log(s.ollama.reachable ? `[ai] Ollama connected: ${s.ollama.models.map(m => m.name).join(', ')} (agents use ${s.ollama.picks.chat})` : `[ai] Ollama not available (${s.ollama.error}). ${s.mode === 'hosted' ? 'Using the hosted AI provider.' : 'Using built-in rules.'}`)).catch(() => {});

// ===== chat =====
function threadVisible(t, u) {
  return u.role === 'admin' || (t.members || []).includes(u.id);
}
route('GET', '/api/chat/threads', (req, res, { user }) => {
  if (user.role === 'employee' && !can(user, 'chat')) return ok(res, []);
  const list = db.threads.filter(t => threadVisible(t, user)).sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  ok(res, list.map(t => {
    const last = [...db.messages].reverse().find(m => m.threadId === t.id);
    const unread = db.messages.filter(m => m.threadId === t.id && m.from !== user.id && !(m.readBy || []).includes(user.id)).length;
    return { ...t, last: last ? { text: last.text, at: last.at, fromName: last.fromName } : null, unread,
      memberNames: (t.members || []).map(x => { const u = db.users.find(y => y.id === x); return u ? `${u.name} (${u.role})` : null; }).filter(Boolean) };
  }));
}, { auth: need('any') });
route('POST', '/api/chat/threads', async (req, res, { user }) => { // client starts a general conversation with the team
  const b = await json(req);
  let team = db.users.filter(u => u.active && u.role === 'employee' && can(u, 'chat')).map(u => u.id);
  if (!team.length) team = db.users.filter(u => u.active && u.role === 'admin').map(u => u.id); // no employees yet: the admin answers
  const t = { id: id('t_'), orderId: null, title: clean(b.title, 140) || 'New conversation', clientId: user.role === 'client' ? user.id : clean(b.clientId, 40),
    members: [...new Set([user.id, ...(user.role === 'client' ? team : (b.members || []))])], createdAt: now(), lastAt: now() };
  db.threads.push(t); save(); logEvent('chat.thread_created', { threadId: t.id, title: t.title }, user, req);
  broadcast({ kind: 'threads.changed' }, u => t.members.includes(u.id) || u.role === 'admin');
  ok(res, t);
}, { auth: need('any') });
route('GET', '/api/chat/threads/:id/messages', (req, res, { params, user }) => {
  const t = db.threads.find(x => x.id === params.id); if (!t || !threadVisible(t, user)) return fail(res, 404, 'Conversation not found');
  const msgs = db.messages.filter(m => m.threadId === t.id);
  let changed = false; msgs.forEach(m => { if (m.from !== user.id && !(m.readBy || []).includes(user.id)) { (m.readBy = m.readBy || []).push(user.id); changed = true; } });
  if (changed) save();
  ok(res, msgs);
}, { auth: need('any') });
route('POST', '/api/chat/threads/:id/messages', async (req, res, { params, user }) => {
  const t = db.threads.find(x => x.id === params.id); if (!t || !threadVisible(t, user)) return fail(res, 404, 'Conversation not found');
  if (user.role === 'employee' && !can(user, 'chat')) return fail(res, 403, 'Chat permission required — ask the admin');
  const b = await json(req); const text = clean(b.text, 4000); if (!text && !b.attachment) return fail(res, 400, 'Message is empty');
  if (user.role === 'admin' && !t.members.includes(user.id) && process.env.ADMIN_CAN_CHAT !== 'true') return fail(res, 403, 'Admins watch client chats. The assigned employee replies.');
  const prev = [...db.messages].reverse().find(m => m.threadId === t.id && m.from === user.id);
  if (prev && sameText(prev.text, text) && !b.attachment && Date.now() - new Date(prev.at) < 10000) return ok(res, prev); // double click / double send
  const m = { id: id('m_'), threadId: t.id, from: user.id, fromName: user.name, fromRole: user.role, text, attachment: /^\/api\/files\/[0-9a-f]{32}\//.test(clean(b.attachment, 300)) ? clean(b.attachment, 300) : null, at: now(), readBy: [user.id] };
  db.messages.push(m); t.lastAt = m.at;
  save(); logEvent('chat.message', { threadId: t.id, length: text.length }, user, req);
  broadcast({ kind: 'message', message: m }, u => t.members.includes(u.id) || u.role === 'admin');
  ok(res, m);
}, { auth: need('any') });
// Chat attachments are private: stored encrypted (AES-256-GCM) outside the public folder and only sent
// to people in that conversation (and the admin).
const FILES_DIR = path.join(DATA, 'files'); fs.mkdirSync(FILES_DIR, { recursive: true });
const SIG = { // file type check by content, not just the name
  '.jpg': b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff, '.jpeg': b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  '.png': b => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  '.gif': b => b.subarray(0, 4).toString('latin1') === 'GIF8', '.webp': b => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  '.pdf': b => b.subarray(0, 5).toString('latin1') === '%PDF-', '.zip': b => b[0] === 0x50 && b[1] === 0x4b,
  '.txt': b => !b.subarray(0, 4096).includes(0), '.mp4': b => b.subarray(4, 8).toString('latin1') === 'ftyp', '.mov': b => b.subarray(4, 8).toString('latin1') === 'ftyp',
  '.webm': b => b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3, '.mp3': b => b.subarray(0, 3).toString('latin1') === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0),
  '.wav': b => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WAVE', '.ogg': b => b.subarray(0, 4).toString('latin1') === 'OggS',
  '.glb': b => b.subarray(0, 4).toString('latin1') === 'glTF', '.gltf': b => /^\s*\{/.test(b.subarray(0, 64).toString('utf8')),
};
const typeOk = (ext, head) => !!(SIG[ext] && SIG[ext](head));
const FILE_MIME = { '.pdf': 'application/pdf', '.zip': 'application/zip', '.txt': 'text/plain; charset=utf-8' };
function storePrivate(buf, name, by, threadId) {
  const ext = path.extname(name).toLowerCase(), fid = crypto.randomBytes(16).toString('hex');
  fs.writeFileSync(path.join(FILES_DIR, fid + '.enc'), encBuf(buf));
  const meta = { id: fid, name: path.basename(name).replace(/[^\w.\- ]+/g, '_').slice(0, 100), ext, size: buf.length, by, threadId: threadId || null, at: now() };
  db.files.push(meta); save(); return meta;
}
const fileUrl = f => `/api/files/${f.id}/${encodeURIComponent(f.name)}`;
route('POST', '/api/chat/upload', async (req, res, { user, query }) => { // attachments in chat (images, pdf, zip, txt)
  const name = clean(decodeURIComponent(req.headers['x-filename'] || 'file'), 120);
  const ext = path.extname(name).toLowerCase();
  if (!['.jpg', '.jpeg', '.png', '.webp', '.gif', '.pdf', '.zip', '.txt'].includes(ext)) return fail(res, 400, 'File type not allowed in chat');
  const buf = await readBody(req, 20 * 1024 * 1024);
  if (!typeOk(ext, buf)) return fail(res, 400, 'This file does not look like a real ' + ext.slice(1).toUpperCase() + ' file');
  const tid = clean(query.get('thread') || req.headers['x-thread'], 40);
  if (tid) { const t = db.threads.find(x => x.id === tid); if (!t || !(user.role === 'admin' || t.members.includes(user.id))) return fail(res, 403, 'Not your conversation'); }
  const f = storePrivate(buf, name, user.id, tid);
  logEvent('chat.attachment', { file: f.name, bytes: f.size }, user, req);
  ok(res, { url: fileUrl(f) });
}, { auth: need('any'), raw: true });
route('GET', '/api/files/:id/:name', async (req, res, { params, user }) => {
  const f = db.files.find(x => x.id === params.id); if (!f) return fail(res, 404, 'File not found');
  if (!user) return fail(res, 401, 'Please sign in');
  const url = fileUrl(f);
  const allowed = user.role === 'admin' || f.by === user.id ||
    db.messages.some(m => m.attachment === url && db.threads.some(t => t.id === m.threadId && t.members.includes(user.id)));
  if (!allowed) { logEvent('file.denied', { file: f.id }, user, req); return fail(res, 403, 'You do not have access to this file'); }
  let buf; try { buf = decBuf(await fsp.readFile(path.join(FILES_DIR, f.id + '.enc'))); } catch { return fail(res, 410, 'File is no longer available'); }
  const type = MIME[f.ext] || FILE_MIME[f.ext] || 'application/octet-stream', inline = /^image\//.test(type) || type === 'application/pdf';
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': buf.length, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox", 'Cross-Origin-Resource-Policy': 'same-origin',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${f.name.replace(/"/g, '')}"` });
  res.end(buf);
});
// one-time move: older chat attachments from the public folder into the encrypted store
setImmediate(() => {
  let moved = 0;
  for (const m of db.messages) if (m.attachment && /^\/uploads\/chat-/.test(m.attachment)) {
    const fp = path.join(UPLOADS, path.basename(m.attachment));
    try { const buf = fs.readFileSync(fp); const f = storePrivate(buf, path.basename(fp).replace(/^chat-[a-z0-9]+-/, ''), m.from, m.threadId); m.attachment = fileUrl(f); fs.rmSync(fp, { force: true }); moved++; } catch { /* already gone */ }
  }
  try { for (const f of fs.readdirSync(UPLOADS)) if (/^chat-/.test(f)) { fs.rmSync(path.join(UPLOADS, f), { force: true }); moved++; } } catch { /* none */ }
  if (moved) { save(); console.log(`[security] Moved ${moved} chat attachment(s) into the encrypted private store.`); }
});

route('GET', '/api/stream', (req, res, { user }) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 3000\n\n');
  const s = { res, user }; streams.add(s);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { clearInterval(ping); streams.delete(s); });
}, { auth: need('any') });

// ===== careers admin =====
route('GET', '/api/admin/careers', (req, res) => ok(res, db.careers), { perm: 'careers' });
route('POST', '/api/admin/careers', async (req, res, { user }) => {
  const b = await json(req); const title = clean(b.title, 140); if (!title) return fail(res, 400, 'Job title is required');
  const c = { id: id('job_'), title, type: clean(b.type, 60), location: clean(b.location, 60), description: clean(b.description, 6000),
    requirements: (b.requirements || []).map(r => clean(r, 200)).filter(Boolean), open: b.open !== false, createdAt: now() };
  db.careers.push(c); save(); logEvent('career.posted', { jobId: c.id, title }, user, req); ok(res, c);
}, { perm: 'careers' });
route('PUT', '/api/admin/careers/:id', async (req, res, { params, user }) => {
  const c = db.careers.find(x => x.id === params.id); if (!c) return fail(res, 404, 'Job not found');
  const b = await json(req);
  for (const f of ['title', 'type', 'location', 'description']) if (b[f] !== undefined) c[f] = clean(b[f], 6000);
  if (Array.isArray(b.requirements)) c.requirements = b.requirements.map(r => clean(r, 200)).filter(Boolean);
  if (b.open !== undefined) c.open = !!b.open;
  save(); logEvent('career.updated', { jobId: c.id, open: c.open }, user, req); ok(res, c);
}, { perm: 'careers' });
route('DELETE', '/api/admin/careers/:id', (req, res, { params, user }) => {
  db.careers = db.careers.filter(c => c.id !== params.id); save(); logEvent('career.deleted', { jobId: params.id }, user, req); ok(res);
}, { perm: 'careers' });
route('GET', '/api/admin/applications', (req, res) => ok(res, [...db.applications].reverse()), { perm: 'careers' });
route('PUT', '/api/admin/applications/:id', async (req, res, { params, user }) => {
  const a = db.applications.find(x => x.id === params.id); if (!a) return fail(res, 404, 'Application not found');
  const b = await json(req); if (['received', 'shortlisted', 'interview', 'offer', 'rejected'].includes(b.status)) a.status = b.status;
  save(); logEvent('career.application_updated', { applicationId: a.id, status: a.status }, user, req); ok(res, a);
}, { perm: 'careers' });
route('GET', '/api/team', (req, res) => ok(res, db.users.filter(u => u.role !== 'client' && u.active).map(u => ({ id: u.id, name: u.name, role: u.role, title: u.title || '' }))), { auth: (u) => u && u.role !== 'client' });

// ---------- server ----------
// (Content-Security-Policy is built by csp() above, from the pages' own inline scripts.)
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  { const ae = req.headers['accept-encoding'] || ''; res._enc = /\bbr\b/.test(ae) ? 'br' : /gzip/.test(ae) ? 'gzip' : null; }
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'microphone=(self), camera=(), geolocation=(), payment=()');
  res.setHeader('Content-Security-Policy', csp());
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Origin-Agent-Cluster', '?1');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  if (process.env.COOKIE_SECURE === 'true') res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  try {
    if (url.pathname.startsWith('/api/')) {
      const user = currentUser(req);
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const m = url.pathname.match(r.re); if (!m) continue;
        const params = {}; r.keys.forEach((k, i) => params[k] = decodeURIComponent(m[i + 1]));
        if (r.role && !(user && (user.role === r.role || user.role === 'admin'))) return fail(res, user ? 403 : 401, user ? 'Admin only' : 'Please sign in');
        if (r.perm && ![].concat(r.perm).some(p => can(user, p))) return fail(res, user ? 403 : 401, user ? `You need the "${[].concat(r.perm)[0]}" permission. Ask the admin.` : 'Please sign in');
        if (r.auth && !r.auth(user)) return fail(res, user ? 403 : 401, user ? 'Not allowed' : 'Please sign in');
        if (user && user.mustChangePw && req.method !== 'GET' && !/^\/api\/(auth|me)\//.test(url.pathname)) return fail(res, 403, 'Please choose a new password first (Account → Change password).');
        if (['POST', 'PUT', 'DELETE'].includes(req.method)) { // CSRF: writes only from our own pages (the quote form /api/lead may be embedded on other sites)
          const origin = req.headers.origin; let bad = false; try { bad = !!origin && new URL(origin).host !== req.headers.host; } catch { bad = true; }
          if (bad && (user || url.pathname !== '/api/lead')) return fail(res, 403, 'Cross-site request blocked');
        }
        return await r.handler(req, res, { params, query: url.searchParams, user });
      }
      return fail(res, 404, 'Unknown API route');
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, 'Method not allowed');
    if (url.pathname.startsWith('/data') || url.pathname.includes('..')) return fail(res, 403, 'Forbidden');
    if (url.pathname === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); return res.end('ok up=' + Math.round(process.uptime()) + 's'); }
    if (url.pathname === '/robots.txt') return robots(req, res);
    if (url.pathname === '/llms.txt') return llmsTxt(req, res);
    if (url.pathname === '/agents/abhi-developers.md') return agentSkill(req, res);
    if (url.pathname === '/.well-known/ard.json') return ardManifest(req, res);
    if (url.pathname === '/.well-known/security.txt' || url.pathname === '/security.txt') { // RFC 9116: where to report a security problem
      const base = `${req.headers['x-forwarded-proto'] || (process.env.COOKIE_SECURE === 'true' ? 'https' : 'http')}://${req.headers.host}`;
      const body = `Contact: mailto:${SITE_DEFAULTS.email || 'security@localhost'}\nExpires: ${new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 10)}T00:00:00.000Z\nPreferred-Languages: en, te, hi\nCanonical: ${base}/.well-known/security.txt\nPolicy: ${base}/privacy.html\n`;
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=86400' }); return res.end(req.method === 'HEAD' ? undefined : body); }
    if (url.pathname === '/sitemap.xml') return sitemap(req, res);
    await serveStatic(req, res, url.pathname, url.search);
  } catch (e) {
    console.error('[error]', req.method, url.pathname, e.message);
    if (!res.headersSent) fail(res, e.status || 500, e.status ? e.message : 'Server error');
  }
});
if (require.main === module || ON_HOST) { // some hosts (Hostinger) start the entry file through a wrapper, so require.main is not this module
  server.listen(PORT, () => { console.log(`Abhi Developers running at http://localhost:${PORT}`); setTimeout(warmUp, 300); });
// Prepare the main pages and their files once at start (render, minify, compress), so the first visitor after a
// restart or a wake-up from sleep gets them as fast as everyone else.
function warmUp() {
  const get = (p, enc = 'br') => new Promise(r => { const q = http.get({ host: '127.0.0.1', port: PORT, path: p, headers: { 'accept-encoding': enc, 'x-warmup': '1' } }, res => { let b = ''; res.setEncoding('latin1'); res.on('data', d => { b += d; }); res.on('end', () => r({ status: res.statusCode, body: b })); }); q.on('error', () => r(null)); q.setTimeout(20000, () => { q.destroy(); r(null); }); });
  (async () => {
    const assets = new Set();
    for (const p of ['/', '/projects.html', '/services.html', '/about.html', '/contact', '/start.html', '/careers']) {
      const plain = await get(p, 'identity'); await get(p, 'br'); await get(p, 'gzip');
      if (plain && plain.body) for (const m of plain.body.matchAll(/"(\/(?:js|css)\/[\w./-]+\.(?:js|css)\?v=\w+)"/g)) assets.add(m[1]);
    }
    for (const a of assets) { await get(a, 'br'); await get(a, 'gzip'); }
    for (const p of ['/api/projects', '/api/projects?featured=1', '/api/site']) await get(p, 'br');
  })().catch(() => {});
}
}
module.exports = { server, tts, PORT };
