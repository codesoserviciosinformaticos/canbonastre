'use strict';
// Informe de esterilizaciones en PDF: portada con el resumen del periodo y una ficha con foto por gato.
// Escribe el PDF directamente (sin librerías): Helvetica estándar, JPEG tal cual y PNG de 8 bits.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const config = require('./config');

const MM = 72 / 25.4;
const PW = 210; const PH = 297; // A4 en mm
const RED = '#a3141b'; const INK = '#1f2328'; const GREY = '#6b7280'; const LINE = '#ddd6cb'; const SOFT = '#f7f3ec';
const SEXC = { m: '#2f6db5', f: '#c2417a' };
const SEX = { m: 'Macho', f: 'Hembra' };

// ---------- Texto ----------
const W_REG = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const W_BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
const CP1252 = { '€': 0x80, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97 };
// Lo que la fuente no tiene (emojis, otros alfabetos) se quita o pierde el acento
function clean(s) {
  let out = '';
  for (const ch of String(s == null ? '' : s).normalize('NFC').replace(/\s+/g, ' ')) {
    const c = ch.codePointAt(0);
    if (CP1252[ch] || (c >= 32 && c < 127) || (c >= 161 && c <= 255)) out += ch;
    else { const b = ch.normalize('NFD')[0]; if (b >= ' ' && b <= '~') out += b; }
  }
  return out.trim();
}
const lit = (s) => '(' + [...s].map((ch) => String.fromCharCode(CP1252[ch] || ch.charCodeAt(0))).join('').replace(/[\\()]/g, '\\$&') + ')';
function width(s, size, bold) { // en mm
  const t = bold ? W_BOLD : W_REG; let w = 0;
  for (const ch of s) w += t[ch.normalize('NFD').charCodeAt(0) - 32] || 556;
  return w * size / 1000 / MM;
}
function cut(s, size, bold, max) {
  if (width(s, size, bold) <= max) return s;
  while (s && width(s + '…', size, bold) > max) s = s.slice(0, -1);
  return s.trimEnd() + '…';
}
function wrap(s, size, bold, max, lines) {
  const out = []; let cur = ''; const words = s.split(' ');
  for (let i = 0; i < words.length; i++) {
    const next = cur ? cur + ' ' + words[i] : words[i];
    if (!cur || width(next, size, bold) <= max) { cur = next; continue; }
    if (out.length === lines - 1) { cur = [cur, ...words.slice(i)].join(' '); break; }
    out.push(cur); cur = words[i];
  }
  if (cur) out.push(cur);
  return out.map((l) => cut(l, size, bold, max));
}

