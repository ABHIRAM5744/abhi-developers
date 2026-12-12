// Two-step sign-in codes (TOTP, RFC 6238): 6 digits, 30 seconds, HMAC-SHA1 —
// the format Microsoft Authenticator, Google Authenticator, Authy and 1Password all use.
'use strict';
const crypto = require('crypto');
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function b32encode(buf) {
  let bits = 0, val = 0, out = '';
  for (const b of buf) { val = ((val << 8) | b) & 0xffff; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
function b32decode(s) {
  let bits = 0, val = 0; const out = [];
  for (const c of String(s).toUpperCase().replace(/[\s=-]/g, '')) {
    const i = B32.indexOf(c); if (i < 0) continue;
    val = ((val << 5) | i) & 0xffff; bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
function hotp(key, counter) {
  const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', key).update(b).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
const newSecret = () => b32encode(crypto.randomBytes(20)); // 160-bit secret
const stepNow = (t = Date.now()) => Math.floor(t / 30000);
// Returns the matched time step (so the same code can't be used twice), or 0.
function verify(secret, code, lastStep = 0, now = Date.now()) {
  code = String(code || '').replace(/\D/g, '');
  if (code.length !== 6) return 0;
  const key = b32decode(secret), s = stepNow(now);
  for (const d of [0, -1, 1]) { // allow one step of clock drift either way
    const step = s + d; if (step <= lastStep) continue;
    if (crypto.timingSafeEqual(Buffer.from(hotp(key, step)), Buffer.from(code))) return step;
  }
  return 0;
}
const uri = (secret, account, issuer) => `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
// one-time recovery codes: shown once, stored only as hashes
const recoveryCodes = (n = 10) => Array.from({ length: n }, () => { const r = crypto.randomBytes(5).toString('hex').toUpperCase(); return r.slice(0, 5) + '-' + r.slice(5); });
module.exports = { b32encode, b32decode, hotp, newSecret, verify, uri, recoveryCodes, stepNow };
