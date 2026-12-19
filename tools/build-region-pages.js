// Builds the "work with us" pages for each region into public/hire/ (run: node tools/build-region-pages.js).
// Edit the REGIONS data below, run the script, then update.bat. Pages reuse the site's normal header, footer and styles.
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), OUT = path.join(ROOT, 'public', 'hire');
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const SERVICES = [
  ['Websites', 'Fast business websites, landing pages and 3D product pages that load quickly on any phone.'],
  ['Web and mobile apps', 'Portals, dashboards, booking systems and Android/iPhone apps with real logins and databases.'],
  ['AI chatbots and agents', 'Assistants trained on your own documents, and agents that book, search, report and follow up.'],
  ['Automation', 'Connect your CRM, email, WhatsApp, sheets and payments so routine work runs on its own.'],
  ['Cybersecurity', 'Security reviews, hardening and monitoring by a CEH-certified engineer, including AI red-teaming.'],
];

const REGIONS = [
  { slug: 'usa-canada', name: 'USA and Canada', short: 'US and Canadian',
    title: 'Software development for US and Canadian businesses', seoTitle: 'Software development for the US and Canada',
    lede: 'A founder-led studio in India that builds websites, apps, AI agents and automations for businesses in the United States and Canada, with your mornings covered for live calls.',
    hours: 'Live calls in your morning: 8 to 11 a.m. Eastern (5 to 8 a.m. Pacific) overlaps with our evening in India. Work continues while you sleep, so updates are waiting when you start your day.',
    privacy: 'We build with privacy laws such as the CCPA/CPRA in mind: clear consent on forms, only the data you need, encryption and access control by default. We sign an NDA before you share anything confidential.',
    money: 'Quotes and invoices in US or Canadian dollars, paid by milestone through international bank transfer or a payment platform agreed in the contract.',
    extra: 'Remote-first by design: weekly demos in your own client portal, a shared chat with the people building your product, and written updates you can forward to your team.',
    tz: 'America/New_York' },
  { slug: 'uk', name: 'United Kingdom', short: 'UK',
    title: 'Software development for UK businesses',
    lede: 'Websites, apps, AI chatbots and automation for UK companies, built by a small senior team in India that shares most of your working day.',
    hours: 'Our afternoon is your morning: from 9 a.m. to about 2 p.m. UK time we are online together, and evening calls can be arranged.',
    privacy: 'Built for UK GDPR and the Data Protection Act 2018: lawful forms with consent, data kept to a minimum, encryption, access logs and a data processing agreement when we handle personal data for you.',
    money: 'Quotes and invoices in pounds sterling, paid by milestone. You get a written estimate and agreement before any work starts.',
    extra: 'Plain-English updates, weekly demos in your client portal, and the same people from first call to launch and support.',
    tz: 'Europe/London' },
  { slug: 'europe', name: 'Europe', short: 'European',
    title: 'Software development for businesses in Europe', seoTitle: 'Software development for Europe',
    lede: 'A founder-led studio building websites, web and mobile apps, AI agents and automation for companies across the EU, with GDPR built into every project.',
    hours: 'Our working day overlaps with yours every morning: about 9 a.m. to 3 p.m. Central European Time.',
    privacy: 'GDPR by design: consent and lawful basis on every form, data minimisation, encryption at rest, access control, deletion on request, and a data processing agreement (DPA) when we process personal data for you.',
    money: 'Quotes and invoices in euros, paid by milestone, with a written agreement before work starts.',
    extra: 'Multilingual sites are part of what we do: this website itself runs in nine languages, including German, French and Spanish.',
    tz: 'Europe/Berlin' },
  { slug: 'australia', name: 'Australia and New Zealand', short: 'Australian and New Zealand',
    title: 'Software development for Australian and New Zealand businesses', seoTitle: 'Software development for Australia and NZ',
    lede: 'Websites, apps, AI chatbots and automations for businesses in Australia and New Zealand, from a team whose morning is your afternoon.',
    hours: 'Your afternoon is our morning: from about 2 p.m. to 6 p.m. Sydney time we are online together, so questions are answered the same day.',
    privacy: 'We follow the Australian Privacy Principles and New Zealand Privacy Act 2020 in what we build: consent on forms, only the data you need, encryption and access control.',
    money: 'Quotes and invoices in Australian or New Zealand dollars, paid by milestone, with a written agreement first.',
    extra: 'Weekly demos and progress in your own client portal, so you always know where the project stands.',
    tz: 'Australia/Sydney' },
  { slug: 'uae-gulf', name: 'UAE and the Gulf', short: 'UAE and Gulf',
    title: 'Software development for businesses in the UAE and the Gulf', seoTitle: 'Software development for the UAE and Gulf',
    lede: 'Bilingual English and Arabic websites, apps, AI agents and IT security for companies in the UAE, Saudi Arabia, Qatar, Oman, Bahrain and Kuwait, from a founder who has worked on-site in Abu Dhabi.',
    hours: 'Almost the same working day: India is only 1.5 hours ahead of the UAE, so we are online through your whole business day.',
    privacy: 'Built with the UAE Personal Data Protection Law and Saudi PDPL in mind: consent, data minimisation, encryption and access control, plus security hardening and monitoring.',
    money: 'Quotes and invoices in AED or USD, paid by milestone, with a written agreement before work starts.',
    extra: 'Experience in the region: we built and maintain the bilingual English/Arabic website and IT security for Red Sea Eagle Electromechanical Contracting in Abu Dhabi, and every site we build can run right-to-left in Arabic.',
    tz: 'Asia/Dubai' },
  { slug: 'india', name: 'India', short: 'Indian',
    title: 'Website, app and AI development for businesses in India', seoTitle: 'Website, app and AI development in India',
    lede: 'Websites, web and mobile apps, WhatsApp chatbots, AI agents and automation for Indian businesses, with clear written quotes and the same team from start to finish.',
    hours: 'Same time zone: we work your hours, and calls in English, Telugu or Hindi are easy to arrange.',
    privacy: 'Built for the Digital Personal Data Protection Act, 2023: consent notices, purpose-limited data, encryption and access control.',
    money: 'Quotes and invoices in rupees, paid by milestone, with a written agreement before work starts.',
    extra: 'Sites in English plus Telugu, Hindi and other languages, UPI and Razorpay payments, and WhatsApp integration where your customers already are.',
    tz: 'Asia/Kolkata' },
];

