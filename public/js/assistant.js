// Voice assistant (left side) + query box (right side). Both talk to /api/assistant and share one conversation.
// Speech in: browser SpeechRecognition in the site language. Speech out: /api/tts (server-side key) with the
// browser's built-in voices as fallback.
import { t, getLang, applyI18n } from './i18n.js';
import { convertText } from './money.js'; // prices in the visitor's currency, on screen and spoken

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const LOCALE = { en: 'en-IN', ar: 'ar-SA', zh: 'zh-CN', es: 'es-ES', te: 'te-IN', hi: 'hi-IN', de: 'de-DE', fr: 'fr-FR', ja: 'ja-JP' };
const history = [];
let intake = null; // the quote request the assistant is filling in, step by step (sector → need → budget → timeline → name → contact)
let voiceOn = true;
try { voiceOn = localStorage.getItem('ad.as.voice') !== '0'; } catch { /* ignore */ }

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const linkify = s => esc(s).replace(/(https?:\/\/[^\s)]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>')
  .replace(/([\w.+-]+@[\w-]+\.[\w.]+)/g, '<a href="mailto:$1">$1</a>')
  .replace(/\b(Projects page|Careers page|Contact page)\b/g, m => `<a href="/${m.split(' ')[0].toLowerCase()}">${m}</a>`);

// Query box → the agency chat agent (streams; local AI when the server has it, built-in rules otherwise)
let agentReady = false, sending = false;
async function askAgent(message) {
  if (sending) return; sending = true;
  history.push({ role: 'user', text: message }); const msg = { role: 'assistant', text: '', streaming: true }; history.push(msg); render();
  try {
    const r = await fetch('/api/chat-agent', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message }) });
    if (!r.ok || !(r.headers.get('content-type') || '').includes('event-stream')) { let e = ''; try { e = (await r.json()).error; } catch { /* ignore */ } throw new Error(e || t('toast.error')); }
    const dec = new TextDecoder(); let buf = '';
    for await (const chunk of r.body) {
      buf += dec.decode(chunk, { stream: true }); let i;
      while ((i = buf.indexOf('\n\n')) >= 0) { const raw = buf.slice(0, i).replace(/^data: /, ''); buf = buf.slice(i + 2); let ev; try { ev = JSON.parse(raw); } catch { continue; }
        if (ev.type === 'token') { msg.text = ev.replace ? ev.t : msg.text + ev.t; renderSoon(); }
        if (ev.type === 'done') { msg.text = ev.text; msg.source = ev.source; msg.options = ev.options && ev.options.length ? ev.options : null; msg.streaming = false; agentReady = ev.ready; } }
    }
    if (msg.streaming) throw new Error('The answer was cut off.');
  } catch (e) { msg.streaming = false; msg.error = true; msg.text = e.message || t('toast.error'); msg.retry = message; }
  sending = false; render(); updateTools();
  return msg.text;
}
let rsTimer; const renderSoon = () => { if (!rsTimer) rsTimer = requestAnimationFrame(() => { rsTimer = null; render(); }); };
function updateTools() { const b = queryEl && queryEl.querySelector('[data-tool="estimate"]'); if (b) { b.disabled = !agentReady; b.classList.toggle('pulse', agentReady); } }
async function restore() { try { const d = await (await fetch('/api/chat-agent/history')).json(); if (d.messages && d.messages.length) { history.length = 0; d.messages.forEach(m => history.push({ role: m.role, text: m.text, source: m.source ? { kind: m.source, model: m.model } : null })); agentReady = d.ready; render(); updateTools(); } } catch { /* fresh start */ } }
async function ask(message, { voice = false } = {}) {
  history.push({ role: 'user', text: message, voice });
  render();
  try {
    const r = await fetch('/api/assistant', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, lang: getLang(), voice, history: history.slice(-8, -1), ...(intake ? { intake } : {}) }) });
    const d = await r.json();
    const answer = r.ok ? d.answer : (d.error || t('toast.error'));
    if (r.ok) intake = d.intake || null;
    history.push({ role: 'assistant', text: answer, options: r.ok && d.options && d.options.length ? d.options : null, done: r.ok && d.intent === 'intake.done' }); render();
    return answer;
  } catch {
    const answer = t('toast.error'); history.push({ role: 'assistant', text: answer }); render(); return answer;
  }
}

