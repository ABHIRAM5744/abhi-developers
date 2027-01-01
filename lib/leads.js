// Lead capture and qualification: service sectors, lead scoring and the assistant's guided intake.
// Deterministic and dependency-free, so the same lead always gets the same score and the reasons are shown.
'use strict';
const { estimate, inr } = require('./estimator');

// Client services, grouped into sectors. Shown on the Services page, the /start page and in the client portal.
const SECTORS = [
  { id: 'web', name: 'Web & digital products', blurb: 'Business websites, landing pages, web apps, portals and 3D experiences.',
    services: ['Website', 'Web app', '3D / interactive'], match: 'website|web ?site|landing|web ?app|portal|dashboard|e-?commerce|shop|store|3d|three|wordpress|page' },
  { id: 'mobile', name: 'Mobile apps', blurb: 'Android and iPhone apps with logins, payments and push notifications.',
    services: ['Mobile app'], match: 'mobile|android|ios|iphone|play store|app store|flutter|react native' },
  { id: 'ai', name: 'AI & chatbots', blurb: 'Chatbots trained on your documents, voice agents and AI agents that take actions.',
    services: ['Chatbot', 'AI agent'], match: 'chat ?bot|\\bai\\b|gpt|llm|agent|voice ?bot|assistant|machine learning|\\bml\\b|rag' },
  { id: 'automation', name: 'Automation & integrations', blurb: 'Connect CRMs, WhatsApp, email, sheets and payments so routine work runs itself.',
    services: ['Automation'], match: 'automat|integrat|zapier|whatsapp|crm|workflow|n8n|api|sheet|excel|erp' },
  { id: 'security', name: 'Cybersecurity', blurb: 'Security reviews, hardening, monitoring and AI red-teaming for sites and systems.',
    services: ['Security review'], match: 'secur|pentest|penetration|vulnerab|hack|audit|firewall|soc|siem|red ?team|compliance' },
];
const sectorById = id => SECTORS.find(s => s.id === id);
function detectSector(text) {
  const t = String(text || '').toLowerCase(); let best = null, hits = 0;
  for (const s of SECTORS) { const n = (t.match(new RegExp(s.match, 'g')) || []).length; if (n > hits) { hits = n; best = s; } }
  return best ? best.id : '';
}
const sectorOfService = svc => (SECTORS.find(s => s.services.includes(svc)) || {}).id || '';

