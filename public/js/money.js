// Prices in the visitor's own currency. Our prices are set in Indian rupees (₹); a visitor in the USA sees dollars,
// in the UK pounds, in the UAE dirhams and so on. The country is guessed from the browser's time zone (or language),
// rates come from /api/fx (refreshed twice a day on the server). Any "₹…" amount in the page text is shown converted;
// form values and stored data stay in rupees. Add ?cur=USD (or INR, EUR…) to the address to pick a currency by hand.
const TZ = { 'Asia/Kolkata': 'IN', 'Asia/Calcutta': 'IN', 'Asia/Dubai': 'AE', 'Asia/Riyadh': 'SA', 'Asia/Qatar': 'QA', 'Asia/Kuwait': 'KW', 'Asia/Muscat': 'OM', 'Asia/Bahrain': 'BH',
  'Europe/London': 'GB', 'Europe/Dublin': 'IE', 'Asia/Singapore': 'SG', 'Asia/Kuala_Lumpur': 'MY', 'Asia/Colombo': 'LK', 'Asia/Kathmandu': 'NP', 'Asia/Dhaka': 'BD', 'Asia/Karachi': 'PK',
  'Asia/Tokyo': 'JP', 'Asia/Shanghai': 'CN', 'Asia/Hong_Kong': 'HK', 'Pacific/Auckland': 'NZ', 'Africa/Johannesburg': 'ZA', 'Africa/Lagos': 'NG', 'Africa/Nairobi': 'KE', 'America/Toronto': 'CA', 'America/Vancouver': 'CA', 'America/Sao_Paulo': 'BR', 'America/Mexico_City': 'MX' };
const CUR = { IN: 'INR', US: 'USD', CA: 'CAD', GB: 'GBP', IE: 'EUR', DE: 'EUR', FR: 'EUR', ES: 'EUR', IT: 'EUR', NL: 'EUR', BE: 'EUR', AT: 'EUR', PT: 'EUR', FI: 'EUR', GR: 'EUR',
  AE: 'AED', SA: 'SAR', QA: 'QAR', KW: 'KWD', OM: 'OMR', BH: 'BHD', SG: 'SGD', MY: 'MYR', AU: 'AUD', NZ: 'NZD', LK: 'LKR', NP: 'NPR', BD: 'BDT', PK: 'PKR', JP: 'JPY', CN: 'CNY', HK: 'HKD', ZA: 'ZAR', NG: 'NGN', KE: 'KES', BR: 'BRL', MX: 'MXN', CH: 'CHF', SE: 'SEK', NO: 'NOK', DK: 'DKK', PL: 'PLN' };
