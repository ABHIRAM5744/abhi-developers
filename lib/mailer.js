// Optional email sending over SMTP with TLS (port 465). Zero dependencies. Used only when SMTP_HOST, SMTP_USER and
// SMTP_PASS are set (e.g. Gmail with an app password). Without them, the admin copies drafts or uses mailto links.
'use strict';
const tls = require('tls');
const configured = () => !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
const b64 = s => Buffer.from(s).toString('base64');
function sendMail({ to, subject, text, attachments = [] }) {
  if (!configured()) return Promise.reject(new Error('Email is not configured (set SMTP_HOST, SMTP_USER, SMTP_PASS)'));
  if (!/^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/i.test(to)) return Promise.reject(new Error('Invalid recipient'));
  const host = process.env.SMTP_HOST, port = +process.env.SMTP_PORT || 465, hdr = s => String(s).replace(/[\r\n]+/g, ' ');
  const addr = (process.env.SMTP_FROM || process.env.SMTP_USER).replace(/.*<|>.*/g, '').trim();
  const domain = addr.split('@')[1] || 'localhost';
  // A display name and a Message-ID: spam filters (Hostinger/MailChannels) reject mail that lacks them.
  const name = process.env.SMTP_FROM_NAME || (/</.test(process.env.SMTP_FROM || '') ? process.env.SMTP_FROM.replace(/\s*<.*/, '').replace(/"/g, '') : 'Abhi Developers');
  const from = `=?UTF-8?B?${b64(hdr(name))}?= <${addr}>`;
  const id = `<${Date.now().toString(36)}.${require('crypto').randomBytes(8).toString('hex')}@${domain}>`;
  const bnd = 'b' + require('crypto').randomBytes(12).toString('hex'), wrap = s => s.replace(/.{76}/g, '$&\r\n');
  const head = [`From: ${from}`, `To: <${hdr(to)}>`, `Reply-To: <${hdr((process.env.SMTP_REPLY_TO || addr).replace(/.*<|>.*/g, '').trim())}>`, `Subject: =?UTF-8?B?${b64(hdr(subject))}?=`, `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`, `Message-ID: ${id}`, 'MIME-Version: 1.0'];
  // Quoted-printable, not base64: spam filters score base64-encoded plain text as suspicious.
  const qp = s => String(s).replace(/\r?\n/g, '\n').split('\n').map(line => {
    let out = '', len = 0;
    for (const ch of Buffer.from(line, 'utf8')) {
      const t = (ch === 61 || ch < 32 || ch > 126) ? '=' + ch.toString(16).toUpperCase().padStart(2, '0') : String.fromCharCode(ch);
      if (len + t.length > 75) { out += '=\r\n'; len = 0; }
      out += t; len += t.length;
    }
    return out.replace(/[ \t]$/, m => '=' + m.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'));
  }).join('\r\n');
  const textPart = ['Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: quoted-printable', '', qp(text)];
  const body = (attachments.length ? [...head, `Content-Type: multipart/mixed; boundary="${bnd}"`, '', `--${bnd}`, ...textPart,
    ...attachments.flatMap(a => [`--${bnd}`, `Content-Type: ${a.type || 'application/octet-stream'}; name="${hdr(a.name)}"`, 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; filename="${hdr(a.name)}"`, '', wrap(a.data.toString('base64'))]),
    `--${bnd}--`, ''] : [...head, ...textPart, '']).join('\r\n').replace(/\r\n\./g, '\r\n..');
  return new Promise((resolve, reject) => {
    const sock = tls.connect({ host, port, servername: host }, () => {});
    const steps = [null, `EHLO ${domain}`, 'AUTH LOGIN', b64(process.env.SMTP_USER), b64(process.env.SMTP_PASS), `MAIL FROM:<${addr}>`, `RCPT TO:<${to}>`, 'DATA', body + '\r\n.', 'QUIT'];
    let i = 0, buf = ''; const timer = setTimeout(() => { sock.destroy(); reject(new Error('SMTP timed out')); }, 20000);
    sock.on('data', d => { buf += d; if (!/(^|\r\n)\d{3} [^\r\n]*\r\n$/.test(buf)) return; const code = +buf.slice(buf.lastIndexOf('\r\n', buf.length - 3) + 2 || 0, (buf.lastIndexOf('\r\n', buf.length - 3) + 2 || 0) + 3) || +buf.slice(0, 3);
      if (code >= 400) { clearTimeout(timer); sock.destroy(); return reject(new Error('SMTP error: ' + buf.trim().split('\r\n').pop().slice(0, 120))); }
      buf = ''; i++; if (i < steps.length) sock.write(steps[i] + '\r\n'); else { clearTimeout(timer); sock.end(); resolve({ ok: true }); } });
    sock.on('error', e => { clearTimeout(timer); reject(e); });
  });
}
module.exports = { sendMail, configured };
