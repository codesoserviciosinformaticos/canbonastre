'use strict';
// Panel → Contabilidad: resumen, movimientos, gastos e ingresos, justificantes, cierres, donaciones y datos fiscales.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const config = require('../config');
const { get, all, run, now, audit, getSetting, setSetting } = require('../db');
const { str, int, sendCsv, fmtDate } = require('../util');
const A = require('../accounting');
const G = require('../gifts');

const router = express.Router();
router.param('id', (req, res, next, id) => (/^\d{1,9}$/.test(id) ? next() : next('route')));
// Submenú lateral: qué subapartado está abierto
router.use((req, res, next) => {
  const seg = req.path.split('/')[1] || '';
  res.locals.navSub = ['donaciones', 'cierres', 'fiscal'].includes(seg) ? seg
    : 'resumen';
  next();
});
const DIR = path.join(config.dataDir, 'justificantes');
const eur = (c) => (c / 100).toFixed(2).replace('.', ',');
const thisYear = () => new Date().getFullYear();
const yearOf = (q) => (/^\d{4}$/.test(String(q || '')) ? +q : thisYear());

// ---------- Resumen y movimientos ----------
function filters(q) {
  const y = yearOf(q.anio);
  const f = {
    anio: y,
    desde: A.validDate(q.desde) ? q.desde : `${y}-01-01`,
    hasta: A.validDate(q.hasta) ? q.hasta : `${y}-12-31`,
    tipo: ['ingreso', 'gasto'].includes(q.tipo) ? q.tipo : '',
    categoria: str(q.categoria, 80),
    q: str(q.q, 80).toLowerCase(),
  };
  let rows = A.movements(f.desde, f.hasta);
  if (f.tipo) rows = rows.filter((r) => r.kind === f.tipo);
  if (f.categoria) rows = rows.filter((r) => r.category === f.categoria);
  if (f.q) rows = rows.filter((r) => [r.concept, r.counterparty, r.nif, r.ref].join(' ').toLowerCase().includes(f.q));
  return { f, rows };
}

router.get('/', (req, res) => {
  const { f, rows } = filters(req.query);
  const all12 = A.movements(`${f.anio}-01-01`, `${f.anio}-12-31`);
  const months = Array.from({ length: 12 }, (_, i) => {
    const m = `${f.anio}-${String(i + 1).padStart(2, '0')}`;
    const s = A.summary(all12.filter((r) => r.date.startsWith(m)));
    return { m, ingresos: s.ingresos, gastos: s.gastos };
  });
  res.render('admin/contabilidad', {
    title: f.tipo === 'gasto' ? 'Gastos' : f.tipo === 'ingreso' ? 'Ingresos' : 'Contabilidad', f, rows: rows.slice().reverse(), sum: A.summary(rows), year: A.summary(all12), months,
    saldoInicial: A.balanceBefore(`${f.anio}-01-01`), CATEGORIES: A.CATEGORIES, METHODS: A.METHODS,
    closures: all('SELECT * FROM closures ORDER BY date_from DESC LIMIT 6'), gifts: G.stats(),
    years: Array.from({ length: 5 }, (_, i) => thisYear() - i),
  });
});

router.get('/movimientos.csv', (req, res) => {
  const { f, rows } = filters(req.query);
  audit(req.user, 'exportar_contabilidad', `${f.desde} – ${f.hasta} (${rows.length})`);
  sendCsv(res, `libro-ingresos-gastos-${f.desde}-${f.hasta}.csv`,
    ['Fecha', 'Tipo', 'Categoría', 'Concepto', 'Importe (€)', 'Forma de pago', 'Tercero', 'NIF', 'Nº factura / referencia', 'Origen', 'Asiento'],
    rows.map((r) => [r.date.split('-').reverse().join('/'), r.kind === 'ingreso' ? 'Ingreso' : 'Gasto', r.category, r.concept,
      (r.kind === 'gasto' ? '-' : '') + eur(r.amount_cents), A.METHODS[r.method] || r.method || '', r.counterparty || '', r.nif || '', r.ref || '',
      { cuota: 'Cuotas (automático)', felino: 'Felino (automático)', donacion: 'Donaciones (automático)', manual: 'Apunte manual' }[r.source], r.id]));
});