const head = (title, desc, canon) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} — Abhi Developers</title>
<meta name="description" content="${esc(desc)}">
<meta name="theme-color" content="#000000">
<link rel="icon" href="/img/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="preload" as="style" href="https://fonts.googleapis.com/css2?family=Anton&family=Manrope:wght@400;500;600;700;800&display=swap" data-async-css><noscript><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Anton&family=Manrope:wght@400;500;600;700;800&display=swap"></noscript>
<link rel="modulepreload" href="/js/site.js"><link rel="modulepreload" href="/js/i18n.js">
<link rel="stylesheet" href="/css/site.css">
<script>(function(h){h.classList.add("is-loading");try{if(sessionStorage.getItem("ad.loaded"))h.classList.add("quick-load");var p=localStorage.getItem("ad.palette"),t=localStorage.getItem("ad.theme");if(p)h.dataset.palette=p;if(t)h.dataset.theme=t}catch(e){}})(document.documentElement)</script>
<meta property="og:type" content="website"><meta property="og:site_name" content="Abhi Developers"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${esc(desc)}">
</head>
<body>
<div class="loader" id="loader" aria-hidden="true"><div class="ld-curtain"></div><div class="ld-inner"><svg class="ld-mark" viewBox="0 0 120 120"><rect class="ld-box" x="6" y="6" width="108" height="108" rx="26"/><g class="ld-ad" fill-rule="evenodd" transform="translate(2.143 2.143) scale(1.9286) translate(-1 -2)"><path d="M10 45 L18.2 19 H23.8 L32 45 H25.6 L24.1 40 H17.9 L16.4 45 Z M19.63 34.5 H22.37 L21 30.15 Z"/><path d="M35 19 H41 A13 13 0 0 1 41 45 H35 Z M41.4 25.4 H41 A6.6 6.6 0 0 1 41 38.6 H41.4 Z"/></g></svg><div class="ld-bar"><i></i></div><div class="ld-pct">0</div></div></div>
<a class="sr-only" href="#main">Skip to content</a>
<header class="site-header"></header>
<main id="main">
`;
const tail = `</main>
<script type="module">
import { boot } from '/js/site.js';
await boot();
</script>
</body>
</html>
`;
const services = `<section class="block" style="padding-top:1rem" aria-labelledby="h-svc"><div class="wrap"><h2 id="h-svc">What we build</h2><div class="profile-grid">${SERVICES.map(([n, d]) => `<article class="profile-card"><h3>${esc(n)}</h3><p>${esc(d)}</p></article>`).join('')}</div></div></section>`;
const cta = (txt) => `<section class="block band-taxi halftone"><div class="wrap" style="display:flex;flex-wrap:wrap;gap:2rem;align-items:end;justify-content:space-between">
  <div><h2>${esc(txt)}</h2><p style="font-weight:700">Tell us what you need. You get a written estimate and plan, usually within one working day.</p></div>
  <div style="display:flex;gap:.75rem;flex-wrap:wrap"><a class="btn btn-ink" href="/start">Get a written estimate</a><a class="btn" href="/book">Book a free call</a></div></div></section>`;

fs.mkdirSync(OUT, { recursive: true });
for (const r of REGIONS) {
  const ld = { '@context': 'https://schema.org', '@type': 'ProfessionalService', name: 'Abhi Developers', description: r.lede, areaServed: r.name,
    serviceType: SERVICES.map(s => s[0]), url: `/hire/${r.slug}` };
  const html = head(r.seoTitle || r.title, r.lede, `/hire/${r.slug}`) +
`<header class="page-head wrap"><div><p class="lede" style="margin:0 0 .5rem"><a href="/hire/">Work with us from anywhere</a> / ${esc(r.name)}</p><h1>${esc(r.title)}</h1><p class="lede">${esc(r.lede)}</p></div></header>
<section class="block band-ink" aria-labelledby="h-why"><div class="wrap"><h2 id="h-why" style="color:var(--taxi)">Working together from ${esc(r.name)}</h2>
  <ul class="values">
    <li><b>Hours that overlap</b><p>${esc(r.hours)}</p></li>
    <li><b>Privacy and security</b><p>${esc(r.privacy)}</p></li>
    <li><b>Clear quotes and payments</b><p>${esc(r.money)}</p></li>
    <li><b>How we work with ${esc(r.short)} clients</b><p>${esc(r.extra)}</p></li>
  </ul></div></section>
