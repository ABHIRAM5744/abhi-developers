// Team insights model. Learns from what each team member does inside the portals (tasks, chat replies, studio-agent
// use, sign-ins) — nothing outside the website is tracked. Zero dependencies, deterministic, explainable:
//   1. weekly feature vectors per person (last 12 weeks), standardised across the team
//   2. k-means (k-means++ start, seeded) groups people by work style
//   3. a personal baseline per feature flags unusual weeks (z-score), plus a few plain rules
//   4. a least-squares line through the weekly output index gives the trend and next week's forecast
'use strict';
const WEEK = 7 * 864e5, WEEKS = 12;
const FEATURES = [
  { key: 'actions', label: 'Portal actions', w: .15 },
  { key: 'activeDays', label: 'Active days', w: .10 },
  { key: 'tasksDone', label: 'Tasks completed', w: .30 },
  { key: 'hours', label: 'Hours logged', w: .15 },
  { key: 'messages', label: 'Client messages sent', w: .20 },
  { key: 'replyMins', label: 'Reply time (minutes)', w: -.10 },
  { key: 'agentRuns', label: 'Studio agent runs', w: .10 },
  { key: 'afterHours', label: 'Share of work after hours', w: 0 },
  { key: 'signInIssues', label: 'Failed sign-ins', w: 0 },
];
const IST = 5.5 * 36e5;
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
const std = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(mean(a.map(x => (x - m) ** 2))); };
const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
const r1 = n => Math.round(n * 10) / 10;

function weeklyFeatures(db, user, nowMs) {
  const rows = Array.from({ length: WEEKS }, () => ({ actions: 0, days: new Set(), tasksDone: 0, hours: 0, messages: 0, replies: [], agentRuns: 0, after: 0, signInIssues: 0 }));
  const bucket = iso => { const b = Math.floor((nowMs - Date.parse(iso)) / WEEK); return b >= 0 && b < WEEKS ? rows[b] : null; };
  for (const e of db.events) {
    if (e.actor && e.actor.id === user.id && !/^(track|auth)\./.test(e.type)) {
      const r = bucket(e.ts); if (!r) continue; r.actions++; r.days.add(e.ts.slice(0, 10));
      const h = new Date(Date.parse(e.ts) + IST).getUTCHours(); if (h < 9 || h >= 20) r.after++;
    } else if (e.type === 'auth.failed' && e.meta && String(e.meta.email || '').toLowerCase() === user.email) { const r = bucket(e.ts); if (r) r.signInIssues++; }
  }
  for (const t of db.tasks) if (t.assignee === user.id && t.status === 'done' && t.doneAt) { const r = bucket(t.doneAt); if (r) { r.tasksDone++; r.hours += t.hours || 0; } }
  for (const a of db.agentRuns) if (a.by === user.id) { const r = bucket(a.at); if (r) r.agentRuns++; }
  // messages and reply time: minutes from a client's message to this person's next message in the same thread
  const byThread = new Map();
  for (const m of db.messages) { if (!byThread.has(m.threadId)) byThread.set(m.threadId, []); byThread.get(m.threadId).push(m); }
  for (const list of byThread.values()) {
    let waiting = null;
    for (const m of list) {
      if (m.fromRole === 'client') { waiting = waiting || m; continue; }
      if (m.from !== user.id) { if (m.fromRole !== 'agent') waiting = null; continue; }
      const r = bucket(m.at); if (r) { r.messages++; if (waiting) r.replies.push((Date.parse(m.at) - Date.parse(waiting.at)) / 6e4); }
      waiting = null;
    }
  }
  return rows.map(r => ({ actions: r.actions, activeDays: r.days.size, tasksDone: r.tasksDone, hours: r1(r.hours), messages: r.messages,
    replyMins: r.replies.length ? Math.round(median(r.replies)) : null, agentRuns: r.agentRuns, afterHours: r.actions ? r1(r.after / r.actions * 100) / 100 : 0, signInIssues: r.signInIssues }));
}

