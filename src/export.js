/* ================= Exporters: bidi + PDF + XLSX (no external libs) ================= */
const Bidi = (() => {
  const MIRROR = {'(':')',')':'(','[':']',']':'[','{':'}','}':'{','<':'>','>':'<','«':'»','»':'«'};
  function type(ch) {
    const c = ch.codePointAt(0);
    if ((c >= 0x0590 && c <= 0x05FF) || (c >= 0xFB1D && c <= 0xFB4F) || (c >= 0x0600 && c <= 0x06FF)) return 'R';
    if (c >= 48 && c <= 57) return 'EN';
    if (ch === '+' || ch === '-' || ch === '−') return 'ES';
    if ('#$%₪°€£°'.includes(ch)) return 'ET';
    if (ch === ',' || ch === '.' || ch === ':' || ch === '/' || ch === ' ') return 'CS';
    if (ch === ' ' || ch === '\t') return 'WS';
    if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 0xC0 && c <= 0x24F && c !== 0xD7 && c !== 0xF7)) return 'L';
    return 'ON';
  }
  /* Visual (left-to-right drawing order) string of one line in an RTL paragraph. */
  function visual(str) {
    const chars = Array.from(String(str));
    const n = chars.length; if (!n) return '';
    const t = chars.map(type);
    // W4: single ES/CS between EN → EN
    for (let i = 1; i < n - 1; i++) if ((t[i] === 'CS' || (t[i] === 'ES' && chars[i] !== '+')) && t[i - 1] === 'EN' && t[i + 1] === 'EN') t[i] = 'EN';
    // W5: ET adjacent to EN → EN
    for (let i = 0; i < n; i++) if (t[i] === 'ET') {
      let j = i; while (j < n && t[j] === 'ET') j++;
      if ((i > 0 && t[i - 1] === 'EN') || (j < n && t[j] === 'EN')) for (let k = i; k < j; k++) t[k] = 'EN';
      i = j - 1;
    }
    // leading minus sign of a number: ES directly before EN at number start → EN
    for (let i = 0; i < n - 1; i++) if (t[i] === 'ES' && t[i + 1] === 'EN' && (i === 0 || t[i - 1] === 'WS' || t[i - 1] === 'ON')) t[i] = 'EN';
    // W6: remaining separators → ON
    for (let i = 0; i < n; i++) if (t[i] === 'ES' || t[i] === 'ET' || t[i] === 'CS') t[i] = 'ON';
    // W7: EN after strong L → L
    let last = 'R';
    for (let i = 0; i < n; i++) { if (t[i] === 'L' || t[i] === 'R') last = t[i]; else if (t[i] === 'EN' && last === 'L') t[i] = 'L'; }
    // N1/N2: neutrals
    for (let i = 0; i < n; i++) if (t[i] === 'ON' || t[i] === 'WS') {
      let j = i; while (j < n && (t[j] === 'ON' || t[j] === 'WS')) j++;
      const prev = i > 0 ? (t[i - 1] === 'L' ? 'L' : 'R') : 'R';
      const next = j < n ? (t[j] === 'L' ? 'L' : 'R') : 'R';
      const d = prev === next ? prev : 'R';
      for (let k = i; k < j; k++) t[k] = d === 'L' ? 'NL' : 'NR';
      i = j - 1;
    }
    const lv = t.map(x => (x === 'R' || x === 'NR') ? 1 : 2);
    // L1: trailing whitespace → base level
    for (let i = n - 1; i >= 0 && chars[i] === ' '; i--) lv[i] = 1;
    // mirror characters that ended at an odd level (RTL)
    const levVisual = (() => { // recompute: chars at level 1 originally → mirrored
      const idx = [...Array(n).keys()]; let o = idx.slice(), l = lv.slice();
      for (let L = 2; L >= 1; L--) for (let i = 0; i < n; i++) if (l[i] >= L) { let j = i; while (j < n && l[j] >= L) j++; const a = o.slice(i, j).reverse(), b = l.slice(i, j).reverse(); for (let k = i; k < j; k++) { o[k] = a[k - i]; l[k] = b[k - i]; } i = j - 1; }
      return o;
    })();
    return levVisual.map(src => (lv[src] % 2 === 1 && MIRROR[chars[src]]) ? MIRROR[chars[src]] : chars[src]).join('');
  }
  return { visual, type };
})();