${services}
<section class="block" style="padding-top:1rem" aria-labelledby="h-how"><div class="wrap"><h2 id="h-how">How a project runs</h2><ul class="values">
  <li><b>1. Talk</b><p>A short call or message about the problem you want solved. No cost, no commitment.</p></li>
  <li><b>2. Plan</b><p>A written scope, milestone plan, price and timeline. You approve it before work starts.</p></li>
  <li><b>3. Build</b><p>Weekly demos in your client portal and a direct chat with the people building it.</p></li>
  <li><b>4. Launch and support</b><p>We deploy, hand over the code (it is yours on full payment) and stay for fixes and maintenance.</p></li>
</ul><p><a href="/projects">See our work</a> · <a href="/about">Who we are</a></p></div></section>
${cta(`Planning a project in ${r.name}?`)}
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>
` + tail;
  fs.writeFileSync(path.join(OUT, r.slug + '.html'), html);
}
// index page listing all regions
const idx = head('Work with us from anywhere', 'Abhi Developers builds websites, apps, AI agents and automations for businesses worldwide: USA, Canada, UK, Europe, Australia, the UAE and Gulf, and India.', '/hire/') +
`<header class="page-head wrap"><div><h1>Work with us from anywhere</h1><p class="lede">We are a founder-led studio in India working with businesses worldwide. Pick your region to see working hours, privacy rules and how quotes and payments work for you.</p></div></header>
<section class="block" style="padding-top:1rem"><div class="wrap"><div class="profile-grid">${REGIONS.map(r => `<article class="profile-card"><h3><a href="/hire/${r.slug}">${esc(r.name)}</a></h3><p>${esc(r.hours)}</p></article>`).join('')}</div></div></section>
${services}
${cta('Wherever you are, start with a free call')}
` + tail;
fs.writeFileSync(path.join(OUT, 'index.html'), idx);
console.log('built', REGIONS.length + 1, 'pages in public/hire/');
module.exports = { REGIONS };
