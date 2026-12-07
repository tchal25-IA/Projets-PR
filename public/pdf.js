/* PDF texte, sans dépendance : Helvetica, encodage Windows-1252, plusieurs pages. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Pdf = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const EXTRA = { 'Œ': 0x8C, 'œ': 0x9C, 'Š': 0x8A, 'š': 0x9A, 'Ÿ': 0x9F, 'Ž': 0x8E, 'ž': 0x9E, '€': 0x80, '’': 0x92, '‘': 0x91, '“': 0x93, '”': 0x94, '–': 0x96, '—': 0x97, '…': 0x85, '•': 0x95, '\u00A0': 0xA0, '«': 0xAB, '»': 0xBB };
  function winAnsi(s) {
    let out = '';
    for (const ch of String(s == null ? '' : s)) {
      const c = ch.codePointAt(0);
      if (c >= 0x20 && c <= 0x7E) out += ch;
      else if (EXTRA[ch] != null) out += String.fromCharCode(EXTRA[ch]);
      else if (c >= 0xA0 && c <= 0xFF) out += String.fromCharCode(c);
      else out += '?';
    }
    return out;
  }
  const esc = s => winAnsi(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  function wrap(text, size, maxW) {
    const words = String(text || '').split(/\s+/).filter(Boolean);
    const lines = [];
    let cur = '';
    const width = s => s.length * size * 0.52;
    words.forEach(w => {
      const next = cur ? cur + ' ' + w : w;
      if (cur && width(next) > maxW) { lines.push(cur); cur = w; }
      else cur = next;
    });
    if (cur) lines.push(cur);
    return lines.length ? lines : [''];
  }
  function bytes(doc) {
    const pages = [];
    let cmds = [];
    let y = 770;
    const maxW = 499;
    function pageBreak() {
      pages.push(cmds);
      cmds = [];
      y = 770;
    }
    function need(h) { if (y - h < 52) pageBreak(); }
    function text(font, size, x, yy, s, rgb) {
      cmds.push(`${rgb} rg`, 'BT', `/${font} ${size} Tf`, `1 0 0 1 ${x} ${yy} Tm`, `(${esc(s)}) Tj`, 'ET');
    }
    function paint(block) {
      if (block.k === 'h') {
        need(28);
        y -= 8;
        cmds.push('0.871 0.694 0.278 rg', `48 ${y - 2} 18 2 re f`);
        text('F2', 13, 72, y, block.t, '0.141 0.161 0.337');
        y -= 20;
        return;
      }
      const size = block.k === 'li' ? 10.5 : 11;
      const x = block.k === 'li' ? 64 : 48;
      const lines = wrap(block.t, size, maxW - (x - 48));
      lines.forEach(line => {
        need(16);
        if (block.k === 'li') text('F1', size, 52, y, '•', '0.663 0.443 0.173');
        text('F1', size, x, y, line, '0.169 0.184 0.271');
        y -= 15;
      });
      if (block.k === 'p') y -= 4;
    }
    text('F2', 18, 48, y, doc.titre || 'Synthèse', '0.141 0.161 0.337');
    y -= 22;
    text('F1', 11, 48, y, doc.sousTitre || '', '0.369 0.416 0.522');
    y -= 16;
    cmds.push('0.871 0.694 0.278 rg', `48 ${y} 220 2 re f`);
    y -= 18;
    (doc.blocs || []).forEach(paint);
    pages.push(cmds);
    pages.forEach((cmds, i) => {
      cmds.unshift('0.141 0.161 0.337 rg', '0 806 595 36 re f', '0.871 0.694 0.278 rg', '0 803 595 3 re f');
      cmds.push('BT', '/F1 9 Tf', '0.369 0.416 0.522 rg', `1 0 0 1 48 32 Tm`, `(${esc('Planifique · Pôle retraite')}) Tj`, 'ET');
      cmds.push('BT', '/F1 9 Tf', '0.369 0.416 0.522 rg', `1 0 0 1 520 32 Tm`, `(${i + 1} / ${pages.length}) Tj`, 'ET');
    });
    const n = pages.length;
    const objs = [];
    objs.push('1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj');
    const kids = [];
    for (let i = 0; i < n; i++) kids.push((5 + i * 2) + ' 0 R');
    objs.push(`2 0 obj<</Type/Pages/Count ${n}/Kids[${kids.join(' ')}]>>endobj`);
    objs.push('3 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>endobj');
    objs.push('4 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold/Encoding/WinAnsiEncoding>>endobj');
    pages.forEach((cmds, i) => {
      const id = 5 + i * 2;
      const stream = cmds.join('\n');
      objs.push(`${id} 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R/F2 4 0 R>>>>/Contents ${id + 1} 0 R>>endobj`);
      objs.push(`${id + 1} 0 obj<</Length ${stream.length}>>stream\n${stream}\nendstream\nendobj`);
    });
    let body = '%PDF-1.4\n';
    const offsets = [0];
    objs.forEach(o => {
      offsets.push(body.length);
      body += o + '\n';
    });
    const xref = body.length;
    body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objs.length; i++) body += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
    body += `trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
    const out = new Uint8Array(body.length);
    for (let i = 0; i < body.length; i++) out[i] = body.charCodeAt(i) & 255;
    return out;
  }
  return { bytes };
});