function rng(seed) { let s = seed >>> 0 || 1; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; }
const dist2 = (a, b) => a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0);
function kmeans(points, k, log) {
  const rand = rng(42); if (!points.length) return { centroids: [], assign: [], iterations: 0, inertia: 0 };
  k = Math.min(k, points.length);
  const centroids = [points[Math.floor(rand() * points.length)].slice()];
  while (centroids.length < k) { // k-means++ start
    const d = points.map(p => Math.min(...centroids.map(c => dist2(p, c)))), tot = d.reduce((a, b) => a + b, 0);
    if (!tot) { centroids.push(points[centroids.length].slice()); continue; }
    let x = rand() * tot, i = 0; while ((x -= d[i]) > 0 && i < d.length - 1) i++; centroids.push(points[i].slice());
  }
  let assign = [], it = 0, inertia = 0;
  for (; it < 50; it++) {
    const next = points.map(p => centroids.reduce((bi, c, i) => dist2(p, c) < dist2(p, centroids[bi]) ? i : bi, 0));
    inertia = points.reduce((s, p, i) => s + dist2(p, centroids[next[i]]), 0);
    log.push({ iteration: it + 1, inertia: Math.round(inertia * 1000) / 1000 });
    const same = next.every((x, i) => x === assign[i]); assign = next; if (same) break;
    centroids.forEach((c, ci) => { const mem = points.filter((_, i) => assign[i] === ci); if (mem.length) c.forEach((_, d) => { c[d] = mean(mem.map(p => p[d])); }); });
  }
  return { centroids, assign, iterations: it + 1, inertia };
}
function styleName(c) {
  const v = Object.fromEntries(FEATURES.map((f, i) => [f.key, c[i]]));
  if (Object.values(v).every(x => x < -.3)) return { name: 'Light activity', note: 'Below the team on most measures in the last 4 weeks.' };
  const cands = [['Builder', 'Most of the output is completed tasks and logged hours.', v.tasksDone + v.hours],
    ['Client-facing', 'Spends most effort in client chat and replies quickly.', v.messages - v.replyMins],
    ['Automation-heavy', 'Leans on the studio agent for estimates, documents and replies.', v.agentRuns * 1.5],
    ['All-rounder', 'Steady across tasks, chat and the portal.', v.actions + v.activeDays * .5],
    ['After-hours worker', 'A large share of activity happens outside 9:00–20:00 IST.', v.afterHours * 1.2]];
  cands.sort((a, b) => b[2] - a[2]); return { name: cands[0][0], note: cands[0][1] };
}
function linreg(ys) { const n = ys.length, xs = ys.map((_, i) => i - (n - 1)); const mx = mean(xs), my = mean(ys);
  const sxx = xs.reduce((s, x) => s + (x - mx) ** 2, 0) || 1, slope = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / sxx;
  return { slope, next: my + slope * (1 - mx) }; }

