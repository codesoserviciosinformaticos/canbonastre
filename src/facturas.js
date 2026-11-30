'use strict';
/*
 * Lectura de facturas veterinarias en PDF (sin servicios externos ni dependencias): saca el texto del PDF
 * y reconoce la clínica, el número y la fecha de la factura, el gato, los conceptos con su importe y si está pendiente de pago.
 * Es una ayuda para no teclear: el resultado siempre se revisa en el formulario antes de guardar.
 * Las facturas en foto (JPG, PNG…) se guardan igual, pero no se leen.
 */
const zlib = require('zlib');

/** Texto del PDF, línea a línea (operadores Tj / TJ de los flujos de contenido) */
function pdfLines(buf) {
  const s = buf.toString('latin1');
  const out = [];
  const re = /stream\r?\n/g; let m;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length;
    const end = s.indexOf('endstream', start);
    if (end < 0) break;
    const head = s.slice(Math.max(0, m.index - 400), m.index);
    let data = buf.subarray(start, end);
    if (/FlateDecode/.test(head)) { try { data = zlib.inflateSync(data); } catch { try { data = zlib.inflateRawSync(data.subarray(2)); } catch { continue; } } }
    const t = data.toString('latin1');
    if (!/T[jJ]/.test(t)) continue;
    const unesc = (x) => x.replace(/\\(\d{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8))).replace(/\\([nrtbf()\\])/g, (_, c) => ({ n: ' ', r: '', t: ' ', b: '', f: '' }[c] ?? c));
    const tok = /\[((?:[^\]\\]|\\.)*)\]\s*TJ|\(((?:[^()\\]|\\.)*)\)\s*Tj|<([0-9A-Fa-f]+)>\s*Tj|(T\*|Td|TD|ET)/g; let k; let line = '';
    while ((k = tok.exec(t))) {
      if (k[1] != null) line += [...k[1].matchAll(/\(((?:[^()\\]|\\.)*)\)|<([0-9A-Fa-f]+)>|(-?\d+\.?\d*)/g)].map((p) => (p[1] != null ? unesc(p[1]) : p[2] ? Buffer.from(p[2], 'hex').toString('latin1') : (parseFloat(p[3]) < -200 ? ' ' : ''))).join('');
      else if (k[2] != null) line += unesc(k[2]);
      else if (k[3]) line += Buffer.from(k[3], 'hex').toString('latin1');
      else { if (line.trim()) out.push(line.replace(/\s+/g, ' ').trim()); line = ''; }
    }
    if (line.trim()) out.push(line.replace(/\s+/g, ' ').trim());
  }
  // Textos en UTF-8 guardados como latin1 (p. ej. «MEDICACIÃ\u0093») se corrigen
  return out.map((l) => (/[ÃÂ][\u0080-¿]/.test(l) ? Buffer.from(l, 'latin1').toString('utf8') : l));
}