// ---------------- speech out ----------------
let audioCtx, analyser, currentAudio;
const level = { v: 0, fake: null };
let serverVoice = null; // checked once: is a server TTS provider configured?
async function speak(text) {
  stopSpeaking();
  if (!voiceOn || !text) return;
  if (serverVoice === null) { try { serverVoice = (await (await fetch('/api/voice/status')).json()).configured; } catch { serverVoice = false; } }
  try {
    if (!serverVoice) throw new Error('browser voice');
    const a = new Audio(`/api/tts?text=${encodeURIComponent(text.slice(0, 600))}&lang=${getLang()}`);
    a.crossOrigin = 'anonymous'; currentAudio = a;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') await audioCtx.resume();
      const src = audioCtx.createMediaElementSource(a); analyser = audioCtx.createAnalyser(); analyser.fftSize = 512;
      src.connect(analyser); analyser.connect(audioCtx.destination);
    } catch { analyser = null; }
    await new Promise((res, rej) => { a.onended = res; a.onerror = rej; a.play().catch(rej); });
  } catch {
    // server voice unavailable → browser voice
    if (!('speechSynthesis' in window)) return;
    await new Promise(res => {
      const u = new SpeechSynthesisUtterance(text); u.lang = LOCALE[getLang()] || 'en-US';
      const v = speechSynthesis.getVoices().find(x => x.lang === u.lang) || speechSynthesis.getVoices().find(x => x.lang.startsWith(getLang()));
      if (v) u.voice = v;
      const t0 = performance.now(); level.fake = () => .35 + .35 * Math.abs(Math.sin((performance.now() - t0) / 90));
      const stop = setTimeout(() => { try { speechSynthesis.cancel(); } catch { /* ignore */ } level.fake = null; res(); }, Math.min(60000, 4000 + text.length * 90)); // some browsers never fire 'end'
      u.onend = u.onerror = () => { clearTimeout(stop); level.fake = null; res(); };
      speechSynthesis.speak(u);
    });
  } finally { currentAudio = null; analyser = null; }
}
function stopSpeaking() {
  try { currentAudio && currentAudio.pause(); } catch { /* ignore */ }
  try { speechSynthesis.cancel(); } catch { /* ignore */ }
  level.fake = null;
}