const PDF = (() => {
  const enc = new TextEncoder();
  const fontKeys = { R: 'Regular', B: 'Bold' };
  function gid(f, ch) { const g = FONTS[f].cmap[ch.codePointAt(0)]; return g == null ? (FONTS[f].cmap[63] || 0) : g; }
  function norm(s) { return String(s ?? '').replace(/[ְ-ׇ]/g, '').replace(/[‎‏‪-‮]/g, '').replace(/׳/g, '׳').replace(/[\r\n\t]+/g, ' '); }
  function width(text, font, size) { let w = 0; const f = fontKeys[font]; for (const ch of norm(text)) w += FONTS[f].w[gid(f, ch)] || 500; return w * size / 1000; }
  function hexOf(text, font) { const f = fontKeys[font]; let h = ''; for (const ch of text) h += gid(f, ch).toString(16).padStart(4, '0'); return h; }
  function wrap(text, font, size, maxW) {
    const words = norm(text).split(' '); const lines = []; let cur = '';
    for (const w of words) {
      const cand = cur ? cur + ' ' + w : w;
      if (width(cand, font, size) <= maxW || !cur) { cur = cand; }
      else { lines.push(cur); cur = w; }
      while (width(cur, font, size) > maxW && Array.from(cur).length > 1) { // hard break a very long word
        const a = Array.from(cur); let k = a.length - 1; while (k > 1 && width(a.slice(0, k).join(''), font, size) > maxW) k--;
        lines.push(a.slice(0, k).join('')); cur = a.slice(k).join('');
      }
    }
    if (cur || !lines.length) lines.push(cur);
    return lines;
  }
  class Doc {
    constructor(opts = {}) { this.W = opts.landscape === false ? 595.28 : 841.89; this.H = opts.landscape === false ? 841.89 : 595.28; this.pages = []; this.m = 36; this.newPage(); }
    newPage() { this.cur = { ops: [] }; this.pages.push(this.cur); this.y = this.H - this.m; return this.cur; }
    color(r, g, b, stroke) { return `${(r / 255).toFixed(3)} ${(g / 255).toFixed(3)} ${(b / 255).toFixed(3)} ${stroke ? 'RG' : 'rg'}`; }
    rect(x, y, w, h, fill) { this.cur.ops.push(`q ${this.color(...fill)} ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f Q`); }
    line(x1, y1, x2, y2, col = [210, 216, 214], lw = .5) { this.cur.ops.push(`q ${this.color(...col, true)} ${lw} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S Q`); }
    /* draw logical text; align 'r' => xRight is the right edge */
    text(str, x, y, { size = 10, font = 'R', align = 'r', color = [27, 36, 34], ltr = false } = {}) {
      const s = norm(str); if (!s) return;
      const v = ltr ? s : Bidi.visual(s); const w = width(s, font, size);
      const xx = align === 'r' ? x - w : align === 'c' ? x - w / 2 : x;
      this.cur.ops.push(`BT ${this.color(...color)} /F${font} ${size} Tf ${xx.toFixed(2)} ${y.toFixed(2)} Td <${hexOf(v, font)}> Tj ET`);
    }
    title(t, sub) {
      this.text(t, this.W - this.m, this.y - 16, { size: 18, font: 'B' });
      if (sub) this.text(sub, this.W - this.m, this.y - 34, { size: 10, color: [93, 106, 102] });
      this.y -= sub ? 48 : 30;
      this.line(this.m, this.y + 6, this.W - this.m, this.y + 6, [43, 123, 185], 1.2);
      this.y -= 6;
    }
    heading(t) { if (this.y < this.m + 80) this.newPage(); this.text(t, this.W - this.m, this.y - 14, { size: 13, font: 'B' }); this.y -= 24; }
    para(t, size = 10.5) { for (const ln of wrap(t, 'R', size, this.W - 2 * this.m)) { if (this.y < this.m + 30) this.newPage(); this.text(ln, this.W - this.m, this.y - size, { size }); this.y -= size * 1.55; } this.y -= 4; }
    /* columns: [{label, num}], rows: arrays of display strings. Columns laid out right to left. */
    table(cols, rows, { size = 8.5, sumRow } = {}) {
      const avail = this.W - 2 * this.m, pad = 4;
      const est = cols.map((c, i) => {
        let mx = width(c.label, 'B', size); let tot = 0;
        for (const r of rows.slice(0, 200)) { const w = width(r[i], 'R', size); tot += w; if (w > mx) mx = w; }
        const avg = rows.length ? tot / Math.min(rows.length, 200) : mx;
        return Math.max(width(c.label, 'B', size) * .6, Math.min(mx, Math.max(avg * 1.5, 40))) + pad * 2;
      });
      const total = est.reduce((a, b) => a + b, 0);
      const ws = est.map(w => w * avail / total);
      const lh = size * 1.35;
      const drawHeader = () => {
        const hl = cols.map((c, i) => wrap(c.label, 'B', size, ws[i] - pad * 2));
        const h = Math.max(...hl.map(l => l.length)) * lh + 6;
        this.rect(this.m, this.y - h, avail, h, [232, 238, 236]);
        let x = this.W - this.m;
        cols.forEach((c, i) => { hl[i].forEach((ln, k) => this.text(ln, c.num ? x - ws[i] + pad + width(ln, 'B', size) : x - pad, this.y - 3 - size - k * lh, { size, font: 'B', color: [60, 72, 68] })); x -= ws[i]; });
        this.y -= h;
      };
      if (this.y < this.m + 60) this.newPage();
      drawHeader();
      const all = sumRow ? rows.concat([sumRow]) : rows;
      all.forEach((r, ri) => {
        const isSum = sumRow && ri === all.length - 1;
        const cl = cols.map((c, i) => wrap(r[i], isSum ? 'B' : 'R', size, ws[i] - pad * 2));
        const h = Math.max(...cl.map(l => l.length)) * lh + 5;
        if (this.y - h < this.m + 18) { this.newPage(); drawHeader(); }
        if (ri % 2 === 1 && !isSum) this.rect(this.m, this.y - h, avail, h, [246, 248, 247]);
        if (isSum) this.rect(this.m, this.y - h, avail, h, [232, 238, 236]);
        let x = this.W - this.m;
        cols.forEach((c, i) => { cl[i].forEach((ln, k) => { const f = isSum ? 'B' : 'R'; this.text(ln, c.num ? x - ws[i] + pad + width(ln, f, size) : x - pad, this.y - 2.5 - size - k * lh, { size, font: f, ltr: !!c.ltr && !isSum }); }); x -= ws[i]; });
        this.y -= h;
        this.line(this.m, this.y, this.W - this.m, this.y, [222, 227, 225], .4);
      });
      if (!rows.length) { this.text('אין רשומות להצגה', this.W - this.m - 4, this.y - 14, { size: 10, color: [120, 130, 127] }); this.y -= 20; }
      this.y -= 14;
    }
    footer(label) {
      const N = this.pages.length;
      this.pages.forEach((p, i) => { this.cur = p; this.text(`עמוד ${i + 1} מתוך ${N}`, this.m, 18, { size: 8, align: 'l', color: [120, 130, 127] }); if (label) this.text(label, this.W - this.m, 18, { size: 8, color: [120, 130, 127] }); });
    }
    build() {
      const objs = []; const add = s => { objs.push(s); return objs.length; };
      const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
      const catalog = add(null), pagesId = add(null);
      const fontIds = {};
      for (const k of ['R', 'B']) {
        const F = FONTS[fontKeys[k]]; const bin = b64(F.b64);
        const ff = add({ stream: bin, dict: `/Length1 ${bin.length}` });
        const name = 'AAAAA' + (k === 'R' ? 'A' : 'B') + '+LiberationSans' + (k === 'B' ? '-Bold' : '');
        const fd = add(`<< /Type /FontDescriptor /FontName /${name} /Flags 32 /FontBBox [${F.bbox.join(' ')}] /ItalicAngle 0 /Ascent ${F.asc} /Descent ${F.desc} /CapHeight ${F.asc} /StemV ${k === 'B' ? 120 : 80} /FontFile2 ${ff} 0 R >>`);
        const W = `[0 [${F.w.join(' ')}]]`;
        const cid = add(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${fd} 0 R /W ${W} /CIDToGIDMap /Identity >>`);
        let bf = ''; const ent = Object.entries(F.cmap); const lines = [];
        for (const [u, g] of ent) lines.push(`<${(+g).toString(16).padStart(4, '0')}> <${(+u).toString(16).padStart(4, '0')}>`);
        for (let i = 0; i < lines.length; i += 100) { const ch = lines.slice(i, i + 100); bf += `${ch.length} beginbfchar\n${ch.join('\n')}\nendbfchar\n`; }
        const cmap = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def /CMapName /Adobe-Identity-UCS def /CMapType 2 def 1 begincodespacerange <0000> <FFFF> endcodespacerange\n${bf}endcmap CMapName currentdict /CMap defineresource pop end end`;
        const tu = add({ stream: enc.encode(cmap) });
        fontIds[k] = add(`<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /Identity-H /DescendantFonts [${cid} 0 R] /ToUnicode ${tu} 0 R >>`);
      }
      const kids = [];
      for (const p of this.pages) {
        const cs = add({ stream: enc.encode(p.ops.join('\n')) });
        kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${this.W} ${this.H}] /Resources << /Font << /FR ${fontIds.R} 0 R /FB ${fontIds.B} 0 R >> >> /Contents ${cs} 0 R >>`));
      }
      objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R /ViewerPreferences << /Direction /R2L >> >>`;
      objs[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`;
      const chunks = []; let len = 0; const push = x => { const b = typeof x === 'string' ? enc.encode(x) : x; chunks.push(b); len += b.length; };
      push('%PDF-1.7\n'); push(new Uint8Array([37, 226, 227, 207, 211, 10]));
      const offs = [];
      objs.forEach((o, i) => {
        offs.push(len);
        if (typeof o === 'string') push(`${i + 1} 0 obj\n${o}\nendobj\n`);
        else { push(`${i + 1} 0 obj\n<< /Length ${o.stream.length}${o.dict ? ' ' + o.dict : ''} >>\nstream\n`); push(o.stream); push('\nendstream\nendobj\n'); }
      });
      const xref = len;
      let x = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`; for (const o of offs) x += String(o).padStart(10, '0') + ' 00000 n \n';
      push(x + `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info << /Producer (Lab app) >> >>\nstartxref\n${xref}\n%%EOF\n`);
      const out = new Uint8Array(len); let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; }
      return out;
    }
  }
  return { Doc, width, wrap };
})();

const XLSX = (() => {
  const enc = new TextEncoder();
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  function zip(files) { // [{name, data:Uint8Array}] — stored, no compression
    const parts = [], cd = []; let off = 0;
    const d = new Date(); const dt = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xFFFF, dd = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xFFFF;
    for (const f of files) {
      const nm = enc.encode(f.name), crc = crc32(f.data), sz = f.data.length;
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true); h.setUint16(10, dt, true); h.setUint16(12, dd, true);
      h.setUint32(14, crc, true); h.setUint32(18, sz, true); h.setUint32(22, sz, true); h.setUint16(26, nm.length, true); h.setUint16(28, 0, true);
      parts.push(new Uint8Array(h.buffer), nm, f.data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true); c.setUint16(12, dt, true); c.setUint16(14, dd, true);
      c.setUint32(16, crc, true); c.setUint32(20, sz, true); c.setUint32(24, sz, true); c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
      cd.push(new Uint8Array(c.buffer), nm);
      off += 30 + nm.length + sz;
    }
    const cdLen = cd.reduce((a, b) => a + b.length, 0);
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cdLen, true); e.setUint32(16, off, true);
    const all = [...parts, ...cd, new Uint8Array(e.buffer)]; const out = new Uint8Array(all.reduce((a, b) => a + b.length, 0)); let o = 0; for (const p of all) { out.set(p, o); o += p.length; } return out;
  }
  const x = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  const colName = i => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  const serial = iso => { const [y, m, d] = iso.split('-').map(Number); return (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000; };
  /* sheets: [{name, cols:[{label,type:'s'|'n'|'d'|'m'|'i'}], rows:[[values]]}] */
  function build(sheets) {
    const used = new Set();
    const names = sheets.map(s => { let n = s.name.replace(/[\\\/\?\*\[\]:]/g, ' ').slice(0, 31) || 'Sheet'; let k = 2; const b = n; while (used.has(n)) n = (b.slice(0, 28) + ' ' + k++); used.add(n); return n; });
    const files = [];
    const ct = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;
    files.push(['[Content_Types].xml', ct]);
    files.push(['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`]);
    files.push(['docProps/app.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Microsoft Excel</Application></Properties>`]);
    const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    files.push(['docProps/core.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>ניהול מעבדה</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`]);
    files.push(['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`]);
    const defNames = sheets.map((s, i) => `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${x(names[i]).replace(/'/g, "''")}'!$A$1:$${colName(Math.max(s.cols.length - 1, 0))}$${Math.max(s.rows.length + 1, 1)}</definedName>`).join('');
    files.push(['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="15000"/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${x(names[i])}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><definedNames>${defNames}</definedNames></workbook>`]);
    // styles: 0 normal, 1 header, 2 date, 3 money, 4 integer, 5 wrap text
    files.push(['xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="#,##0.00 [$₪-40D]"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Arial"/><family val="2"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Arial"/><family val="2"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF2B5F7E"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FFD0D7D4"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"><alignment horizontal="right" readingOrder="2"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"><alignment horizontal="right" vertical="center" readingOrder="2"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"><alignment horizontal="right"/></xf><xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/><xf numFmtId="3" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="right" wrapText="1" readingOrder="2"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`]);
    sheets.forEach((s, si) => {
      const nc = s.cols.length;
      const widths = s.cols.map((c, i) => { let m = String(c.label).length; for (const r of s.rows.slice(0, 500)) { const v = r[i]; const l = v == null ? 0 : (c.type === 'd' ? 10 : c.type === 'm' ? String(Math.round(v)).length + 6 : String(v).length); if (l > m) m = l; } return Math.min(Math.max(m + 3, 8), 48); });
      let rowsX = `<row r="1" ht="22" customHeight="1">${s.cols.map((c, i) => `<c r="${colName(i)}1" s="1" t="inlineStr"><is><t>${x(c.label)}</t></is></c>`).join('')}</row>`;
      s.rows.forEach((r, ri) => {
        const rn = ri + 2; let cells = '';
        s.cols.forEach((c, i) => {
          const v = r[i]; const ref = colName(i) + rn;
          if (v == null || v === '') return;
          if (c.type === 'd' && /^\d{4}-\d{2}-\d{2}$/.test(v)) cells += `<c r="${ref}" s="2"><v>${serial(v)}</v></c>`;
          else if ((c.type === 'n' || c.type === 'm' || c.type === 'i') && typeof v === 'number' && isFinite(v)) cells += `<c r="${ref}" s="${c.type === 'm' ? 3 : 0}"><v>${v}</v></c>`;
          else cells += `<c r="${ref}" s="${String(v).length > 50 ? 5 : 0}" t="inlineStr"><is><t xml:space="preserve">${x(v)}</t></is></c>`;
        });
        rowsX += `<row r="${rn}">${cells}</row>`;
      });
      const last = colName(Math.max(nc - 1, 0)) + (s.rows.length + 1);
      const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetPr filterMode="false"/><dimension ref="A1:${last}"/><sheetViews><sheetView rightToLeft="1" tabSelected="${si === 0 ? 1 : 0}" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rowsX}</sheetData>${nc ? `<autoFilter ref="A1:${last}"/>` : ''}<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup orientation="landscape"/></worksheet>`;
      files.push([`xl/worksheets/sheet${si + 1}.xml`, xml]);
    });
    return zip(files.map(([name, s]) => ({ name, data: enc.encode(s) })));
  }
  return { build, zip, crc32 };
})();