// used only until the live rates arrive (1 INR in each currency, approximate)
const FALLBACK = { INR: 1, USD: .0117, EUR: .0108, GBP: .0092, AED: .043, SAR: .044, QAR: .0426, KWD: .0036, OMR: .0045, BHD: .0044, SGD: .0157, MYR: .052, AUD: .0178, NZD: .0196, CAD: .0161, LKR: 3.5, NPR: 1.6, BDT: 1.42, PKR: 3.27, JPY: 1.75, CNY: .085, HKD: .091, ZAR: .21, NGN: 18, KES: 1.51, BRL: .064, MXN: .21, CHF: .0103, SEK: .121, NOK: .124, DKK: .081, PLN: .046 };
function country() {
  try { const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; if (TZ[tz]) return TZ[tz]; if (/^America\/(New_York|Chicago|Denver|Los_Angeles|Phoenix|Anchorage|Detroit|Indiana|Kentucky|Boise)/.test(tz) || tz === 'Pacific/Honolulu') return 'US';
    if (/^Europe\//.test(tz)) return ({ 'Europe/Berlin': 'DE', 'Europe/Paris': 'FR', 'Europe/Madrid': 'ES', 'Europe/Rome': 'IT', 'Europe/Amsterdam': 'NL', 'Europe/Brussels': 'BE', 'Europe/Vienna': 'AT', 'Europe/Lisbon': 'PT', 'Europe/Zurich': 'CH', 'Europe/Stockholm': 'SE', 'Europe/Oslo': 'NO', 'Europe/Copenhagen': 'DK', 'Europe/Warsaw': 'PL', 'Europe/Helsinki': 'FI', 'Europe/Athens': 'GR' })[tz] || 'DE';
    if (/^Australia\//.test(tz)) return 'AU'; } catch { /* ignore */ }
  const m = /-([A-Z]{2})$/.exec(navigator.language || ''); return m ? m[1] : 'IN';
}
let pick = null; try { const q = (new URLSearchParams(location.search).get('cur') || '').toUpperCase(); if (q === 'AUTO') localStorage.removeItem('ad.cur'); else if (q) localStorage.setItem('ad.cur', q); pick = (q !== 'AUTO' && q) || localStorage.getItem('ad.cur') || ''; } catch { /* ignore */ }
export const currency = FALLBACK[pick] ? pick : (CUR[country()] || 'USD');
let rates = FALLBACK;
const ready = currency === 'INR' ? Promise.resolve() : fetch('/api/fx').then(r => r.json()).then(d => { if (d && d.rates && d.rates[currency]) rates = { ...FALLBACK, ...d.rates }; }).catch(() => {});
const nice = v => { if (v >= 1e5) return Math.round(v / 1e3) * 1e3; if (v >= 1e4) return Math.round(v / 500) * 500; if (v >= 1000) return Math.round(v / 50) * 50; if (v >= 100) return Math.round(v / 10) * 10; return Math.round(v); };
/** A rupee amount shown in the visitor's currency, e.g. money(85000) -> "$1,000" in the USA, "₹85,000" in India. */
export function money(inr, { compact = false } = {}) {
  if (currency === 'INR') return compact ? '₹' + short(inr) : '₹' + Math.round(inr || 0).toLocaleString('en-IN');
  const v = nice((inr || 0) * (rates[currency] || FALLBACK[currency]));
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 0, notation: compact && v >= 10000 ? 'compact' : 'standard' }).format(v); } catch { return currency + ' ' + v.toLocaleString(); }
}
const short = n => n >= 1e7 ? +(n / 1e7).toFixed(1) + 'Cr' : n >= 1e5 ? +(n / 1e5).toFixed(1) + 'L' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(Math.round(n));
// "₹50k", "₹2L", "₹1.5 lakh", "₹1,20,000", "₹5L+" in text -> the same amount in the visitor's currency
const RX = /₹\s?(\d[\d,]*(?:\.\d+)?)\s?(k|K|L|lakh|lakhs|Cr|crore)?\b/g;
const MULT = { k: 1e3, K: 1e3, L: 1e5, lakh: 1e5, lakhs: 1e5, Cr: 1e7, crore: 1e7 };
export function convertText(s) { return currency === 'INR' ? s : String(s).replace(RX, (m, n, u) => money(parseFloat(n.replace(/,/g, '')) * (MULT[u] || 1), { compact: !!u })); }
function walk(root) {
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: n => n.nodeValue.includes('₹') && !n.parentElement.closest('textarea,script,style,[data-keep-inr]') ? 1 : 2 });
  const list = []; while (tw.nextNode()) list.push(tw.currentNode);
  for (const n of list) { const v = convertText(n.nodeValue); if (v !== n.nodeValue) n.nodeValue = v; }
  root.querySelectorAll?.('input[placeholder*="₹"]').forEach(i => { i.placeholder = convertText(i.placeholder); });
}
/** Converts every rupee amount on the page now and whenever new content appears. */
export function localizePrices() {
  if (currency === 'INR' || window.__fxOn) return; window.__fxOn = true;
  ready.then(() => { walk(document.body); new MutationObserver(ms => { for (const m of ms) { for (const n of m.addedNodes) { if (n.nodeType === 1) walk(n); else if (n.nodeType === 3 && n.nodeValue.includes('₹')) n.nodeValue = convertText(n.nodeValue); } if (m.type === 'characterData' && m.target.nodeValue.includes('₹')) m.target.nodeValue = convertText(m.target.nodeValue); } })
    .observe(document.body, { childList: true, subtree: true, characterData: true }); });
}