const BUDGETS = ['Under ₹50k', '₹50k – ₹2L', '₹2L – ₹5L', '₹5L+', 'Not sure yet'];
const TIMELINES = ['As soon as possible', 'Within a month', '1–3 months', 'Just exploring'];
// "two hundred", "fifty thousand", "one lakh" -> digits, so spoken budgets are understood
const NUMW = { zero: 0, a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const SCALEW = { hundred: 100, thousand: 1e3, lakh: 1e5, lakhs: 1e5, lac: 1e5, lacs: 1e5, crore: 1e7, crores: 1e7, million: 1e6 };
function wordsToDigits(t) {
  return t.replace(/\b(?:(?:a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|lakhs?|lacs?|crores?|million|and)[\s-]*)+/g, (m, off, all) => {
    const w = m.trim().split(/[\s-]+/).filter(x => x && x !== 'and'); if (!w.some(x => x in SCALEW || (x in NUMW && !['a', 'an'].includes(x)))) return m;
    if (!w.some(x => x in NUMW) && /\d\s*$/.test(all.slice(0, off))) return m; // "2 lakh": the digit already carries the number
    let total = 0, cur = 0;
    for (const x of w) { if (x in NUMW) cur += NUMW[x]; else if (x === 'hundred') cur = (cur || 1) * 100; else if (x in SCALEW) { total += (cur || 1) * SCALEW[x]; cur = 0; } }
    return ' ' + (total + cur) + ' '; });
}
const USD_INR = 94;
function normBudget(s) {
  const t = wordsToDigits(String(s || '').toLowerCase().replace(/,/g, ''));
  if (!t) return '';
  const hit = BUDGETS.find(b => b.toLowerCase() === t); if (hit) return hit;
  if (/not sure|don.?t know|no idea|flexible/.test(t)) return 'Not sure yet';
  const m = t.match(/(\d+(?:\.\d+)?)\s*(k|thousand|l|lakh|lac|cr|crore|m|million)?/); if (!m) return '';
  let n = +m[1]; const u = m[2] || '';
  if (/^k|thousand/.test(u)) n *= 1e3; else if (/^l/.test(u)) n *= 1e5; else if (/^c/.test(u)) n *= 1e7; else if (/^m/.test(u)) n *= 1e6 * USD_INR; // USD millions, rough
  else if (/\$|usd|dollar/.test(t)) n *= USD_INR; else if (n < 1000) n *= 1e3; // "50" usually means 50k
  return n < 5e4 ? 'Under ₹50k' : n < 2e5 ? '₹50k – ₹2L' : n < 5e5 ? '₹2L – ₹5L' : '₹5L+';
}
function normTimeline(s) {
  const t = String(s || '').toLowerCase(); if (!t) return '';
  const hit = TIMELINES.find(x => x.toLowerCase() === t); if (hit) return hit;
  if (/asap|urgent|immediate|right away|this week|soon|yesterday|\b(1|one|2|two) weeks?\b/.test(t)) return 'As soon as possible';
  if (/month|30 days|\b(3|4|three|four) weeks?\b/.test(t) && !/(2|3|two|three|few|couple of) months/.test(t)) return 'Within a month';
  if (/(2|3|two|three|few|couple of) months|quarter/.test(t)) return '1–3 months';
  if (/explor|just looking|research|later|no rush|not sure|next year|curious/.test(t)) return 'Just exploring';
  return '';
}

// Score 0–100 with the reasons. Hot ≥ 60, Warm ≥ 35, else Cold.
function analyzeLead(q, visitor) {
  const signals = []; let score = 0;
  const add = (n, why) => { if (n) { score += n; signals.push({ points: n, why }); } };
  add({ 'Under ₹50k': 8, '₹50k – ₹2L': 18, '₹2L – ₹5L': 26, '₹5L+': 32, 'Not sure yet': 6 }[q.budget] || 0, q.budget ? `Budget: ${q.budget}` : '');
  add({ 'As soon as possible': 20, 'Within a month': 16, '1–3 months': 10, 'Just exploring': 2 }[q.timeline] || 0, q.timeline ? `Timeline: ${q.timeline}` : '');
  add(q.email ? 8 : 0, 'Gave an email'); add(q.phone ? 10 : 0, 'Gave a phone number'); add(q.company ? 5 : 0, 'Named a company');
  const text = String(q.message || ''); const words = text.split(/\s+/).filter(Boolean).length;
  add(words > 40 ? 10 : words > 12 ? 5 : 0, words > 40 ? 'Detailed brief' : 'Brief with some detail');
  add(q.sector ? 4 : 0, q.sector ? `Clear need: ${(sectorById(q.sector) || {}).name || q.sector}` : '');
  if (q.kind === 'call') add(6, 'Asked for a call');
  if (visitor && (visitor.pages || 0) >= 4) add(4, `Browsed ${visitor.pages} pages`);
  if (visitor && (visitor.visits || 1) > 1) add(3, 'Returning visitor');
  if ((q.touches || 1) > 1) add(Math.min(6, (q.touches - 1) * 3), `Contacted us ${q.touches} times`);
  if (/test|asdf|hello world|lorem/i.test(text) && words < 6) add(-15, 'Looks like a test message');
  score = Math.max(0, Math.min(100, score));
  const grade = score >= 60 ? 'Hot' : score >= 35 ? 'Warm' : 'Cold';
  let value = null;
  try { // rough deal size from the same estimator the studio agent uses
    const svc = q.service || (sectorById(q.sector) || { services: ['Other'] }).services[0];
    const e = estimate({ title: '', details: text, service: svc, budget: q.budget });
    value = { total: e.total, range: e.range, label: `${inr(e.range[0])}–${inr(e.range[1])}`, service: e.service, budgetFit: e.budgetFit };
  } catch { /* pricing.json missing: no value */ }
  const nextAction = grade === 'Hot' ? (q.phone ? 'Call within 2 hours' : 'Reply within 2 hours with a call slot')
    : grade === 'Warm' ? 'Send a scoped quote within 1 working day' : 'Send portfolio links and follow up in a week';
  return { score, grade, signals, value, nextAction, analyzedAt: new Date().toISOString() };
}

// ---- guided intake in the assistant (stateless: the browser sends the draft back each turn) ----
const BUY = /\b(get (a |me a )?quote|quotation|estimate for|hire (you|your team)|start (a |my |our )?project|get started|proposal|(i|we) (need|want|would like)( to (build|make|get|create|develop))? (a|an|my|our|some)\b|looking for (a|an|someone)|build (me|us|my|our)|make (me|us) (a|an)|develop (a|an|my|our))/i;
const CANCEL = /^(cancel|stop|exit|quit|never ?mind|no thanks)\b/i;
const STEPS = ['sector', 'need', 'timeline', 'name', 'contact']; // no budget question: prices are agreed on a call
const QUESTIONS = {
  sector: { text: 'Happy to set that up. Which area is it in?', options: SECTORS.map(s => s.name) },
  need: { text: 'In a sentence or two, what should it do? Who is it for?' },
  budget: { text: 'Roughly what budget do you have in mind?', options: BUDGETS },
  timeline: { text: 'When do you need it?', options: TIMELINES },
  name: { text: 'What name should we use for you (and your company, if any)?' },
  contact: { text: 'Last one: your email or phone number, so the team can send the quote.' },
};
function wantsIntake(message) { return BUY.test(message) && !/\bjob|career|vacanc|intern|salary\b/i.test(message); }
function extract(d, message, step) {
  const m = String(message || '').trim();
  const email = (m.match(/[^\s@]+@[^\s@]+\.[^\s@]{2,}/) || [])[0]; if (email) d.email = email.toLowerCase();
  const phone = (m.match(/\+?\d[\d\s-]{7,}\d/) || [])[0]; if (phone) d.phone = phone.replace(/[\s-]/g, '');
  const sec = SECTORS.find(s => s.name.toLowerCase() === m.toLowerCase()) ? SECTORS.find(s => s.name.toLowerCase() === m.toLowerCase()).id : detectSector(m);
  if (sec && (!d.sector || step === 'sector')) d.sector = sec;
  const b = normBudget(step === 'budget' ? m : (/₹|rs\.?|inr|\$|dollar|lakh|lac|\bk\b|budget/i.test(m) ? m : '')); if (b) d.budget = b;
  // never ask the same question more than twice: keep their words and move on
  if (step === 'budget' && !d.budget && m) { d.budgetTries = (d.budgetTries || 0) + 1; if (d.budgetTries >= 2) { d.budget = 'Not sure yet'; d.need = ((d.need || '') + ' (Budget, in their words: ' + m.slice(0, 80) + ')').trim(); } }
  const tl = normTimeline(step === 'timeline' ? m : (/week|month|asap|urgent|soon|explor/i.test(m) ? m : '')); if (tl) d.timeline = tl;
  if (step === 'timeline' && !d.timeline && m) { d.timelineTries = (d.timelineTries || 0) + 1; if (d.timelineTries >= 2) { d.timeline = 'Just exploring'; d.need = ((d.need || '') + ' (Timeline, in their words: ' + m.slice(0, 80) + ')').trim(); } }
  if (step === 'need' && m.length > 3) d.need = m.slice(0, 1500);
  else if (!d.need && m.split(/\s+/).length >= 8) d.need = m.slice(0, 1500);
  if (step === 'name' && m.length > 1) { const [n, c] = m.split(/,| from | at | of /i).map(x => x.trim()); d.name = n.replace(/^(i am|i'm|my name is|this is)\s+/i, '').slice(0, 80); if (c) d.company = c.slice(0, 80); }
  if (step === 'sector' && !d.sector && m.length > 2) d.need = d.need || m; // didn't match a sector: keep it as the brief
  return d;
}
// returns { done, draft, ask, text, options }
function intakeTurn(draftIn, message, visitor) {
  const d = Object.assign({ step: '' }, draftIn || {});
  if (CANCEL.test(String(message).trim())) return { cancelled: true, text: 'No problem, I stopped. Ask me anything else.' };
  extract(d, message, d.step);
  if (visitor) { d.name = d.name || visitor.name; d.email = d.email || visitor.email; d.phone = d.phone || visitor.phone; d.company = d.company || visitor.company; }
  if (d.step === 'sector' && !d.sector) d.sectorTries = (d.sectorTries || 0) + 1;
  const missing = STEPS.find(s => s === 'contact' ? !(d.email || d.phone) : s === 'sector' ? !d.sector && (d.sectorTries || 0) < 2 : !d[s]);
  if (!missing) return { done: true, draft: d };
  d.step = missing; const q = QUESTIONS[missing];
  const prefix = missing === 'need' && d.sector ? `${(sectorById(d.sector) || {}).name}, got it. ` : '';
  return { done: false, draft: d, ask: missing, text: prefix + q.text, options: q.options || [] };
}
module.exports = { wordsToDigits, SECTORS, sectorById, detectSector, sectorOfService, BUDGETS, TIMELINES, normBudget, normTimeline, analyzeLead, intakeTurn, wantsIntake };
