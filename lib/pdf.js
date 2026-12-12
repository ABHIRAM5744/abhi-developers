// Tiny dependency-free PDF writer: A4 pages, Helvetica / Helvetica-Bold, wrapped text, lines, filled boxes,
// automatic page breaks. Enough for estimates and contracts.
'use strict';
const W = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const ascii = (s) => String(s ?? '')
  .replace(/₹\s?/g, 'INR ').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[–—]/g, '-').replace(/…/g, '...').replace(/•/g, '-').replace(/×/g, 'x')
  .normalize('NFKD').replace(/[^\x20-\x7E\n]/g, '');
function width(text, size, bold) {
  let w = 0; for (const ch of text) { const c = ch.charCodeAt(0); w += (c >= 32 && c <= 126 ? W[c - 32] : 556) * (bold ? 1.06 : 1); }
  return w * size / 1000;
}
const esc = (s) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

class PDF {
  constructor({ margin = 50, header, footer } = {}) {
    this.pw = 595.28; this.ph = 841.89; this.m = margin; this.pages = []; this.header = header; this.footer = footer;
    this.newPage();
  }
  newPage() {
    this.cur = []; this.pages.push(this.cur); this.y = this.ph - this.m;
    if (this.header) this.header(this, this.pages.length);
  }
  ensure(h) { if (this.y - h < this.m + 30) this.newPage(); }
  rect(x, y, w, h, rgb) { this.cur.push(`${rgb.join(' ')} rg ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f 0 0 0 rg`); }
  line(x1, y1, x2, y2, rgb = [0, 0, 0], lw = .6) { this.cur.push(`${rgb.join(' ')} RG ${lw} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`); }
  textAt(str, x, y, { size = 10, bold = false, rgb = [0, 0, 0] } = {}) {
    this.cur.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${rgb.join(' ')} rg ${x.toFixed(2)} ${y.toFixed(2)} Td (${esc(ascii(str))}) Tj ET 0 0 0 rg`);
  }
  wrap(str, size, bold, maxW) {
    const out = [];
    for (const para of ascii(str).split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/)) {
        const t = line ? line + ' ' + word : word;
        if (width(t, size, bold) > maxW && line) { out.push(line); line = word; } else line = t;
      }
      out.push(line);
    }
    return out;
  }
  /** Flowing paragraph at the cursor. */
  text(str, { size = 10, bold = false, rgb = [0, 0, 0], indent = 0, gap = 4, lh = 1.38, maxW } = {}) {
    const lines = this.wrap(str, size, bold, (maxW || this.pw - 2 * this.m) - indent);
    for (const l of lines) { this.ensure(size * lh); this.y -= size * lh; this.textAt(l, this.m + indent, this.y, { size, bold, rgb }); }
    this.y -= gap;
  }
  heading(str, size = 13) { this.ensure(size * 3); this.y -= 8; this.text(str, { size, bold: true, gap: 6 }); }
  space(h) { this.y -= h; }
  /** Simple table: cols = [{w, align}], rows = [[...]], header row bold. */
  table(cols, rows, { size = 9.5, zebra = true } = {}) {
    const total = this.pw - 2 * this.m; const ws = cols.map(c => c.w * total);
    rows.forEach((row, ri) => {
      const cells = row.map((c, i) => this.wrap(String(c), size, ri === 0, ws[i] - 10));
      const h = Math.max(...cells.map(c => c.length)) * size * 1.35 + 8;
      this.ensure(h);
      if (ri === 0) this.rect(this.m, this.y - h, total, h, [0, 0, 0]);
      else if (zebra && ri % 2 === 0) this.rect(this.m, this.y - h, total, h, [.96, .96, .95]);
      let x = this.m;
      cells.forEach((lines, i) => {
        lines.forEach((l, li) => {
          const tw = width(l, size, ri === 0);
          const tx = cols[i].align === 'right' ? x + ws[i] - 5 - tw : x + 5;
          this.textAt(l, tx, this.y - 4 - size - li * size * 1.35 + 2, { size, bold: ri === 0 || row.bold, rgb: ri === 0 ? [1, .78, .1] : [0, 0, 0] });
        });
        x += ws[i];
      });
      this.y -= h;
      this.line(this.m, this.y, this.m + total, this.y, [.8, .8, .8], .4);
    });
    this.y -= 8;
  }
  toBuffer() {
    const objs = []; const add = (s) => { objs.push(s); return objs.length; };
    const catalog = add(''); const pagesId = add('');
    const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const kids = [];
    this.pages.forEach((ops, i) => {
      if (this.footer) { const saved = this.cur; this.cur = ops; this.footer(this, i + 1, this.pages.length); this.cur = saved; }
      const stream = ops.join('\n');
      const c = add(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
      kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${this.pw} ${this.ph}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${c} 0 R >>`));
    });
    objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
    objs[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`;
    let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'; const offs = [];
    objs.forEach((o, i) => { offs.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = Buffer.byteLength(out, 'latin1');
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
    out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Buffer.from(out, 'latin1');
  }
}
module.exports = { PDF, width, ascii };