const NUM = /^-?\d{1,3}(?:\.\d{3})*,\d{2}$|^-?\d+,\d{2}$/;
const toCents = (v) => Math.round(parseFloat(String(v).replace(/\./g, '').replace(',', '.')) * 100);
const NIF_RE = /\b([A-HJ-NP-SUVW]\d{7}[0-9A-J]|\d{8}[A-Z]|[XYZ]\d{7}[A-Z])\b/g;
const LABEL = /^(total|cobrat|cobrado|forma (de )?pag|data|fecha|pendent|pendiente|iva|bi|base|quantitat|cantidad|concepte|concepto|cod\.?barres|c[oó]digo|dte|dto|descuento|import|importe|preu|precio|factura|p[aà]gina|data impressi|fecha impresi|n[uú]m|telf|tel[eé]fono|cif|nif|ates per|atendido|n\.h\.c|subtotal|ref)/i;
const titleCase = (s) => s.toLowerCase().replace(/(^|[\s(+/-])([a-zà-ÿ])/g, (m, a, b) => a + b.toUpperCase()).replace(/\b(De|Del|La|El|Y|I|En|Gat|Gato)\b/g, (w) => w.toLowerCase()).replace(/^./, (c) => c.toUpperCase());

/**
 * Interpreta la factura. ctx = { clinics: [{id, name, nif}], legalNif }.
 * Devuelve { refs, date, clinic_id, clinicGuess, cat_name, sex, items, total, pending, buyer, warnings }
 */
function parseInvoice(lines, ctx = {}) {
  const text = lines.join('\n');
  const r = { cats: [], refs: [], date: '', clinic_id: null, clinicGuess: null, cat_name: '', sex: '', items: [], total: 0, pending: false, buyer: null, warnings: [] };
  if (!lines.length) { r.warnings.push('No se ha podido leer el texto de la factura (puede ser una imagen escaneada): rellena los datos a mano.'); return r; }
  // Números y fecha de factura
  for (const m of text.matchAll(/(?:N[uú]m\.?\s*(?:de\s*)?Factura|Factura\s*n[º°o.]*|N[º°]\s*factura)\s*:?\s*([A-Z0-9][A-Z0-9\-\/.]{2,30})/gi)) if (!r.refs.includes(m[1])) r.refs.push(m[1]);
  const dm = text.match(/(?:Data|Fecha)\s*(?:de\s*)?Factura\s*:?\s*(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/i) || text.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
  if (dm) { const y = dm[3].length === 2 ? '20' + dm[3] : dm[3]; r.date = `${y}-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}`; }
  // NIF/CIF: el de una clínica conocida identifica la clínica; el otro es el del cliente (a nombre de quién está)
  const nifs = [...new Set([...text.matchAll(NIF_RE)].map((m) => m[1]))];
  const known = (ctx.clinics || []).find((c) => c.nif && nifs.includes(String(c.nif).toUpperCase()));
  if (known) r.clinic_id = known.id;
  else {
    const byName = (ctx.clinics || []).find((c) => c.name && text.toLowerCase().includes(c.name.toLowerCase().slice(0, 12)));
    if (byName) r.clinic_id = byName.id;
    else r.clinicGuess = { name: titleCase(lines[0] || ''), nif: nifs[0] || '', email: (text.match(/[\w.+-]+@[\w-]+\.[\w.]+/) || [''])[0], phone: (text.match(/Tel[fé.]*[^\d]{0,6}(\d{9})/i) || [])[1] || '' };
  }
  const clinicNif = known ? String(known.nif).toUpperCase() : (r.clinicGuess && r.clinicGuess.nif);
  const buyerNif = nifs.find((n) => n !== clinicNif);
  if (buyerNif) {
    const i = lines.findIndex((l) => l.includes(buyerNif));
    const nameLine = lines.slice(0, Math.max(0, i)).reverse().find((l) => /^(ASSOCIA|ASOCIA|AAVV|A\.V\.|ASSOC|AJUNTAMENT|AYUNTAMIENTO|AYTO|AJ\.)/i.test(l));
    r.buyer = { nif: buyerNif, name: nameLine ? titleCase(nameLine) : '' };
    if (/piera\s*felina/i.test(r.buyer.name)) r.warnings.push(`Factura a nombre de ${r.buyer.name}: se registra como gasto de la asociación (lo pagáis vosotros como donación a Piera Felina). Si esta la paga Piera Felina, elige «Piera Felina» en «¿Quién paga?».`);
    else if (/ajuntament|ayuntamiento/i.test(r.buyer.name)) r.warnings.push(`Factura a nombre de ${r.buyer.name}: se marca como pagada por el Ayuntamiento (no es gasto de la asociación).`);
    else if (ctx.legalNif && buyerNif !== String(ctx.legalNif).toUpperCase()) r.warnings.push(`La factura está a nombre de ${r.buyer.name || 'otra entidad'} (NIF ${buyerNif}), no de la asociación (NIF ${ctx.legalNif}). Pide a la clínica que la emita a vuestro nombre antes de contabilizarla.`);
  }
  r.pending = /\bpendent\b|\bpendiente\b/i.test(text) && !/\bpagat\b|\bpagado\b|\bcobrado\b/i.test(text.replace(/cobrat\s*\n/i, ''));
  // Gatos: cada paciente («SUNNY(CAN BONASTRE/JOSUE)» + fecha) abre un bloque; sus conceptos van detrás
  const PAT = /^([A-ZÀ-Ú0-9][A-ZÀ-Ú0-9 .'\-]{0,40}?)\s*\(([^)]*)\)$/;
  const DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/;
  const catName = (raw) => titleCase(raw.trim()).replace(/^(Gata|Gato|Gat|Gatita|Gatito)\s+/i, '').trim() || titleCase(raw.trim());
  let cur = null;
  const catFor = (name) => { let c = r.cats.find((x) => x.name.toLowerCase() === name.toLowerCase()); if (!c) { c = { name, date: '', items: [], sex: '' }; r.cats.push(c); } return c; };
  // Conceptos: texto seguido de varias cifras (código, IVA, precio, descuento, importe): el importe es la última cifra con decimales
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const pm = l.match(PAT);
    if (pm && DATE.test(lines[i + 1] || '')) {
      cur = catFor(catName(pm[1]));
      const dd = lines[i + 1].match(DATE); if (!cur.date) cur.date = `${dd[3].length === 2 ? '20' + dd[3] : dd[3]}-${dd[2].padStart(2, '0')}-${dd[1].padStart(2, '0')}`;
      continue;
    }
    if (/^(Total|Cobrat|Cobrado)$/i.test(l)) cur = null; // fin de las líneas de la factura
    if (!/[a-zà-ÿ]{3}/i.test(l) || LABEL.test(l) || NUM.test(l) || /\d{2}\/\d{2}\/\d{2,4}/.test(l) || /@|^C\/|^\d{5}\b|^(AVDA|AVENIDA|CALLE|CARRER|PLAZA)/i.test(l)) continue;
    const run = [];
    for (let j = i + 1; j < Math.min(lines.length, i + 8); j++) { if (NUM.test(lines[j]) || /^\d{1,8}$/.test(lines[j])) run.push(lines[j]); else break; }
    const dec = run.filter((x) => NUM.test(x));
    if (dec.length >= 2) {
      const a = toCents(dec[dec.length - 1]);
      if (a > 0) { const it = { c: titleCase(l).slice(0, 120), a }; r.items.push(it); if (cur) cur.items.push(it); }
      continue;
    }
    const same = l.match(/^(.*[a-zà-ÿ].*?)\s+(\d{1,3}(?:\.\d{3})*,\d{2})\s*€?$/i); // «Concepto … 45,00» en la misma línea
    if (same && !LABEL.test(same[1])) r.items.push({ c: titleCase(same[1]).slice(0, 120), a: toCents(same[2]) });
  }
  r.total = r.items.reduce((t, i) => t + i.a, 0);
  // Sexo de cada gato según su intervención; los gatos sin conceptos se descartan
  const sexOf = (txt) => (/orqui|castra|macho|mascle/i.test(txt) ? 'm' : /ovario|ovh|histerect|hembra|femella/i.test(txt) ? 'f' : '');
  r.cats = r.cats.filter((c) => c.items.length).map((c) => ({ ...c, sex: sexOf(c.items.map((i) => i.c).join(' ')), total: c.items.reduce((t, i) => t + i.a, 0) }));
  if (r.cats.length) { r.cat_name = r.cats[0].name; r.sex = r.cats[0].sex; }
  else r.sex = sexOf(r.items.map((i) => i.c).join(' '));
  if (r.pending) r.warnings.push('La factura figura como pendiente de pago.');
  if (!r.items.length) r.warnings.push('No se han reconocido los conceptos: añádelos a mano.');
  return r;
}

module.exports = { pdfLines, parseInvoice };