function train(db, { nowMs = Date.now(), by = 'Scheduled' } = {}) {
  const t0 = Date.now(), log = [];
  const staff = db.users.filter(u => u.role === 'employee' && u.active !== false && !u.pending);
  const per = staff.map(u => ({ user: u, weeks: weeklyFeatures(db, u, nowMs) }));
  // fill missing reply times with the team median so k-means has full vectors
  const allReplies = per.flatMap(p => p.weeks.map(w => w.replyMins).filter(x => x != null)), replyFill = median(allReplies) ?? 60;
  const vec = w => FEATURES.map(f => f.key === 'replyMins' ? (w.replyMins ?? replyFill) : w[f.key]);
  const samples = per.flatMap(p => p.weeks.map(vec));
  const mu = FEATURES.map((_, i) => mean(samples.map(s => s[i]))), sd = FEATURES.map((_, i) => std(samples.map(s => s[i])) || 1);
  const z = v => v.map((x, i) => (x - mu[i]) / sd[i]);
  log.push({ step: `Built ${samples.length} weekly samples from ${staff.length} team member${staff.length === 1 ? '' : 's'} × ${WEEKS} weeks` });
  const score = w => { const zz = z(vec(w)); const active = w.actions + w.tasksDone + w.messages + w.agentRuns > 0;
    return active ? Math.max(0, Math.min(100, Math.round(50 + 15 * FEATURES.reduce((s, f, i) => s + f.w * zz[i], 0)))) : 0; };
  const recent = per.map(p => { const w4 = p.weeks.slice(0, 4); return z(FEATURES.map((f, i) => mean(w4.map(w => vec(w)[i])))); });
  const km = kmeans(recent, Math.min(3, Math.max(1, staff.length)), log);
  log.push({ step: `k-means settled after ${km.iterations} iteration${km.iterations === 1 ? '' : 's'}` });
  const styles = km.centroids.map(styleName);
  const teamAvg = Object.fromEntries(FEATURES.map((f, i) => [f.key, r1(mean(per.map(p => mean(p.weeks.slice(0, 4).map(w => vec(w)[i])))))]));
  const employees = per.map((p, idx) => {
    const scores = p.weeks.map(score).reverse(); // oldest → newest
    const tr = linreg(scores.slice(-8)), cur = p.weeks[0];
    const flags = [], histActive = p.weeks.slice(1).filter(w => w.actions > 0);
    if (!cur.actions && histActive.length >= 3) flags.push({ level: 'warn', feature: 'Activity', text: `No portal activity this week (usually about ${Math.round(mean(histActive.map(w => w.actions)))} actions a week).` });
    else FEATURES.forEach((f, i) => { if (['afterHours', 'signInIssues'].includes(f.key)) return;
      const hist = p.weeks.slice(1).filter(w => w.actions > 0).map(w => vec(w)[i]); if (hist.length < 3) return;
      const m = mean(hist), s = Math.max(std(hist), Math.abs(m) * .15, 1), zz = (vec(cur)[i] - m) / s;
      if (Math.abs(zz) >= 2) flags.push({ level: f.key === 'replyMins' ? (zz > 0 ? 'warn' : 'good') : (zz < 0 ? 'warn' : 'good'), feature: f.label, z: r1(zz),
        text: `${f.label}: ${vec(cur)[i]} this week vs a usual ${r1(m)} (${zz > 0 ? '+' : ''}${r1(zz)}σ)` }); });
    if (cur.signInIssues >= 3) flags.push({ level: 'alert', feature: 'Security', text: `${cur.signInIssues} failed sign-ins on this account this week. Check it was them.` });
    if (cur.afterHours > .5 && cur.actions >= 10) flags.push({ level: 'warn', feature: 'Workload', text: `${Math.round(cur.afterHours * 100)}% of this week's work was after hours.` });
    const openTasks = db.tasks.filter(t => t.assignee === p.user.id && t.status !== 'done').length;
    if (!cur.actions && openTasks && !flags.length) flags.push({ level: 'warn', feature: 'Activity', text: `No portal activity in 7 days with ${openTasks} open task${openTasks > 1 ? 's' : ''}.` });
    const r4 = Object.fromEntries(FEATURES.map((f, i) => [f.key, r1(mean(p.weeks.slice(0, 4).map(w => vec(w)[i])))]));
    const tips = [];
    if (r4.replyMins > teamAvg.replyMins * 1.5 && r4.messages) tips.push('Replies to clients take longer than the team average. Check chats twice a day.');
    if (r4.tasksDone < teamAvg.tasksDone * .6) tips.push('Fewer tasks closed than the team average. Split big tasks into smaller ones and mark them done as you go.');
    if (!r4.hours && r4.tasksDone) tips.push('Tasks are being closed without hours. Log hours so estimates get more accurate.');
    if (!r4.agentRuns) tips.push('Try the studio agent for first-draft estimates and replies.');
    if (r4.afterHours > .4) tips.push('A lot of work happens late. Talk to the admin if the workload is too high.');
    return { id: p.user.id, name: p.user.name, email: p.user.email, title: p.user.title || '', score: scores[scores.length - 1], scores,
      ...(scores.slice(-8).filter(x => x > 0).length >= 3 ? { trend: r1(tr.slope), forecast: Math.max(0, Math.min(100, Math.round(tr.next))) } : { trend: 0, forecast: null, needsHistory: true }), style: styles[km.assign[idx]] || null, cluster: km.assign[idx] ?? null,
      last4: r4, thisWeek: { ...cur }, flags, tips: tips.slice(0, 3), openTasks };
  });
  log.push({ step: `Scored ${employees.length} people, ${employees.reduce((s, e) => s + e.flags.length, 0)} flag(s) raised` });
  return { trainedAt: new Date(nowMs).toISOString(), by, ms: Date.now() - t0, samples: samples.length, weeks: WEEKS,
    features: FEATURES.map(f => ({ key: f.key, label: f.label, weight: f.w })), norm: { mean: mu.map(r1), std: sd.map(r1) },
    clusters: km.centroids.map((c, i) => ({ ...styles[i], members: employees.filter(e => e.cluster === i).map(e => e.name) })),
    iterations: km.iterations, inertia: r1(km.inertia), log, teamAvg, employees };
}
module.exports = { train, FEATURES };
