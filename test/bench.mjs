// Repeatable workload for profiling (Fast Anything): the CPU-heavy parts of the site with fixed inputs.
// Prints a deterministic digest so an optimisation can be checked for identical output.
import { createRequire } from 'node:module'; import { createHash } from 'node:crypto';
const require = createRequire(import.meta.url);
const A = require('../lib/agency.js'), L = require('../lib/leads.js'), ML = require('../lib/ml.js');
const briefs = ['We run a dental clinic and need a website where patients book appointments online, pay a deposit, get WhatsApp reminders; admin dashboard; 8 pages; budget 1.5 lakh within a month',
  'Grocery delivery app for Android and iPhone with UPI payments, live map tracking and push notifications, budget 3 lakh in 2 months',
  'AI chatbot on WhatsApp answering admission questions from our prospectus PDFs in Telugu and English, budget 80k',
  'Security review and penetration test of our e-commerce site and API, urgent, we launch next week',
  'When a Razorpay payment arrives create an invoice in Zoho and send it on WhatsApp, plus a daily Google Sheets report',
  'Multi-tenant SaaS HR platform with employee login, roles, leave management, payroll reports and monthly subscription, 10 lakh, timeline 6 months',
  'Simple 5 page portfolio website for my photography with a gallery and contact form, under 50k',
  'Internal CRM dashboard for our sales team with lead tracking, reports and Tally integration'];
const h = createHash('sha256'); let n = 0;
for (let i = 0; i < 400; i++) for (const b of briefs) { const s = A.rulesRequirements(b + (i % 7 ? '' : ' with SEO')); const e = A.estimateFrom(s); h.update(s.projectType + s.features.join() + e.expected + e.min + e.max + e.totalHours); n++; }
for (let i = 0; i < 3000; i++) { const q = { budget: L.BUDGETS[i % 5], timeline: L.TIMELINES[i % 4], email: i % 2 ? 'a@b.co' : '', phone: i % 3 ? '9999999999' : '', message: briefs[i % briefs.length], sector: L.detectSector(briefs[i % briefs.length]), kind: i % 9 ? 'message' : 'call', touches: 1 + i % 3 };
  const r = L.analyzeLead(q, { pages: i % 6, visits: 1 + i % 2 }); h.update(r.score + r.grade); }
// team insights on a fixed synthetic team: 12 people, 12 weeks of events, tasks, chats and agent runs
const NOW = Date.parse('2026-12-01T12:00:00Z'), D = 864e5, iso = t => new Date(t).toISOString();
const db = { users: [], events: [], tasks: [], messages: [], agentRuns: [] }; let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
for (let u = 0; u < 12; u++) db.users.push({ id: 'u' + u, role: 'employee', name: 'E' + u, email: `e${u}@x.in`, active: true });
for (let d = 0; d < 84; d++) for (let u = 0; u < 12; u++) { const day = NOW - d * D;
  for (let k = 0; k < 1 + Math.floor(rnd() * 12); k++) db.events.push({ ts: iso(day - rnd() * 12 * 36e5), type: rnd() < .2 ? 'track.view' : 'task.update', actor: { id: 'u' + u } });
  if (rnd() < .4) db.tasks.push({ assignee: 'u' + u, status: 'done', doneAt: iso(day - 36e5), hours: Math.round(rnd() * 6) });
  if (rnd() < .5) { const t = day - 5 * 36e5, th = 't' + (u % 5); db.messages.push({ threadId: th, from: 'c', fromRole: 'client', at: iso(t) }); db.messages.push({ threadId: th, from: 'u' + u, fromRole: 'employee', at: iso(t + rnd() * 90 * 6e4) }); }
  if (rnd() < .3) db.agentRuns.push({ by: 'u' + u, at: iso(day - 2 * 36e5) }); }
db.events.sort((a, b) => a.ts.localeCompare(b.ts)); db.messages.sort((a, b) => a.at.localeCompare(b.at));
for (let r = 0; r < 6; r++) { const m = ML.train(db, { nowMs: NOW, by: 'bench' }); h.update(JSON.stringify(m.employees.map(e => [e.score, e.trend, e.forecast, e.style && e.style.name, e.flags.length]))); }
console.log(`briefs=${n} leads=3000 events=${db.events.length} digest=${h.digest('hex').slice(0, 16)}`);
