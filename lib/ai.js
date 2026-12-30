// AI provider layer. Order: local Ollama → optional hosted provider → built-in rules (the caller's fallback).
// Never throws to callers: every call returns { ok, text, data, provider, model, ms } or { ok: false, reason }.
// Ollama is only ever reached from this server; its address is never sent to browsers or proxied.
'use strict';
const net = require('net');

const PREFERRED = ['qwen2.5:7b', 'qwen2.5:7b-instruct', 'llama3.1:8b', 'qwen2.5:3b', 'llama3.2:3b', 'phi3.5', 'gemma2:2b', 'llama3.2:1b', 'qwen2.5:1.5b'];
const AGENTS = ['chat', 'requirements', 'proposal', 'followup', 'discovery', 'studio'];
// Hosted presets. Free tiers (from the free-for-dev list): OpenRouter ":free" models (rate limited), Google AI Studio
// Gemini (small daily quota), Groq. All speak the OpenAI chat format; the key comes from AI_API_KEY only.
const HOSTED = { openrouter: 'https://openrouter.ai/api/v1', gemini: 'https://generativelanguage.googleapis.com/v1beta/openai', groq: 'https://api.groq.com/openai/v1', openai: 'https://api.openai.com/v1', assemblyai: 'https://llm-gateway.assemblyai.com/v1' };
const AGENT_LABEL = { chat: 'Website chat', requirements: 'Requirement analysis', proposal: 'Proposal writing', followup: 'Follow-up drafts', discovery: 'Client discovery notes', studio: 'Studio agent (portal)' };

function defaults() {
  return { order: ['ollama', 'hosted', 'free'], // tried in this order; rules are always last
    ollama: { enabled: true, models: Object.fromEntries(AGENTS.map(a => [a, 'auto'])), keepAlive: '10m', timeoutMs: 60000, numCtx: 4096 },
    hosted: { enabled: false, kind: 'openai', baseUrl: 'https://api.openai.com/v1', model: '' } };
}
const isLocalHost = h => { h = String(h || '').replace(/^\[|\]$/g, '');
  if (/^(localhost|127\.\d+\.\d+\.\d+|::1|host\.docker\.internal)$/i.test(h)) return true;
  if (net.isIP(h) === 4) { const [a, b] = h.split('.').map(Number); return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168); }
  return /^f[cd]/i.test(h); };