// ---------- Apuntes manuales (gastos y otros ingresos) ----------
const entryForm = (res, e, errors, status = 200) => res.status(status).render('admin/apunte-form', {
  title: e.id ? 'Editar apunte' : (e.kind === 'ingreso' ? 'Nuevo ingreso' : 'Nuevo gasto'), e, errors,
  CATEGORIES: A.CATEGORIES, AUTO: A.AUTO, METHODS: A.METHODS, closed: e.date ? A.closedOn(e.date) : null,
});
router.get('/nuevo', (req, res) => entryForm(res, { kind: req.query.tipo === 'ingreso' ? 'ingreso' : 'gasto', date: new Date().toISOString().slice(0, 10), method: 'transferencia' }));
router.post('/nuevo', (req, res) => {
  const { v, errors } = A.readEntry(req.body);
  const c = v.date && A.closedOn(v.date);
  if (c) errors.push(`El periodo «${c.label}» está cerrado: no se pueden añadir apuntes con esa fecha.`);
  if (errors.length) return entryForm(res, v, errors, 422);
  const r = run(`INSERT INTO ledger (date, kind, category, concept, amount_cents, method, counterparty, nif, invoice_ref, receipt, notes, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, v.date, v.kind, v.category, v.concept, v.amount_cents, v.method, v.counterparty, v.nif, v.invoice_ref, v.receipt, v.notes, req.user.id, now(), now());
  audit(req.user, 'contabilidad_' + v.kind, `${v.date} ${eur(v.amount_cents)} € ${v.concept}`);
  res.flash('ok', `${v.kind === 'gasto' ? 'Gasto' : 'Ingreso'} de ${eur(v.amount_cents)} € anotado.`);
  res.redirect('/admin/contabilidad?anio=' + v.date.slice(0, 4));
});
router.get('/apunte/:id', (req, res) => {
  const e = get('SELECT * FROM ledger WHERE id = ?', int(req.params.id));
  if (!e) return res.redirect('/admin/contabilidad');
  entryForm(res, { ...e, amount: eur(e.amount_cents) });
});
router.post('/apunte/:id', (req, res) => {
  const e = get('SELECT * FROM ledger WHERE id = ?', int(req.params.id));
  if (!e) return res.redirect('/admin/contabilidad');
  const { v, errors } = A.readEntry(req.body);
  for (const d of [e.date, v.date]) { const c = d && A.closedOn(d); if (c) { errors.push(`El periodo «${c.label}» está cerrado: el apunte no se puede cambiar.`); break; } }
  if (errors.length) return entryForm(res, { ...v, id: e.id }, errors, 422);
  run(`UPDATE ledger SET date = ?, kind = ?, category = ?, concept = ?, amount_cents = ?, method = ?, counterparty = ?, nif = ?, invoice_ref = ?, receipt = ?, notes = ?, updated_at = ? WHERE id = ?`,
    v.date, v.kind, v.category, v.concept, v.amount_cents, v.method, v.counterparty, v.nif, v.invoice_ref, v.receipt || e.receipt, v.notes, now(), e.id);
  audit(req.user, 'contabilidad_editado', `#${e.id} ${eur(v.amount_cents)} € ${v.concept}`);
  res.flash('ok', 'Apunte guardado.');
  res.redirect('/admin/contabilidad?anio=' + v.date.slice(0, 4));
});
router.post('/apunte/:id/eliminar', (req, res) => {
  const e = get('SELECT * FROM ledger WHERE id = ?', int(req.params.id));
  if (!e) return res.redirect('/admin/contabilidad');
  const c = A.closedOn(e.date);
  if (c) { res.flash('error', `El periodo «${c.label}» está cerrado: no se puede borrar el apunte.`); return res.redirect('/admin/contabilidad/apunte/' + e.id); }
  run('DELETE FROM ledger WHERE id = ?', e.id);
  audit(req.user, 'contabilidad_borrado', `#${e.id} ${e.date} ${eur(e.amount_cents)} € ${e.concept}`);
  res.flash('ok', 'Apunte borrado.');
  res.redirect('/admin/contabilidad?anio=' + e.date.slice(0, 4));
});

// Justificantes (facturas, tickets): imágenes o PDF, guardados fuera de la carpeta pública
const KINDS = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
router.post('/justificante', (req, res) => {
  const ext = KINDS[String(req.get('content-type') || '').split(';')[0]];
  const buf = req.body;
  if (!ext || !Buffer.isBuffer(buf) || !buf.length) return res.status(400).json({ error: 'Sube un PDF o una imagen (JPG, PNG o WebP).' });
  const magic = ext === 'pdf' ? buf.subarray(0, 5).toString('latin1') === '%PDF-' : ext === 'png' ? buf.readUInt32BE(0) === 0x89504e47
    : ext === 'jpg' ? buf[0] === 0xff && buf[1] === 0xd8 : buf.subarray(0, 4).toString('latin1') === 'RIFF';
  if (!magic) return res.status(400).json({ error: 'El archivo no es válido.' });
  fs.mkdirSync(DIR, { recursive: true });
  const name = crypto.randomBytes(12).toString('hex') + '.' + ext;
  fs.writeFileSync(path.join(DIR, name), buf);
  res.json({ file: name });
});
router.get('/justificante/:file', (req, res) => {
  const f = String(req.params.file);
  if (!/^[a-f0-9]{24}\.(pdf|png|jpe?g|webp)$/.test(f) || !fs.existsSync(path.join(DIR, f))) return res.sendStatus(404);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Disposition', 'inline');
  res.sendFile(path.join(DIR, f));
});

// ---------- Cierres ----------
router.get('/cierres', (req, res) => {
  const list = all('SELECT c.*, u.name AS by_name FROM closures c LEFT JOIN users u ON u.id = c.closed_by ORDER BY c.date_from DESC')
    .map((c) => ({ ...c, t: JSON.parse(c.totals), ok: A.hashOf(A.movements(c.date_from, c.date_to)) === c.hash }));
  const y = thisYear();
  const options = [];
  for (const yy of [y, y - 1, y - 2]) {
    options.push({ key: String(yy), label: `Año ${yy}` });
    for (let q = 4; q >= 1; q--) options.push({ key: `${yy}-T${q}`, label: `${q}.º trimestre ${yy}` });
    for (let m = 12; m >= 1; m--) options.push({ key: `${yy}-${String(m).padStart(2, '0')}`, label: A.period(`${yy}-${String(m).padStart(2, '0')}`).label });
  }
  const today = new Date().toISOString().slice(0, 10);
  res.render('admin/cierres', { title: 'Cierres contables', list, options: options.filter((o) => A.period(o.key).to < today) });
});
router.post('/cierres', (req, res) => {
  try {
    const id = A.close(str(req.body.periodo, 10), req.user, str(req.body.notes, 1000));
    const c = get('SELECT * FROM closures WHERE id = ?', id);
    audit(req.user, 'cierre_contable', `${c.label} (${c.hash.slice(0, 12)})`);
    res.flash('ok', `Periodo «${c.label}» cerrado. Ya no se pueden cambiar sus apuntes.`);
    res.redirect('/admin/contabilidad/cierres/' + id);
  } catch (e) { res.flash('error', e.message); res.redirect('/admin/contabilidad/cierres'); }
});
router.get('/cierres/:id', (req, res) => {
  const c = get('SELECT c.*, u.name AS by_name FROM closures c LEFT JOIN users u ON u.id = c.closed_by WHERE c.id = ?', int(req.params.id));
  if (!c) return res.redirect('/admin/contabilidad/cierres');
  const rows = A.movements(c.date_from, c.date_to);
  res.render('admin/cierre-informe', { c, tot: JSON.parse(c.totals), rows, ok: A.hashOf(rows) === c.hash, now: A.summary(rows), METHODS: A.METHODS });
});
// Reabrir: solo administradores, y solo el último cierre
router.post('/cierres/:id/reabrir', (req, res) => {
  if (req.user.role !== 'admin') { res.flash('error', 'Solo un administrador puede reabrir un cierre.'); return res.redirect('/admin/contabilidad/cierres'); }
  const c = get('SELECT * FROM closures WHERE id = ?', int(req.params.id));
  const last = get('SELECT id FROM closures ORDER BY date_to DESC LIMIT 1');
  if (!c || !last || last.id !== c.id) { res.flash('error', 'Solo se puede reabrir el último periodo cerrado.'); return res.redirect('/admin/contabilidad/cierres'); }
  run('DELETE FROM closures WHERE id = ?', c.id);
  audit(req.user, 'cierre_reabierto', `${c.label} — motivo: ${str(req.body.reason, 200) || 'sin indicar'}`);
  res.flash('ok', `Periodo «${c.label}» reabierto.`);
  res.redirect('/admin/contabilidad/cierres');
});

// ---------- Donaciones puntuales ----------
router.get('/donaciones', (req, res) => {
  const estado = G.STATUS[req.query.estado] ? req.query.estado : '';
  const rows = all(`SELECT * FROM gifts ${estado ? 'WHERE status = ?' : ''} ORDER BY created_at DESC LIMIT 500`, ...(estado ? [estado] : []));
  res.render('admin/donaciones', { title: 'Donaciones', rows, estado, STATUS: G.STATUS, PURPOSES: G.PURPOSES, stats: G.stats() });
});
// Registrar una donación recibida en mano o por transferencia
router.post('/donaciones', (req, res) => {
  const { v, errors } = G.read({ ...req.body, accept: '1' }, null);
  if (errors.length) { res.flash('error', errors.join(' ')); return res.redirect('/admin/contabilidad/donaciones'); }
  const date = A.validDate(req.body.date) ? req.body.date : new Date().toISOString().slice(0, 10);
  const c = A.closedOn(date);
  if (c) { res.flash('error', `El periodo «${c.label}» está cerrado.`); return res.redirect('/admin/contabilidad/donaciones'); }
  const g = G.create(v, { provider: 'manual', createdBy: req.user.id, status: 'pendiente' });
  G.markPaid(g.id, { provider: 'manual', ref: 'manual-' + g.id });
  run('UPDATE gifts SET paid_at = ? WHERE id = ?', date + 'T12:00:00.000Z', g.id);
  audit(req.user, 'donacion_manual', `#${g.id} ${eur(v.amount_cents)} €`);
  res.flash('ok', `Donación de ${eur(v.amount_cents)} € registrada.`);
  res.redirect('/admin/contabilidad/donaciones');
});
router.post('/donaciones/:id', (req, res) => {
  const g = G.byId(int(req.params.id));
  if (!g) return res.redirect('/admin/contabilidad/donaciones');
  const accion = str(req.body.accion, 20);
  if (accion === 'cobrada' && g.status === 'pendiente') { G.markPaid(g.id, { provider: g.provider || 'manual', ref: 'manual-' + g.id }); audit(req.user, 'donacion_cobrada', `#${g.id}`); res.flash('ok', 'Donación marcada como cobrada.'); }
  else if (accion === 'devuelta' && g.status === 'pagado') {
    const c = A.closedOn(g.paid_at);
    if (c) res.flash('error', `El periodo «${c.label}» está cerrado.`);
    else { run("UPDATE gifts SET status = 'devuelto', updated_at = ? WHERE id = ?", now(), g.id); audit(req.user, 'donacion_devuelta', `#${g.id}`); res.flash('ok', 'Donación marcada como devuelta.'); }
  }
  res.redirect('/admin/contabilidad/donaciones');
});
router.get('/donaciones/:id/certificado', (req, res) => {
  const g = G.byId(int(req.params.id));
  if (!g || g.status !== 'pagado') return res.redirect('/admin/contabilidad/donaciones');
  audit(req.user, 'certificado_donacion', `#${g.id}`);
  res.render('admin/donacion-certificado', { g, PURPOSES: G.PURPOSES, ley49: getSetting('fiscal_ley49') === '1' });
});

// ---------- Datos fiscales ----------
router.get('/fiscal', (req, res) => {
  const y = yearOf(req.query.anio);
  res.render('admin/fiscal', { title: 'Datos fiscales', y, m182: A.model182(y), m347: A.model347(y), sum: A.summary(A.movements(`${y}-01-01`, `${y}-12-31`)),
    years: Array.from({ length: 5 }, (_, i) => thisYear() - i), ley49: getSetting('fiscal_ley49') === '1', LIMIT_347: A.LIMIT_347 });
});
router.post('/fiscal', (req, res) => {
  setSetting('fiscal_ley49', req.body.ley49 ? '1' : '0');
  audit(req.user, 'ajustes_fiscales', req.body.ley49 ? 'acogida a la Ley 49/2002' : 'no acogida a la Ley 49/2002');
  res.flash('ok', 'Régimen fiscal guardado.');
  res.redirect('/admin/contabilidad/fiscal');
});
router.get('/fiscal/182.csv', (req, res) => {
  const y = yearOf(req.query.anio);
  const rows = A.model182(y);
  audit(req.user, 'exportar_182', `${y} (${rows.length})`);
  sendCsv(res, `modelo-182-${y}.csv`, ['NIF declarado', 'Apellidos y nombre / razón social', 'Código provincia', 'Clave (A: donativo)', 'Importe (€)', 'Nº de donaciones', 'Recurrente (3 años)'],
    rows.map((r) => [r.nif, r.name, r.provincia, 'A', eur(r.total), r.n, r.recurrente ? 'Sí' : 'No']));
});
router.get('/fiscal/347.csv', (req, res) => {
  const y = yearOf(req.query.anio);
  const rows = A.model347(y);
  audit(req.user, 'exportar_347', `${y} (${rows.length})`);
  sendCsv(res, `modelo-347-${y}.csv`, ['NIF', 'Nombre / razón social', 'Clave', 'Importe anual (€)', '1T (€)', '2T (€)', '3T (€)', '4T (€)'],
    rows.map((r) => [r.nif, r.counterparty, r.kind === 'gasto' ? 'A (adquisiciones)' : 'B (entregas)', eur(r.total), eur(r.t1), eur(r.t2), eur(r.t3), eur(r.t4)]));
});
router.get('/fiscal/cuentas', (req, res) => {
  const y = yearOf(req.query.anio);
  const rows = A.movements(`${y}-01-01`, `${y}-12-31`);
  const prev = A.summary(A.movements(`${y - 1}-01-01`, `${y - 1}-12-31`));
  res.render('admin/cuentas-anuales', { y, s: A.summary(rows), prev, saldoInicial: A.balanceBefore(`${y}-01-01`), CATEGORIES: A.CATEGORIES,
    closed: get('SELECT * FROM closures WHERE date_from <= ? AND date_to >= ?', `${y}-01-01`, `${y}-12-31`) });
});

module.exports = router;
