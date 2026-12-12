// Optional email sending over SMTP with TLS (port 465). Zero dependencies. Used only when SMTP_HOST, SMTP_USER and
// SMTP_PASS are set (e.g. Gmail with an app password). Without them, the admin copies drafts or uses mailto links.
'use strict';
const tls = require('tls');
const configured = () => !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
const b64 = s => Buffer.from(s).toString('base64');
function sendMail({ to, subject, text, attachments = [] }) {
  if (!configured()) return Promise.reject(new Error('Email is not configured (set SMTP_HOST, SMTP_USER, SMTP_PASS)'));
  if (!/^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/i.test(to)) return Promise.reject(new Error('Invalid recipient'));
  const from = process.env.SMTP_FROM || process.env.SMTP_USER, host = process.env.SMTP_HOST, port = +process.env.SMTP_PORT || 465;
  const bnd = 'b' + Date.now().toString(36), hdr = s => String(s).replace(/[\r\n]+/g, ' ');
  const body = [`From: ${hdr(from)}`, `To: ${hdr(to)}`, `Subject: =?UTF-8?B?${b64(hdr(subject))}?=`, 'MIME-Version: 1.0', `Date: ${new Date().toUTCString()}`, `Content-Type: multipart/mixed; boundary="${bnd}"`, '',
    `--${bnd}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64(text).replace(/.{76}/g, '$&\r\n'),
    ...attachments.flatMap(a => [`--${bnd}`, `Content-Type: ${a.type || 'application/octet-stream'}; name="${hdr(a.name)}"`, 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; filename="${hdr(a.name)}"`, '', a.data.toString('base64').replace(/.{76}/g, '$&\r\n')]),
    `--${bnd}--`, ''].join('\r\n').replace(/\r\n\./g, '\r\n..');
  return new Promise((resolve, reject) => {
    const sock = tls.connect({ host, port, servername: host }, () => {});
    const steps = [null, `EHLO abhidevelopers`, 'AUTH LOGIN', b64(process.env.SMTP_USER), b64(process.env.SMTP_PASS), `MAIL FROM:<${from.replace(/.*<|>.*/g, '')}>`, `RCPT TO:<${to}>`, 'DATA', body + '\r\n.', 'QUIT'];
    let i = 0, buf = ''; const timer = setTimeout(() => { sock.destroy(); reject(new Error('SMTP timed out')); }, 20000);
    sock.on('data', d => { buf += d; if (!/(^|\r\n)\d{3} [^\r\n]*\r\n$/.test(buf)) return; const code = +buf.slice(buf.lastIndexOf('\r\n', buf.length - 3) + 2 || 0, (buf.lastIndexOf('\r\n', buf.length - 3) + 2 || 0) + 3) || +buf.slice(0, 3);
      if (code >= 400) { clearTimeout(timer); sock.destroy(); return reject(new Error('SMTP error: ' + buf.trim().split('\r\n').pop().slice(0, 120))); }
      buf = ''; i++; if (i < steps.length) sock.write(steps[i] + '\r\n'); else { clearTimeout(timer); sock.end(); resolve({ ok: true }); } });
    sock.on('error', e => { clearTimeout(timer); reject(e); });
  });
}
module.exports = { sendMail, configured };