function createAI({ getSettings, onLog = () => {} }) {
  const cfg = () => { const d = defaults(), s = getSettings() || {}; let order = [...(s.order || d.order)]; if (process.env.FREE_AI === 'off') order = order.filter(x => x !== 'free'); else if (!order.includes('free')) order.push('free'); return { order, ...d, ...s, order, ollama: { ...d.ollama, ...(s.ollama || {}), models: { ...d.ollama.models, ...((s.ollama || {}).models || {}) } }, hosted: { ...d.hosted, ...(s.hosted || {}) } }; };
  // address comes from the server's environment only (never from a request); remote addresses need an explicit opt-in
  function ollamaUrl() {
    const raw = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';
    try { const u = new URL(raw); if (!/^https?:$/.test(u.protocol)) return null;
      if (!isLocalHost(u.hostname) && process.env.OLLAMA_ALLOW_REMOTE !== 'true') return null;
      return u.origin; } catch { return null; }
  }
  const hostedKey = () => process.env.AI_API_KEY || process.env.ASSISTANT_API_KEY || '';
  // ---- health (cached so a missing Ollama costs one quick check, not one per request) ----
  let health = { at: 0, ok: false, models: [], error: 'not checked yet' };
  async function checkOllama(force = false) {
    const c = cfg(); if (!c.ollama.enabled) return (health = { at: Date.now(), ok: false, models: [], error: 'turned off in AI settings' });
    if (!force && Date.now() - health.at < (health.ok ? 30000 : 60000)) return health;
    const base = ollamaUrl(); if (!base) return (health = { at: Date.now(), ok: false, models: [], error: 'OLLAMA_URL is not a local address (set OLLAMA_ALLOW_REMOTE=true to allow)' });
    const t0 = Date.now();
    try {
      const r = await fetch(base + '/api/tags', { signal: AbortSignal.timeout(1500) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      const models = (d.models || []).map(m => ({ name: m.name, sizeGB: Math.round((m.size || 0) / 1e8) / 10, family: m.details && m.details.family, params: m.details && m.details.parameter_size }));
      let loaded = []; try { const p = await fetch(base + '/api/ps', { signal: AbortSignal.timeout(1500) }); if (p.ok) loaded = ((await p.json()).models || []).map(m => m.name); } catch { /* optional */ }
      health = { at: Date.now(), ok: models.length > 0, models, loaded, ms: Date.now() - t0, error: models.length ? null : 'Ollama is running but no models are installed (run: ollama pull qwen2.5:7b)' };
    } catch (e) { health = { at: Date.now(), ok: false, models: [], error: /abort|timeout/i.test(e.message) ? 'no answer from Ollama (is it running?)' : 'Ollama not reachable: ' + e.message.slice(0, 80) }; }
    return health;
  }
  // pick an installed model: the configured one if present, otherwise the best preferred one. One model for every agent
  // by default, so the 8 GB GPU never holds two models at once.
  function pickModel(agent) {
    const want = cfg().ollama.models[agent] || 'auto', names = health.models.map(m => m.name);
    if (want !== 'auto' && names.includes(want)) return want;
    if (want !== 'auto' && names.includes(want + ':latest')) return want + ':latest';
    const loaded = (health.loaded || []).find(n => names.includes(n)); if (loaded && want === 'auto') return loaded; // reuse what's already in VRAM
    return PREFERRED.find(p => names.includes(p)) || names.find(n => !/embed/i.test(n)) || null;
  }
  const strip = s => String(s || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  function parseJSON(text) {
    try { return JSON.parse(text); } catch { /* try to find the object */ }
    const m = String(text).match(/\{[\s\S]*\}/); if (!m) return null; try { return JSON.parse(m[0]); } catch { return null; }
  }
  async function viaOllama({ agent, system, messages, maxTokens, json, temperature, onToken, signal }) {
    const h = await checkOllama(); if (!h.ok) return { ok: false, reason: h.error };
    const model = pickModel(agent); if (!model) return { ok: false, reason: 'no suitable Ollama model installed' };
    const c = cfg().ollama, t0 = Date.now();
    const body = { model, stream: !!onToken, keep_alive: c.keepAlive, messages: [{ role: 'system', content: system }, ...messages],
      options: { temperature: temperature ?? .3, num_predict: maxTokens || 400, num_ctx: c.numCtx } };
    if (json) body.format = 'json';
    try {
      const r = await fetch(ollamaUrl() + '/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(c.timeoutMs)]) : AbortSignal.timeout(c.timeoutMs) });
      if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + (await r.text()).slice(0, 120));
      let text = '';
      if (onToken) { // newline-delimited JSON chunks
        const dec = new TextDecoder(); let buf = '';
        for await (const chunk of r.body) { buf += dec.decode(chunk, { stream: true }); let i;
          while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue;
            let d; try { d = JSON.parse(line); } catch { continue; } const piece = d.message && d.message.content || ''; if (piece) { text += piece; onToken(piece); } } }
      } else { const d = await r.json(); text = d.message && d.message.content || ''; }
      text = strip(text); if (!text) throw new Error('empty answer');
      const out = { ok: true, text, provider: 'ollama', model, ms: Date.now() - t0 };
      if (json) { out.data = parseJSON(text); if (!out.data) return { ok: false, reason: 'model did not return valid JSON', provider: 'ollama', model }; }
      return out;
    } catch (e) { health.at = 0; return { ok: false, reason: 'Ollama: ' + e.message.slice(0, 120), provider: 'ollama', model }; }
  }
  async function viaHosted({ system, messages, maxTokens, json, temperature, onToken }) {
    const c = cfg().hosted, key = hostedKey();
    const legacy = (process.env.ASSISTANT_PROVIDER || '').toLowerCase(); // older .env setting still works
    const kind = c.enabled ? c.kind : legacy; if (!kind || !key) return { ok: false, reason: 'hosted AI not configured' };
    const t0 = Date.now(), model = c.enabled && c.model ? c.model : (process.env.ASSISTANT_MODEL || (kind === 'anthropic' ? 'claude-haiku-5-5' : kind === 'assemblyai' ? 'qwen3.5-4b-32k-fast' : kind === 'openrouter' ? 'openrouter/free' : kind === 'gemini' ? 'gemini-flash-lite-latest' : kind === 'groq' ? 'llama-3.3-70b-versatile' : 'gpt-4o-mini'));
    try {
      let text;
      if (kind === 'anthropic') {
        const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
          body: JSON.stringify({ model, max_tokens: maxTokens || 400, temperature: temperature ?? .3, system: system + (json ? '\nReply with one JSON object only.' : ''), messages }), signal: AbortSignal.timeout(30000) });
        if (!r.ok) throw new Error('HTTP ' + r.status); const d = await r.json(); text = (d.content || []).map(x => x.text || '').join('');
      } else { // OpenAI-compatible: OpenAI, AssemblyAI gateway, Groq, OpenRouter, Together, a self-hosted vLLM…
        const base = kind === 'custom' && c.baseUrl ? c.baseUrl.replace(/\/$/, '') : HOSTED[kind] || (c.enabled && c.baseUrl ? c.baseUrl.replace(/\/$/, '') : HOSTED.openai);
        // Gemini "thinking" models spend the token budget on hidden reasoning and cut the answer off; switch it off for short replies.
        const send = noThink => fetch(base + '/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json', ...(kind === 'assemblyai' ? { authorization: key } : { Authorization: 'Bearer ' + key }), ...(kind === 'openrouter' ? { 'HTTP-Referer': process.env.SITE_URL || 'https://abhidevelopers.local', 'X-Title': 'Abhi Developers' } : {}) },
          body: JSON.stringify({ model, max_tokens: maxTokens || 400, temperature: temperature ?? .3, messages: [{ role: 'system', content: system }, ...messages], ...(json ? { response_format: { type: 'json_object' } } : {}), ...(noThink ? { reasoning_effort: 'none' } : {}) }), signal: AbortSignal.timeout(30000) });
        let r = await send(kind === 'gemini' && !/lite/.test(model)); // lite models do not think and reject the flag
        if (!r.ok && r.status === 400 && kind === 'gemini') r = await send(false); // a model that cannot turn thinking off
        if (!r.ok) throw new Error('HTTP ' + r.status); const d = await r.json(); text = d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content;
      }
      text = strip(text); if (!text) throw new Error('empty answer');
      if (onToken) onToken(text);
      const out = { ok: true, text, provider: 'hosted:' + kind, model, ms: Date.now() - t0 };
      if (json) { out.data = parseJSON(text); if (!out.data) return { ok: false, reason: 'hosted model did not return valid JSON' }; }
      return out;
    } catch (e) { return { ok: false, reason: 'Hosted AI: ' + e.message.slice(0, 120) }; }
  }
  // Free fallback that needs no key or sign-up: Pollinations' OpenAI-compatible text endpoint (rate limited, about one
  // request every few seconds). Used only when local Ollama and a configured hosted provider are not available.
  // Set FREE_AI=off to never send text there.
  async function viaFree({ system, messages, maxTokens, json, temperature, onToken }) {
    if (process.env.FREE_AI === 'off') return { ok: false, reason: 'free AI turned off (FREE_AI=off)' };
    const t0 = Date.now(), model = process.env.FREE_AI_MODEL || 'openai';
    try {
      const r = await fetch('https://text.pollinations.ai/openai', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, max_tokens: maxTokens || 400, temperature: temperature ?? .3, messages: [{ role: 'system', content: system + (json ? '\nReply with one JSON object only.' : '') }, ...messages], private: true }), signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json(); let text = strip(d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content);
      if (!text) throw new Error('empty answer');
      if (onToken) onToken(text);
      const out = { ok: true, text, provider: 'free:pollinations', model: d.model || model, ms: Date.now() - t0 };
      if (json) { out.data = parseJSON(text); if (!out.data) return { ok: false, reason: 'free model did not return valid JSON' }; }
      return out;
    } catch (e) { return { ok: false, reason: 'Free AI: ' + e.message.slice(0, 120) }; }
  }
  // The one entry point. Returns { ok:false } when no AI is available: the caller then uses its rules.
  async function chat(opts) {
    const tried = [];
    for (const p of cfg().order) {
      const r = p === 'ollama' ? await viaOllama(opts) : p === 'hosted' ? await viaHosted(opts) : p === 'free' ? await viaFree(opts) : { ok: false, reason: 'unknown provider' };
      if (r.ok) { onLog({ agent: opts.agent, provider: r.provider, model: r.model, ms: r.ms, ok: true }); return { ...r, tried }; }
      tried.push(`${p}: ${r.reason}`);
    }
    onLog({ agent: opts.agent, ok: false, tried });
    return { ok: false, reason: tried.join('; '), tried };
  }
  async function status(force = false) {
    const h = await checkOllama(force), c = cfg();
    const legacy = (process.env.ASSISTANT_PROVIDER || '').toLowerCase();
    return { order: c.order, mode: h.ok ? 'ollama' : ((c.hosted.enabled || legacy) && hostedKey() ? 'hosted' : c.order.includes('free') ? 'free' : 'rules'),
      ollama: { enabled: c.ollama.enabled, reachable: h.ok, error: h.error, models: h.models, loaded: h.loaded || [], checkedAt: new Date(h.at).toISOString(), picks: Object.fromEntries(AGENTS.map(a => [a, h.ok ? pickModel(a) : null])), settings: c.ollama, addressIsLocal: !!ollamaUrl() },
      hosted: { enabled: c.hosted.enabled, kind: c.hosted.enabled ? c.hosted.kind : legacy || null, model: c.hosted.model, baseUrl: c.hosted.baseUrl, keySet: !!hostedKey() }, agents: AGENTS.map(a => ({ id: a, label: AGENT_LABEL[a] })) };
  }
  return { chat, status, checkOllama, defaults };
}
// A label for every generated piece: who wrote it.
const label = r => r && r.ok ? { kind: 'ai', provider: r.provider, model: r.model, at: new Date().toISOString() } : { kind: 'rules', provider: 'built-in rules', model: null, at: new Date().toISOString(), why: r && r.reason ? String(r.reason).slice(0, 160) : undefined };
module.exports = { createAI, label, AGENTS, isLocalHost, HOSTED };
