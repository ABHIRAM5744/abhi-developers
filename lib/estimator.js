// Automatic project estimate from a client's request: service type, pages, ticked features and the
// free-text brief (keywords). Deterministic, so the same brief always gets the same numbers.
'use strict';
const fs = require('fs');
const path = require('path');
const PRICING_FILE = path.join(__dirname, '..', 'pricing.json');
// pricing.json is read once and re-read only when the file changes (checked at most once a second), instead of on every
// estimate. Found with Fast Anything: the per-call read was ~87% of lead-scoring time. Callers must not mutate the result.
let cache = null, cacheMtime = 0, checkedAt = 0;
function loadPricing() {
  const t = Date.now();
  if (cache && t - checkedAt < 1000) return cache;
  checkedAt = t;
  const m = fs.statSync(PRICING_FILE).mtimeMs;
  if (!cache || m !== cacheMtime) { cache = Object.freeze(JSON.parse(fs.readFileSync(PRICING_FILE, 'utf8'))); cacheMtime = m; }
  return cache;
}
const round = (n, to = 500) => Math.round(n / to) * to;
const inr = (n) => '₹' + Math.round(n).toLocaleString('en-IN');

function estimate(order, now = new Date()) {
  const P = loadPricing();
  const text = `${order.title || ''}\n${order.details || ''}`.toLowerCase();
  const service = P.base[order.service] ? order.service : (/app/.test(text) && /mobile|android|ios/.test(text) ? 'Mobile app' : /chatbot/.test(text) ? 'Chatbot' : /agent/.test(text) ? 'AI agent' : /app|portal|dashboard/.test(text) ? 'Web app' : /website|site|landing/.test(text) ? 'Website' : 'Other');
  const items = [{ key: 'base', label: P.base[service].label, cost: P.base[service].cost }];
  // pages
  const pageMatch = text.match(/(\d{1,3})\s*(?:pages?|screens?)/);
  const pages = +order.pages || (pageMatch ? +pageMatch[1] : (P.defaultPages[service] || 0));
  if (pages) items.push({ key: 'pages', label: `${P.perPage.label} x ${pages}`, cost: P.perPage.cost * pages });
  // features: ticked boxes + keywords in the brief
  const ticked = new Set(order.features || []);
  const detected = [];
  for (const [k, f] of Object.entries(P.features)) {
    const fromText = new RegExp(f.match, 'i').test(text);
    if (ticked.has(k) || fromText) {
      // don't double-charge AI for chatbot/agent projects or 3D for 3D projects
      if ((k === 'ai' && ['Chatbot', 'AI agent'].includes(service)) || (k === '3d' && service === '3D / interactive') || (k === 'admin' && service === 'Web app')) continue;
      items.push({ key: k, label: f.label, cost: f.cost, source: ticked.has(k) ? 'selected' : 'from brief' });
      if (!ticked.has(k)) detected.push(f.label);
    }
  }
  const platforms = order.platforms || [];
  if (service === 'Mobile app' && platforms.includes('android') && platforms.includes('ios')) items.push({ key: 'platforms', label: 'Android + iOS release', cost: 28000 });
  if (/(arabic|urdu|hebrew)/.test(text) || (order.languages || []).includes('ar')) items.push({ key: 'rtl', label: 'Right-to-left (Arabic) layout', cost: 9000 });
  items.push({ key: 'qa', label: 'Testing, launch and 30 days of support', cost: 0 });
  let subtotal = items.reduce((a, i) => a + i.cost, 0);
  items[items.length - 1].cost = round(subtotal * .1); subtotal += items[items.length - 1].cost;

  const hours = Math.round(subtotal / P.hourlyRate);
  const devs = hours > 260 ? 2 : 1;
  let weeks = Math.max(1, Math.ceil(hours / (P.hoursPerWeekPerDev * devs)));
  // deadline / rush
  let rush = null;
  if (order.deadline) {
    const d = new Date(order.deadline); const available = Math.floor((d - now) / (7 * 864e5));
    if (!isNaN(available) && available < weeks) {
      rush = { requestedWeeks: Math.max(0, available), normalWeeks: weeks, fee: round(subtotal * P.rushFee) };
      if (available >= Math.ceil(weeks * .6)) { items.push({ key: 'rush', label: 'Priority delivery (extra developer time)', cost: rush.fee }); subtotal += rush.fee; weeks = Math.max(1, available); }
    }
  }
  const total = round(subtotal, 1000);
  const range = [round(total * (1 - P.rangeSpread), 1000), round(total * (1 + P.rangeSpread), 1000)];
  // budget fit
  const budgetMax = { 'Under ₹50k': 50000, '₹50k – ₹2L': 200000, '₹2L – ₹5L': 500000, '₹5L+': Infinity }[order.budget];
  const budgetFit = budgetMax === undefined ? 'unknown' : total <= budgetMax ? 'within budget' : 'above stated budget';
  // milestones spread across the timeline
  const msNames = ['Discovery and scope sign-off', 'Design approved', 'Core build and beta', 'Testing and fixes', 'Launch and handover'];
  const milestones = msNames.map((name, i) => ({ name, week: Math.max(1, Math.round((i + 1) / msNames.length * weeks)) }));
  const payments = P.paymentSchedule.map(p => ({ ...p, amount: round(total * p.pct / 100, 100) }));
  payments[payments.length - 1].amount = total - payments.slice(0, -1).reduce((a, p) => a + p.amount, 0);
  const maintenance = P.maintenance[service] || P.maintenance.default;
  const assumptions = [
    'Content (text, images, logos) is provided by the client before the design stage.',
    'Two rounds of revisions per milestone are included.',
    'Third-party costs (domain, hosting, paid APIs, app store fees) are billed at cost.',
    P.gstNote,
  ];
  if (detected.length) assumptions.push(`Detected from the brief: ${detected.join(', ')}. Remove any that are not needed.`);
  if (rush && rush.requestedWeeks < Math.ceil(rush.normalWeeks * .6)) assumptions.push(`The requested deadline (${rush.requestedWeeks} weeks) is too short for this scope; the realistic timeline is ${rush.normalWeeks} weeks. Consider a smaller first release.`);
  return { service, pages, items, subtotal, total, range, hours, devs, weeks, rush, budgetFit, milestones, payments, maintenance, assumptions,
    currency: P.currency, createdAt: now.toISOString(), version: 1,
    summary: `${service}${pages ? `, ${pages} pages` : ''}: about ${inr(total)} (${inr(range[0])}–${inr(range[1])}), ${weeks} week${weeks > 1 ? 's' : ''} with ${devs} developer${devs > 1 ? 's' : ''}. ${budgetFit === 'unknown' ? '' : 'Budget: ' + budgetFit + '.'}` };
}
module.exports = { estimate, inr };