// ---------- Imágenes ----------
function readJpeg(b) {
  let o = 2; let orient = 1; let adobe = false;
  while (o + 9 < b.length) {
    if (b[o] !== 0xff) { o++; continue; }
    const m = b[o + 1];
    if (m === 0xff) { o++; continue; }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { o += 2; continue; }
    const len = b.readUInt16BE(o + 2);
    if (m === 0xe1 && b.toString('latin1', o + 4, o + 8) === 'Exif') orient = exifOrientation(b.subarray(o + 10, o + 2 + len));
    if (m === 0xee && b.toString('latin1', o + 4, o + 9) === 'Adobe') adobe = true;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const h = b.readUInt16BE(o + 5); const w = b.readUInt16BE(o + 7); const n = b[o + 9];
      const cs = { 1: '/DeviceGray', 3: '/DeviceRGB', 4: '/DeviceCMYK' }[n];
      if (!w || !h || !cs) return null;
      return { w, h, orient, dict: `/ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode${n === 4 && adobe ? ' /Decode [1 0 1 0 1 0 1 0]' : ''}`, data: b };
    }
    if (m === 0xda) return null;
    o += 2 + len;
  }
  return null;
}
// Las fotos de móvil suelen ir «tumbadas» con una marca de giro que el PDF no entiende: se aplica al dibujarlas
function exifOrientation(t) {
  try {
    const le = t.toString('latin1', 0, 2) === 'II';
    const u16 = (p) => (le ? t.readUInt16LE(p) : t.readUInt16BE(p)); const u32 = (p) => (le ? t.readUInt32LE(p) : t.readUInt32BE(p));
    const ifd = u32(4);
    for (let i = 0, n = u16(ifd); i < n; i++) {
      const p = ifd + 2 + i * 12;
      if (u16(p) === 0x0112) { const v = u16(p + 8); return v >= 1 && v <= 8 ? v : 1; }
    }
  } catch { /* EXIF incompleto */ }
  return 1;
}
function readPng(b) {
  const w = b.readUInt32BE(16); const h = b.readUInt32BE(20); const type = b[25];
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  if (b[24] !== 8 || !ch || b[28] || !w || !h || w * h > 40e6) return null;
  const idat = []; let plte = null; let trns = null;
  for (let o = 8; o + 8 <= b.length;) {
    const len = b.readUInt32BE(o); const t = b.toString('latin1', o + 4, o + 8); const d = b.subarray(o + 8, o + 8 + len);
    if (t === 'IDAT') idat.push(d); else if (t === 'PLTE') plte = d; else if (t === 'tRNS') trns = d; else if (t === 'IEND') break;
    o += 12 + len;
  }
  const row = w * ch;
  const raw = zlib.inflateSync(Buffer.concat(idat), { maxOutputLength: (row + 1) * h + 1024 });
  if (raw.length < (row + 1) * h || (type === 3 && !plte)) return null;
  const px = Buffer.alloc(row * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (row + 1)]; const src = y * (row + 1) + 1; const dst = y * row;
    for (let x = 0; x < row; x++) {
      const a = x >= ch ? px[dst + x - ch] : 0; const up = y ? px[dst + x - row] : 0; const c = y && x >= ch ? px[dst + x - row - ch] : 0;
      let p = 0;
      if (f === 1) p = a; else if (f === 2) p = up; else if (f === 3) p = (a + up) >> 1;
      else if (f === 4) { const e = a + up - c; const pa = Math.abs(e - a); const pb = Math.abs(e - up); const pc = Math.abs(e - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      px[dst + x] = raw[src + x] + p;
    }
  }
  const rgb = Buffer.alloc(w * h * 3); const alpha = Buffer.alloc(w * h, 255); let hasA = false;
  for (let i = 0; i < w * h; i++) {
    let r, g, bl, al = 255; const p = i * ch;
    if (type === 3) { const k = px[p]; r = plte[k * 3]; g = plte[k * 3 + 1]; bl = plte[k * 3 + 2]; if (trns && k < trns.length) al = trns[k]; } else if (ch < 3) { r = g = bl = px[p]; if (ch === 2) al = px[p + 1]; } else { r = px[p]; g = px[p + 1]; bl = px[p + 2]; if (ch === 4) al = px[p + 3]; }
    rgb[i * 3] = r; rgb[i * 3 + 1] = g; rgb[i * 3 + 2] = bl; alpha[i] = al; if (al < 255) hasA = true;
  }
  return { w, h, orient: 1, dict: '/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode', data: zlib.deflateSync(rgb), smask: hasA ? zlib.deflateSync(alpha) : null };
}
function readImage(file) {
  try {
    const b = fs.readFileSync(file);
    if (b[0] === 0xff && b[1] === 0xd8) return readJpeg(b);
    if (b.length > 33 && b.readUInt32BE(0) === 0x89504e47) return readPng(b);
  } catch { /* falta el archivo o está dañado: se pone el hueco sin foto */ }
  return null;
}

// ---------- Documento ----------
class Pdf {
  constructor(title) { this.objs = []; this.pages = []; this.images = new Map(); this.title = title; }
  add(dict, stream) { this.objs.push({ dict, stream }); return this.objs.length; }
  page() { this.pages.push([]); }
  op(s) { this.pages[this.pages.length - 1].push(s); }
  static n(v) { return (Math.round(v * 1000) / 1000).toString(); }
  color(hex, k) { return [1, 3, 5].map((i) => Pdf.n(parseInt(hex.slice(i, i + 2), 16) / 255)).join(' ') + ' ' + k; }
  // Coordenadas en mm desde arriba a la izquierda
  text(s, x, y, size, o = {}) {
    s = clean(s); if (!s) return;
    if (o.align === 'right') x -= width(s, size, o.bold); else if (o.align === 'center') x -= width(s, size, o.bold) / 2;
    this.op(`BT ${this.color(o.color || INK, 'rg')} /F${o.bold ? 2 : 1} ${size} Tf ${Pdf.n(x * MM)} ${Pdf.n((PH - y) * MM)} Td ${lit(s)} Tj ET`);
  }
  path(x, y, w, h, r = 0) {
    const n = (v) => Pdf.n(v * MM); const t = PH - y; const b = t - h; const R = x + w; const k = r * 0.4477;
    if (!r) return `${n(x)} ${n(b)} ${n(w)} ${n(h)} re`;
    return `${n(x + r)} ${n(b)} m ${n(R - r)} ${n(b)} l ${n(R - k)} ${n(b)} ${n(R)} ${n(b + k)} ${n(R)} ${n(b + r)} c ${n(R)} ${n(t - r)} l ${n(R)} ${n(t - k)} ${n(R - k)} ${n(t)} ${n(R - r)} ${n(t)} c ${n(x + r)} ${n(t)} l ${n(x + k)} ${n(t)} ${n(x)} ${n(t - k)} ${n(x)} ${n(t - r)} c ${n(x)} ${n(b + r)} l ${n(x)} ${n(b + k)} ${n(x + k)} ${n(b)} ${n(x + r)} ${n(b)} c h`;
  }
  rect(x, y, w, h, o = {}) {
    this.op(`q ${o.fill ? this.color(o.fill, 'rg') : ''} ${o.stroke ? this.color(o.stroke, 'RG') + ' 0.8 w' : ''} ${this.path(x, y, w, h, o.r)} ${o.fill && o.stroke ? 'B' : o.fill ? 'f' : 'S'} Q`);
  }
  image(file) {
    if (!this.images.has(file)) {
      const im = readImage(file);
      if (im) {
        const base = `/Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h}`;
        const sm = im.smask ? this.add(`${base} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode`, im.smask) : 0;
        im.id = this.add(`${base} ${im.dict}${sm ? ` /SMask ${sm} 0 R` : ''}`, im.data);
        delete im.data; delete im.smask;
      }
      this.images.set(file, im);
    }
    return this.images.get(file);
  }
  // Rellena el hueco recortando lo que sobra (como object-fit: cover, encuadrando algo hacia arriba)
  draw(im, x, y, w, h, r) {
    const turned = im.orient >= 5; const iw = turned ? im.h : im.w; const ih = turned ? im.w : im.h;
    const s = Math.max(w / iw, h / ih); const W = iw * s; const H = ih * s;
    const X = x - (W - w) / 2; const Y = PH - (y - (H - h) * 0.3) - H; // esquina inferior izquierda
    const m = { 1: [W, 0, 0, H, X, Y], 2: [-W, 0, 0, H, X + W, Y], 3: [-W, 0, 0, -H, X + W, Y + H], 4: [W, 0, 0, -H, X, Y + H], 5: [0, -H, -W, 0, X + W, Y + H], 6: [0, -H, W, 0, X, Y + H], 7: [0, H, W, 0, X, Y], 8: [0, H, -W, 0, X + W, Y] }[im.orient];
    this.op(`q ${this.path(x, y, w, h, r)} W n ${m.map((v) => Pdf.n(v * MM)).join(' ')} cm /I${im.id} Do Q`);
  }
  end() {
    const f1 = this.add('/Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding');
    const f2 = this.add('/Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding');
    const xo = [...this.images.values()].filter(Boolean).map((i) => `/I${i.id} ${i.id} 0 R`).join(' ');
    const res = this.add(`/Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> /XObject << ${xo} >>`);
    const parent = this.objs.length + this.pages.length * 2 + 1;
    const kids = this.pages.map((ops) => {
      const c = this.add('/Filter /FlateDecode', zlib.deflateSync(Buffer.from(ops.join('\n'), 'latin1')));
      return this.add(`/Type /Page /Parent ${parent} 0 R /MediaBox [0 0 595.28 841.89] /Resources ${res} 0 R /Contents ${c} 0 R`);
    });
    this.add(`/Type /Pages /Count ${kids.length} /Kids [${kids.map((k) => k + ' 0 R').join(' ')}]`);
    const root = this.add(`/Type /Catalog /Pages ${parent} 0 R /Lang (es)`);
    const info = this.add(`/Title ${lit(clean(this.title))}`);
    const out = [Buffer.from('%PDF-1.5\n%\xe2\xe3\xcf\xd3\n', 'latin1')]; let pos = out[0].length; const off = [];
    const put = (b) => { b = Buffer.isBuffer(b) ? b : Buffer.from(b, 'latin1'); out.push(b); pos += b.length; };
    this.objs.forEach((o, i) => {
      off.push(pos);
      put(`${i + 1} 0 obj\n<< ${o.dict}${o.stream ? ` /Length ${o.stream.length}` : ''} >>\n`);
      if (o.stream) { put('stream\n'); put(o.stream); put('\nendstream\n'); }
      put('endobj\n');
    });
    const x = pos;
    put(`xref\n0 ${off.length + 1}\n0000000000 65535 f \n${off.map((v) => String(v).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${off.length + 1} /Root ${root} 0 R /Info ${info} 0 R >>\nstartxref\n${x}\n%%EOF\n`);
    return Buffer.concat(out);
  }
}

const dmy = (d) => String(d || '').slice(0, 10).split('-').reverse().join('/');
// Dibujo de gatitos con el escudo y «Felina CanBonastre» para los gatos sin foto
const SIN_FOTO = (pdf) => pdf.image(path.join(__dirname, '..', 'public', 'img', 'gato-sin-foto-felina.jpg'));
const money = (c) => (c / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+,)/g, '.') + ' €';
// Datos que se pueden añadir o quitar de las fichas (el nombre, el sexo, la fecha y la colonia salen siempre)
const CAMPOS = { calle: 'Calle', pelaje: 'Pelaje', clinica: 'Clínica', nacimiento: 'Fecha de nacimiento', fallecido: 'Fallecimiento', precio: 'Precio', tratamiento: 'Tratamiento realizado', pagador: 'Quién lo ha pagado', notas: 'Notas' };
const CAMPOS_BASE = ['calle', 'pelaje', 'clinica', 'nacimiento', 'fallecido'];
const colony = (r) => r.colony_now || r.colony_name || 'Sin colonia';

