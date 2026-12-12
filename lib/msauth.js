// "Sign in with Microsoft" (Microsoft Entra ID / work or school or personal Microsoft accounts) using
// OpenID Connect authorization code flow with PKCE, state and nonce. The ID token signature is checked
// against Microsoft's published keys (RS256). Turned on by MS_CLIENT_ID + MS_CLIENT_SECRET in .env.
'use strict';
const crypto = require('crypto');

const cfg = () => ({
  clientId: process.env.MS_CLIENT_ID || '', secret: process.env.MS_CLIENT_SECRET || '',
  tenant: process.env.MS_TENANT_ID || 'organizations', // a tenant ID, or organizations / common / consumers
  authority: (process.env.MS_AUTHORITY || 'https://login.microsoftonline.com').replace(/\/$/, ''),
});
const enabled = () => !!(cfg().clientId && cfg().secret);
const b64url = b => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const pending = new Map(); // state -> { verifier, nonce, exp }

function start(redirectUri) {
  const c = cfg(), state = b64url(crypto.randomBytes(24)), nonce = b64url(crypto.randomBytes(24)), verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  pending.set(state, { verifier, nonce, exp: Date.now() + 10 * 60e3 });
  for (const [k, v] of pending) if (v.exp < Date.now()) pending.delete(k);
  const q = new URLSearchParams({ client_id: c.clientId, response_type: 'code', redirect_uri: redirectUri, response_mode: 'query',
    scope: 'openid profile email', state, nonce, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account' });
  return { url: `${c.authority}/${c.tenant}/oauth2/v2.0/authorize?${q}`, state };
}

let jwks = { at: 0, keys: [] };
async function keys(force) {
  const c = cfg();
  if (!force && Date.now() - jwks.at < 3600e3 && jwks.keys.length) return jwks.keys;
  const r = await fetch(`${c.authority}/${c.tenant}/discovery/v2.0/keys`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('Could not load Microsoft signing keys');
  jwks = { at: Date.now(), keys: (await r.json()).keys || [] }; return jwks.keys;
}
async function verifyIdToken(idToken, nonce) {
  const c = cfg(), [h, p, sig] = String(idToken).split('.');
  if (!sig) throw new Error('Malformed ID token');
  const header = JSON.parse(Buffer.from(h, 'base64url')), claims = JSON.parse(Buffer.from(p, 'base64url'));
  if (header.alg !== 'RS256') throw new Error('Unexpected token algorithm');
  let jwk = (await keys()).find(k => k.kid === header.kid); if (!jwk) jwk = (await keys(true)).find(k => k.kid === header.kid);
  if (!jwk) throw new Error('Unknown signing key');
  const okSig = crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), crypto.createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(sig, 'base64url'));
  if (!okSig) throw new Error('Bad token signature');
  const nowS = Math.floor(Date.now() / 1000);
  if (claims.aud !== c.clientId) throw new Error('Token is for another app');
  if (claims.nonce !== nonce) throw new Error('Token nonce mismatch');
  if (!(claims.exp > nowS - 60) || (claims.nbf && claims.nbf > nowS + 60)) throw new Error('Token expired');
  if (!/^https:\/\/login\.microsoftonline\.com\/[0-9a-f-]{36}\/v2\.0$/.test(claims.iss) && !process.env.MS_AUTHORITY) throw new Error('Unexpected issuer');
  if (claims.iss && claims.tid && !claims.iss.includes(claims.tid)) throw new Error('Issuer and tenant do not match');
  if (/^[0-9a-f-]{36}$/i.test(c.tenant) && claims.tid !== c.tenant) throw new Error('Account is from another organisation');
  return claims;
}
async function finish(query, redirectUri) {
  const c = cfg(), state = query.get('state'), p = pending.get(state);
  if (query.get('error')) throw new Error(query.get('error_description') || query.get('error'));
  if (!p || p.exp < Date.now()) throw new Error('This Microsoft sign-in expired. Try again.');
  pending.delete(state);
  const body = new URLSearchParams({ client_id: c.clientId, client_secret: c.secret, grant_type: 'authorization_code', code: query.get('code') || '',
    redirect_uri: redirectUri, code_verifier: p.verifier, scope: 'openid profile email' });
  const r = await fetch(`${c.authority}/${c.tenant}/oauth2/v2.0/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(10000) });
  const t = await r.json().catch(() => ({}));
  if (!r.ok || !t.id_token) throw new Error(t.error_description || 'Microsoft did not return a sign-in token');
  const claims = await verifyIdToken(t.id_token, p.nonce);
  return { oid: claims.oid, tid: claims.tid, email: String(claims.email || claims.preferred_username || '').toLowerCase(), name: claims.name || '' };
}
module.exports = { enabled, start, finish, verifyIdToken, _pending: pending };