// ---------------- UI ----------------
let voiceEl, queryEl, recog = null, state = 'idle';
function build() {
  const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = '/css/assistant.css'; document.head.appendChild(link);

  // LEFT: voice assistant
  voiceEl = document.createElement('section'); voiceEl.className = 'as-voice'; voiceEl.setAttribute('aria-label', 'Voice assistant');
  voiceEl.innerHTML = `
    <button class="as-voice-tab" type="button" aria-expanded="false" aria-controls="as-voice-panel">
      <span class="as-mic-dot" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20"><path fill="currentColor" d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-2.08A7 7 0 0 0 19 12h-2Z"/></svg></span>
      <span class="as-tab-label" data-i18n="as.voiceTitle"></span></button>
    <div class="as-voice-panel" id="as-voice-panel" hidden>
      <header><strong data-i18n="as.voiceTitle"></strong>
        <label class="as-switch" title="Spoken answers"><input type="checkbox" id="as-voice-out" ${voiceOn ? 'checked' : ''}> 🔊</label>
        <button type="button" class="as-x" aria-label="Close" data-close>✕</button></header>
      <canvas class="as-orb" width="260" height="260" aria-hidden="true"></canvas>
      <p class="as-status" aria-live="polite" data-i18n="as.voiceHint"></p>
      <p class="as-heard"></p>
      <p class="as-answer" aria-live="polite"></p>
      <form class="as-vform"><input type="text" name="q" autocomplete="off" data-i18n-ph="as.placeholder" aria-label="Type to the voice assistant" maxlength="1000"><button class="as-vsend" aria-label="Send">➤</button></form>
      <button type="button" class="as-mic" aria-label="Talk"><svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path fill="currentColor" d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-2.08A7 7 0 0 0 19 12h-2Z"/></svg></button>
    </div>`;
  document.body.appendChild(voiceEl);

  // RIGHT: query box
  queryEl = document.createElement('section'); queryEl.className = 'as-query'; queryEl.setAttribute('aria-label', 'Ask a question');
  queryEl.innerHTML = `
    <button class="as-query-tab" type="button" aria-expanded="false" aria-controls="as-query-panel">
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M4 4h16v12H8l-4 4V4Zm4 5v2h8V9H8Z"/></svg>
      <span class="as-tab-label" data-i18n="as.queryTitle"></span></button>
    <div class="as-query-panel" id="as-query-panel" hidden>
      <header><strong data-i18n="as.queryTitle"></strong><button type="button" class="as-x" aria-label="Close" data-close>✕</button></header>
      <div class="as-msgs" role="log" aria-live="polite"></div>
      <div class="as-chips">
        <button type="button" data-q="services" data-i18n="as.chip.services"></button><button type="button" data-q="price" data-i18n="as.chip.price"></button>
        <button type="button" data-q="projects" data-i18n="as.chip.projects"></button><button type="button" data-q="contact" data-i18n="as.chip.contact"></button><button type="button" data-q="quote" class="as-chip-quote">Get a quote</button></div>
      <div class="as-tools"><button type="button" data-tool="estimate" disabled title="Available once you have described the project">Project summary</button><button type="button" data-tool="human">Talk to a person</button><button type="button" data-tool="clear">Clear</button></div>
      <div class="as-sheet" hidden></div>
      <form class="as-form"><input type="text" name="q" autocomplete="off" data-i18n-ph="as.placeholder" aria-label="Your question" maxlength="1000">
        <button type="button" class="as-form-mic" aria-label="Speak your question">🎤</button>
        <button class="as-send" data-i18n="as.send"></button></form>
    </div>`;
  document.body.appendChild(queryEl);
  applyI18n(voiceEl); applyI18n(queryEl);

  const toggle = (el, open) => {
    const tab = el.querySelector('[aria-controls]'); const panel = el.querySelector('[id$="-panel"]');
    const isOpen = open ?? panel.hidden; panel.hidden = !isOpen; tab.setAttribute('aria-expanded', isOpen); el.classList.toggle('open', isOpen);
    if (isOpen && el === queryEl) setTimeout(() => queryEl.querySelector('input').focus(), 50);
    if (isOpen && el === voiceEl) drawOrb();
    if (!isOpen && el === voiceEl) { stopListening(); stopSpeaking(); }
  };
  voiceEl.querySelector('.as-voice-tab').onclick = () => toggle(voiceEl);
  queryEl.querySelector('.as-query-tab').onclick = () => toggle(queryEl);
  voiceEl.querySelector('[data-close]').onclick = () => toggle(voiceEl, false);
  queryEl.querySelector('[data-close]').onclick = () => toggle(queryEl, false);
  addEventListener('keydown', e => { if (e.key === 'Escape') { toggle(voiceEl, false); toggle(queryEl, false); } });
  voiceEl.querySelector('#as-voice-out').onchange = e => { voiceOn = e.target.checked; try { localStorage.setItem('ad.as.voice', voiceOn ? '1' : '0'); } catch { /* ignore */ } if (!voiceOn) stopSpeaking(); };
  voiceEl.querySelector('.as-mic').onclick = () => (state === 'listening' ? stopListening() : listen(voiceEl));
  voiceEl.querySelector('.as-vform').onsubmit = async e => {   // type to the voice agent: it answers on screen and out loud
    e.preventDefault(); const i = e.target.q; const v = i.value.trim(); if (!v) return; i.value = '';
    stopListening(); stopSpeaking();
    voiceEl.querySelector('.as-heard').textContent = v; setStatus('thinking');
    const answer = await ask(v);
    typeOut(voiceEl.querySelector('.as-answer'), convertText(answer));
    setStatus('speaking'); await speak(convertText(answer)); setStatus('idle');
  };
  queryEl.querySelector('.as-form-mic').onclick = () => listen(queryEl);

  queryEl.querySelectorAll('[data-q]').forEach(b => b.onclick = () => {
    if (b.dataset.q === 'quote') { history.push({ role: 'assistant', text: 'Tell me about your project: what it should do, who it is for, any must-have features, your budget and when you need it. When you are done, tap "Project summary". The price is agreed with you on a short call.', source: { kind: 'rules' } }); render(); queryEl.querySelector('.as-form input').focus(); return; }
    askAgent(b.textContent.trim()); });
  queryEl.querySelector('.as-form').onsubmit = e => { e.preventDefault(); const i = e.target.q; const v = i.value.trim(); if (!v) return; i.value = ''; askAgent(v); };
  const sheet = queryEl.querySelector('.as-sheet');
  queryEl.querySelectorAll('[data-tool]').forEach(b => b.onclick = async () => {
    if (b.dataset.tool === 'clear') { if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'Tap again to delete'; setTimeout(() => { delete b.dataset.armed; b.textContent = 'Clear'; }, 4000); return; } delete b.dataset.armed; b.textContent = 'Clear'; await fetch('/api/chat-agent/clear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {}); history.length = 0; history.push({ role: 'assistant', text: t('as.welcome') }); agentReady = false; sheet.hidden = true; render(); updateTools(); return; }
    const m = await import('./agent-sheet.js'); m.openSheet(sheet, b.dataset.tool, { onClose: () => { sheet.hidden = true; } });
  });
  queryEl.querySelector('.as-msgs').addEventListener('click', e => { const r = e.target.closest('[data-retry]'); if (r) { const i = history.findIndex(m => m.retry === r.dataset.retry); if (i > 0) history.splice(i - 1, 2); askAgent(r.dataset.retry); } });
  if (!SR) { queryEl.querySelector('.as-form-mic').hidden = true; }
  history.push({ role: 'assistant', text: t('as.welcome') });
  render(); restore();
  addEventListener('langchange', () => { applyI18n(voiceEl); applyI18n(queryEl); if (history.length === 1) { history[0].text = t('as.welcome'); render(); } });
}

function render() {
  if (!queryEl) return;
  const box = queryEl.querySelector('.as-msgs');
  const last = history.length - 1;
  const tag = m => m.role !== 'assistant' || !m.source || m.streaming ? '' : `<small class="as-src ${m.source.kind === 'ai' ? 'ai' : 'auto'}">${m.source.kind === 'ai' ? 'AI assistant' + (m.source.model ? ' · ' + esc(m.source.model) : '') : 'Automatic reply'}</small>`;
  box.innerHTML = history.map((m, i) => `<div class="as-msg ${m.role}${i === last ? ' new' : ''}${m.done ? ' done' : ''}${m.error ? ' err' : ''}">${m.voice ? '<span aria-label="spoken">🎤</span> ' : ''}${m.role === 'assistant' ? (m.streaming && !m.text ? '<span class="typing"><i></i><i></i><i></i></span>' : linkify(convertText(m.text))) : esc(m.text)}${tag(m)}${m.error && m.retry ? `<button type="button" class="as-retry" data-retry="${esc(m.retry)}">Retry</button>` : ''}</div>`
    + (i === last && m.options ? `<div class="as-opts" role="group" aria-label="Choose an answer">${m.options.map(o => `<button type="button" data-opt data-v="${esc(o)}" data-keep-inr>${esc(convertText(o))}</button>`).join('')}<button type="button" data-opt="cancel" class="as-opt-x">Cancel</button></div>` : '')).join('')
    + (history.length && history[history.length - 1].role === 'user' ? `<div class="as-msg assistant typing"><i></i><i></i><i></i></div>` : '');
  box.querySelectorAll('[data-opt]').forEach(b => b.onclick = () => askAgent(b.dataset.opt === 'cancel' ? 'cancel' : (b.dataset.v || b.textContent)));
  box.scrollTop = box.scrollHeight;
}

function typeOut(el, text) { // words flow in one by one, then links become clickable
  clearInterval(el._t); const words = text.split(/(\s+)/); let i = 0; el.textContent = '';
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { el.innerHTML = linkify(text); return; }
  el._t = setInterval(() => { el.textContent += words[i++] || ''; if (i >= words.length) { clearInterval(el._t); el.innerHTML = linkify(text); } }, 45);
}
function setStatus(key, text) {
  state = key;
  const st = voiceEl.querySelector('.as-status');
  st.textContent = text || t({ idle: 'as.voiceHint', listening: 'as.listening', thinking: 'as.thinking', speaking: 'as.talk' }[key] || 'as.voiceHint');
  voiceEl.classList.toggle('listening', key === 'listening'); voiceEl.classList.toggle('speaking', key === 'speaking');
}
function listen(from) {
  if (!SR) { const why = 'Voice input works in Chrome, Edge and Samsung Internet. In this browser, type your question instead.'; if (from === voiceEl) setStatus('idle', why); else { const i = queryEl.querySelector('input'); i.placeholder = why; i.focus(); } return; }
  stopSpeaking(); stopListening();
  recog = new SR(); recog.lang = LOCALE[getLang()] || 'en-US'; recog.interimResults = true; recog.maxAlternatives = 1;
  let finalText = '';
  if (from === voiceEl) setStatus('listening'); else queryEl.querySelector('input').placeholder = t('as.listening');
  recog.onresult = e => {
    let interim = ''; for (const r of e.results) { if (r.isFinal) finalText = r[0].transcript; else interim += r[0].transcript; }
    if (from === voiceEl) voiceEl.querySelector('.as-heard').textContent = finalText || interim; else queryEl.querySelector('input').value = finalText || interim;
  };
  recog.onerror = e => { // explain what went wrong instead of silently stopping
    const why = e.error === 'not-allowed' || e.error === 'service-not-allowed' ? 'Microphone permission was blocked. Allow it in the address bar (the lock icon), then tap the mic again.'
      : e.error === 'network' ? 'Voice needs an internet connection to Google speech. You can type your question below instead.'
      : e.error === 'no-speech' ? 'I did not hear anything. Tap the mic and speak, or type your question.'
      : e.error === 'audio-capture' ? 'No microphone was found on this device. Type your question instead.' : t('as.voiceHint');
    if (from === voiceEl) setStatus('idle', why); else { const i = queryEl.querySelector('input'); i.placeholder = why; } };
  recog.onend = async () => {
    recog = null;
    if (from === queryEl) { applyI18n(queryEl); const i = queryEl.querySelector('input'); const v = i.value.trim(); if (v) { i.value = ''; ask(v, { voice: true }); } return; }
    if (!finalText.trim()) { if (state === 'listening') setStatus('idle'); return; }
    setStatus('thinking');
    const answer = await ask(finalText.trim(), { voice: true });
    typeOut(voiceEl.querySelector('.as-answer'), convertText(answer));
    setStatus('speaking'); await speak(convertText(answer)); setStatus('idle');
  };
  try { recog.start(); } catch { setStatus('idle'); }
}
function stopListening() { try { recog && recog.stop(); } catch { /* ignore */ } }

// audio-reactive orb (2D canvas)
let orbRAF = 0;
function drawOrb() {
  cancelAnimationFrame(orbRAF);
  const c = voiceEl.querySelector('.as-orb'); const g = c.getContext('2d'); const buf = new Uint8Array(256);
  let ACC = null, accAt = 0;
  const loop = (ts) => {
    if (!voiceEl.classList.contains('open')) return;
    orbRAF = requestAnimationFrame(loop);
    let lv = 0;
    if (analyser) { analyser.getByteTimeDomainData(buf); let s = 0; for (const x of buf) s += ((x - 128) / 128) ** 2; lv = Math.min(1, Math.sqrt(s / buf.length) * 4); }
    else if (level.fake) lv = level.fake();
    else if (state === 'listening') lv = .25 + .15 * Math.sin(ts / 180);
    else if (state === 'thinking') lv = .15 + .1 * Math.sin(ts / 90);
    level.v += (lv - level.v) * .2;
    if (!ACC || ts - accAt > 500) { accAt = ts; const hx = getComputedStyle(document.documentElement).getPropertyValue('--taxi').trim().replace('#', '') || 'FFC61A'; ACC = [0, 2, 4].map(i => parseInt(hx.slice(i, i + 2), 16)); } // follows the theme
    const w = c.width, h = c.height, cx = w / 2, cy = h / 2;
    g.clearRect(0, 0, w, h);
    for (let ring = 3; ring >= 0; ring--) {
      g.beginPath();
      const base = 54 + ring * 14 + level.v * 30 * (1 + ring * .3);
      for (let a = 0; a <= Math.PI * 2 + .01; a += .05) {
        const wob = Math.sin(a * (3 + ring) + ts / (400 - ring * 60)) * (4 + level.v * 16) + Math.sin(a * 7 - ts / 300) * level.v * 8;
        const r = base + wob; const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
        a === 0 ? g.moveTo(x, y) : g.lineTo(x, y);
      }
      g.strokeStyle = `rgba(${ACC.join(',')},${.85 - ring * .18})`; g.lineWidth = ring === 0 ? 3 : 1.5; g.stroke();
    }
    const grd = g.createRadialGradient(cx, cy, 4, cx, cy, 52 + level.v * 22);
    grd.addColorStop(0, `rgba(${ACC.map(v => Math.round(v + (255 - v) * .55)).join(',')},.95)`); grd.addColorStop(.6, `rgba(${ACC.join(',')},.55)`); grd.addColorStop(1, `rgba(${ACC.join(',')},0)`);
    g.fillStyle = grd; g.beginPath(); g.arc(cx, cy, 52 + level.v * 22, 0, Math.PI * 2); g.fill();
  };
  orbRAF = requestAnimationFrame(loop);
}

let started = false;
export function initAssistant() { if (started) return; started = true; build(); }