// Sin desglose de la factura consta, al menos, la esterilización
const trat = (r) => (r.trat && r.trat.length ? r.trat : [{ c: 'Esterilización', a: r.cost_cents || 0 }]);

// rows: esterilizaciones de S.list (con cat_photo y birth_date), más trat [{ c: concepto, a: céntimos }] y pagador
// opts: { org, desde, hasta, colonia, hoy, campos }
function informe(rows, opts) {
  const periodo = opts.desde && opts.hasta ? `Del ${dmy(opts.desde)} al ${dmy(opts.hasta)}` : opts.desde ? `Desde el ${dmy(opts.desde)}` : opts.hasta ? `Hasta el ${dmy(opts.hasta)}` : 'Todas las fechas';
  const pdf = new Pdf('Informe de esterilizaciones · ' + periodo);
  const L = 14; const CW = PW - L * 2; const ver = new Set(opts.campos || CAMPOS_BASE);
  const head = () => {
    pdf.page();
    pdf.text('Informe de esterilizaciones', L, 13, 9, { bold: true, color: RED });
    pdf.text(periodo, PW - L, 13, 9, { align: 'right', color: GREY });
    pdf.rect(L, 16, CW, 0.4, { fill: RED });
  };

  // Portada
  pdf.page();
  const logo = pdf.image(path.join(__dirname, '..', 'public', 'img', 'logo-escudo.png'));
  if (logo) pdf.draw(logo, L, 14, 22, 22);
  pdf.text(cut(clean(opts.org), 13, true, 150), L + 27, 23, 13, { bold: true, color: RED });
  pdf.text('Can Bonastre Felino', L + 27, 29.5, 10.5, { color: GREY });
  pdf.rect(L, 40, CW, 0.6, { fill: RED });
  pdf.text('Informe de esterilizaciones', L, 55, 22, { bold: true });
  pdf.text(periodo, L, 64, 13);
  pdf.text(cut(clean(`${opts.colonia ? 'Colonia: ' + opts.colonia : 'Todas las colonias'} · Generado el ${dmy(opts.hoy)}`), 10, false, CW), L, 71, 10, { color: GREY });
  const by = new Map();
  for (const r of rows) { const k = colony(r); const t = by.get(k) || { m: 0, f: 0, c: 0 }; t[r.sex]++; t.c += r.cost_cents || 0; by.set(k, t); }
  const nm = rows.filter((r) => r.sex === 'm').length;
  const total = rows.reduce((a, r) => a + (r.cost_cents || 0), 0); const otros = rows.reduce((a, r) => a + ((r.payer || 'asociacion') === 'asociacion' ? 0 : r.cost_cents || 0), 0);
  const kpis = [[rows.length, rows.length === 1 ? 'Gato esterilizado' : 'Gatos esterilizados', RED], [nm, nm === 1 ? 'Macho' : 'Machos', SEXC.m], [rows.length - nm, rows.length - nm === 1 ? 'Hembra' : 'Hembras', SEXC.f]];
  if (ver.has('precio')) kpis.push([money(total), 'Coste total', INK]);
  kpis.forEach(([n, t, c], i) => {
    const w = (CW - 5 * (kpis.length - 1)) / kpis.length; const x = L + i * (w + 5);
    pdf.rect(x, 80, w, 27, { fill: SOFT, stroke: LINE, r: 3 });
    pdf.text(String(n), x + w / 2, 94, typeof n === 'string' ? Math.min(20, 20 * (w - 6) / width(n, 20, true)) : 26, { bold: true, align: 'center', color: c });
    pdf.text(t, x + w / 2, 101.5, 10, { align: 'center', color: GREY });
  });
  let y = 122;
  if (ver.has('precio') && otros) pdf.text(`De ese coste, ${money(otros)} no los ha pagado la asociación.`, L, 113, 9, { color: GREY });
  // Tabla con cabecera que se repite si salta de página · cols: [título, x (borde derecho)]
  const table = (title, first, cols, body) => {
    const thead = () => {
      pdf.rect(L, y, CW, 8, { fill: SOFT });
      pdf.text(first, L + 3, y + 5.5, 9.5, { bold: true });
      cols.forEach(([t, x]) => pdf.text(t, x, y + 5.5, 9.5, { bold: true, align: 'right' }));
      y += 8;
    };
    const need = 12 + 7.2 * body.length;
    if (y > 255 || (y > 130 && y + need > 281 && need < 250)) { head(); y = 28; } // mejor entera en la página siguiente que partida
    pdf.text(title, L, y, 13, { bold: true, color: RED }); y += 4; thead();
    for (const [name, ...vals] of body) {
      if (y > 274) { head(); y = 24; thead(); }
      pdf.text(cut(clean(name), 10, false, cols[0][1] - L - 22), L + 3, y + 5, 10);
      vals.forEach((v, i) => pdf.text(String(v), cols[i][1], y + 5, 10, { align: 'right', bold: cols[i][2] }));
      y += 7.2; pdf.rect(L, y, CW, 0.2, { fill: LINE });
    }
    y += 14;
  };
  const conP = ver.has('precio');
  table('Por colonia', 'Colonia', conP ? [['Machos', 115], ['Hembras', 138], ['Total', 158, true], ['Coste', 193]] : [['Machos', 130], ['Hembras', 160], ['Total', 193, true]],
    [...by].sort((a, b) => (b[1].m + b[1].f) - (a[1].m + a[1].f) || a[0].localeCompare(b[0], 'es')).map(([k, t]) => [k, t.m, t.f, t.m + t.f, ...(conP ? [money(t.c)] : [])]));
  if (ver.has('tratamiento')) {
    const tr = new Map();
    for (const r of rows) for (const i of trat(r)) { const t = tr.get(i.c) || { n: 0, a: 0 }; t.n++; t.a += i.a || 0; tr.set(i.c, t); }
    table('Tratamientos realizados', 'Tratamiento', conP ? [['Veces', 158, true], ['Coste', 193]] : [['Veces', 193, true]],
      [...tr].sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0], 'es')).map(([k, t]) => [k, t.n, ...(conP ? [money(t.a)] : [])]));
  }

  // Fichas: dos por fila, cuatro por página
  const G = 6; const W = (CW - G) / 2; const H = 126; const PH_W = W - 10; const FW = (PH_W - 4) / 2;
  // Datos de cada ficha en filas: [celda] a lo ancho o [celda, celda]; los que no constan no dejan hueco
  const layout = (r, lines) => {
    const half = [['Esterilización', dmy(r.date)], ['Colonia', colony(r)], ver.has('calle') && ['Calle', r.colony_street], ver.has('pelaje') && ['Pelaje', r.color], ver.has('clinica') && ['Clínica', r.clinic],
      ver.has('nacimiento') && ['Nacimiento', dmy(r.birth_date)], ver.has('fallecido') && r.deceased && ['Fallecido', dmy(r.deceased_date) || 'Sí'],
      ver.has('precio') && ['Precio', r.cost_cents ? money(r.cost_cents) : 'Sin coste'], ver.has('pagador') && ['Pagado por', r.pagador]]
      .filter(Boolean).map(([k, v]) => ({ k, v: wrap(clean(v), 10, false, FW, lines).map((t) => [t]) })).filter((c) => c.v.length);
    const out = []; for (let k = 0; k < half.length; k += 2) out.push(half.slice(k, k + 2));
    if (ver.has('tratamiento')) {
      const ts = trat(r); const max = lines === 1 && ts.length > 2 ? 2 : 3;
      out.push([{ k: 'Tratamiento', v: ts.slice(0, max).map((i, n) => {
        const more = n === max - 1 && ts.length > max ? ` (y ${ts.length - max} más)` : ''; const p = conP && ts.length > 1 ? money(i.a || 0) : '';
        return [cut(clean(i.c), 10, false, PH_W - (p ? width(p, 10) + 3 : 0) - width(more, 10)) + more, p];
      }) }]);
    }
    if (ver.has('notas') && clean(r.notes)) out.push([{ k: 'Notas', v: wrap(clean(r.notes), 10, false, PH_W, lines).map((t) => [t]) }]);
    return { rows: out, h: out.reduce((a, c) => a + 4.4 * Math.max(...c.map((x) => x.v.length)) + 5.2, 0) - 5.2 };
  };
  // Todas las fotos del informe con la misma altura: la que deja sitio a la ficha con más datos
  const room = (l) => H - 15 - 7 - 3.5 - l.h;
  const plan = rows.map((r) => { const l = layout(r, 2); return room(l) >= 46 ? l : layout(r, 1); });
  const PH_H = Math.max(32, plan.reduce((a, l) => Math.min(a, room(l)), 64));
  rows.forEach((r, i) => {
    if (i % 4 === 0) head();
    const left = L + (i % 2) * (W + G); const top = 22 + ((i % 4) >> 1) * (H + G);
    pdf.rect(left, top, W, H, { fill: '#ffffff', stroke: LINE, r: 4 });
    const pw = width(SEX[r.sex], 9.5, true) + 8;
    pdf.text(cut(clean(r.cat_name) || 'Sin nombre', 14, true, W - pw - 13), left + 5, top + 9.8, 14, { bold: true });
    pdf.rect(left + W - 5 - pw, top + 4.5, pw, 7.2, { fill: SEXC[r.sex], r: 3.5 });
    pdf.text(SEX[r.sex], left + W - 5 - pw / 2, top + 9.3, 9.5, { bold: true, align: 'center', color: '#ffffff' });
    const py = top + 15; const url = r.photo || r.cat_photo;
    const im = url && url.startsWith('/media/') ? pdf.image(path.join(config.dataDir, 'uploads', path.basename(url))) || SIN_FOTO(pdf) : SIN_FOTO(pdf);
    if (im) pdf.draw(im, left + 5, py, PH_W, PH_H, 3);
    else {
      pdf.rect(left + 5, py, PH_W, PH_H, { fill: SOFT, stroke: LINE, r: 3 });
      pdf.text(url ? 'Foto no disponible' : 'Sin foto', left + W / 2, py + PH_H / 2 + 1, 11, { align: 'center', color: GREY });
    }
    let fy = py + PH_H + 7;
    for (const cells of plan[i].rows) {
      cells.forEach((c, k) => {
        const x = left + 5 + k * (FW + 4);
        pdf.text(c.k.toUpperCase(), x, fy, 6.5, { bold: true, color: GREY });
        c.v.forEach(([t, p], j) => { pdf.text(t, x, fy + 4.4 * (j + 1), 10); if (p) pdf.text(p, left + 5 + PH_W, fy + 4.4 * (j + 1), 10, { align: 'right' }); });
      });
      fy += 4.4 * Math.max(...cells.map((c) => c.v.length)) + 5.2;
    }
  });

  const nPages = pdf.pages.length;
  pdf.pages.forEach((ops, i) => {
    const last = pdf.pages; pdf.pages = [ops];
    pdf.text(cut(clean(opts.org), 8, false, 130), L, 289, 8, { color: GREY });
    pdf.text(`Página ${i + 1} de ${nPages}`, PW - L, 289, 8, { align: 'right', color: GREY });
    pdf.pages = last;
  });
  return pdf.end();
}

module.exports = { informe, CAMPOS, CAMPOS_BASE };
