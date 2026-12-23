'use strict';
// Panel → Can Bonastre Felino: donantes, altas y bajas, pagos de cuotas y contabilidad (cobrado, impagos, previsión).
const express = require('express');
const { get, all, run, now, audit, tx } = require('../db');
const { requireAdmin } = require('../auth');
const { str, int, fmtDate, sendCsv, fmtMoney } = require('../util');
const D = require('../donations');

const router = express.Router();
// Submenú lateral: qué subapartado está abierto
router.use((req, res, next) => {
  res.locals.navSub = /^\/colonias/.test(req.path) ? 'colonias' : /^\/esterilizaciones/.test(req.path) ? 'esterilizaciones' : /^\/clinicas/.test(req.path) ? 'clinicas' : /^\/gatos/.test(req.path) ? 'gatos' : /^\/gastos/.test(req.path) ? 'gastos' : 'donantes';
  next();
});
// Tras guardar gatos o esterilizaciones, el censo de las colonias nunca queda por debajo de las fichas
router.use((req, res, next) => {
  if (req.method === 'POST' && /^\/(gatos|esterilizaciones|gastos)/.test(req.path)) {
    res.on('finish', () => { try { const ch = require('../colonias').syncFloors(); for (const x of ch) audit(req.user, 'colonia_censo_ajustado', `${x.name}: ${x.changed.join(', ')}`); } catch { /* sin colonias */ } });
  }
  next();
});
router.param('id', (req, res, next, id) => (/^\d{1,9}$/.test(id) ? next() : next('route')));

const filterSql = (q) => {
  const w = []; const p = [];
  if (D.STATUS[q.estado]) { w.push('d.status = ?'); p.push(q.estado); }
  if (q.q) { w.push('(d.name LIKE ? OR d.email LIKE ? OR d.phone LIKE ?)'); p.push(`%${q.q}%`, `%${q.q}%`, `%${q.q}%`); }
  return { sql: w.length ? 'WHERE ' + w.join(' AND ') : '', params: p };
};

router.get('/', (req, res) => {
  const q = { estado: str(req.query.estado, 20), q: str(req.query.q, 100) };
  const f = filterSql(q);
  const donors = all(`SELECT d.*, (SELECT SUM(amount_cents) FROM donation_payments WHERE donor_id = d.id AND status = 'pagado') AS total_paid,
      (SELECT COUNT(*) FROM donation_payments WHERE donor_id = d.id AND status = 'fallido') AS failures
    FROM donors d ${f.sql} ORDER BY d.status = 'impagado' DESC, d.status = 'pendiente_pago' DESC, d.created_at DESC LIMIT 500`, ...f.params);
  const payments = all(`SELECT p.*, d.name FROM donation_payments p JOIN donors d ON d.id = p.donor_id ORDER BY p.created_at DESC LIMIT 60`);
  // Movimientos: altas (primer pago), bajas y solicitudes
  const moves = all(`SELECT * FROM (
      SELECT 'solicitud' AS kind, id, name, amount_cents, created_at AS at FROM donors
      UNION ALL SELECT 'alta', id, name, amount_cents, activated_at FROM donors WHERE activated_at IS NOT NULL
      UNION ALL SELECT 'baja', id, name, amount_cents, cancelled_at FROM donors WHERE cancelled_at IS NOT NULL
    ) ORDER BY at DESC LIMIT 40`);
  // Contabilidad por meses (últimos 12)
  const months = all(`SELECT substr(created_at, 1, 7) AS ym, SUM(CASE WHEN status = 'pagado' THEN amount_cents ELSE 0 END) AS paid,
      SUM(CASE WHEN status = 'fallido' THEN 1 ELSE 0 END) AS failed, SUM(CASE WHEN status = 'pagado' THEN 1 ELSE 0 END) AS n
    FROM donation_payments GROUP BY ym ORDER BY ym DESC LIMIT 12`);
  res.render('admin/felino', { title: 'Can Bonastre Felino', donors, payments, moves, months, stats: D.stats(), q, STATUS: D.STATUS });
});

router.get('/donantes.csv', (req, res) => {
  const rows = all('SELECT d.*, (SELECT SUM(amount_cents) FROM donation_payments WHERE donor_id = d.id AND status = \'pagado\') AS total_paid FROM donors d ORDER BY d.created_at');
  audit(req.user, 'exportar_felino_donantes', `${rows.length} registros`);
  sendCsv(res, `felino-donantes-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Nº', 'Nombre', 'Email', 'Teléfono', 'Aportación mensual (€)', 'Estado', 'Alta solicitada', 'Activo desde', 'Próximo cobro', 'Baja', 'Motivo de baja', 'Total aportado (€)', 'Pasarela'],
    rows.map((d) => [d.id, d.name, d.email, d.phone, (d.amount_cents / 100).toFixed(2).replace('.', ','), D.STATUS[d.status], fmtDate(d.created_at), fmtDate(d.activated_at),
      fmtDate(d.current_period_end), fmtDate(d.cancelled_at), d.cancel_reason, ((d.total_paid || 0) / 100).toFixed(2).replace('.', ','), d.provider]));
});
router.get('/pagos.csv', (req, res) => {
  const rows = all('SELECT p.*, d.name, d.email FROM donation_payments p JOIN donors d ON d.id = p.donor_id ORDER BY p.created_at');
  audit(req.user, 'exportar_felino_pagos', `${rows.length} registros`);
  sendCsv(res, `felino-pagos-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Fecha', 'Donante', 'Email', 'Concepto', 'Importe (€)', 'Estado', 'Tipo', 'Periodo desde', 'Periodo hasta', 'Pasarela', 'Referencia', 'Nota'],
    rows.map((p) => [fmtDate(p.created_at), p.name, p.email, D.CONCEPT, (p.amount_cents / 100).toFixed(2).replace('.', ','), p.status, p.kind,
      fmtDate(p.period_start), fmtDate(p.period_end), p.provider, p.provider_ref, p.note]));
});

// ---------- Colonias felinas (mapa, censo e informe para el Ayuntamiento) ----------
const C = require('../colonias');
const syncCensus = (req) => { for (const x of C.syncFloors()) audit(req.user, 'colonia_censo_ajustado', `${x.name}: ${x.changed.join(', ')}`); };
const coloniesView = (req, res, col, errors, status = 200) => {
  if (status === 200) { syncCensus(req); if (col && col.id) col = C.byId(col.id) || col; }
  const fl = C.floors();
  const list = C.list(false);
  res.status(status).render('admin/colonias', { title: 'Colonias felinas', all: list, col, errors, nueva: req.query.nueva === '1', tot: C.totals(list.filter((x) => x.status === 'activa')), floor: (col && col.id && fl[col.id]) || { m: 0, f: 0, sm: 0, sf: 0 }, CATS: require('../esterilizaciones').catsByColony(true) });
};
router.get('/colonias', (req, res) => coloniesView(req, res, null));
router.get('/colonias.csv', (req, res) => {
  syncCensus(req);
  const list = C.list(false);
  sendCsv(res, `colonias-felinas-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Colonia', 'Calle', 'Total adultos', 'Machos', 'Hembras', 'Adultos sin identificar', 'Crías', 'Crías macho', 'Crías hembra', 'Crías sin identificar', 'Machos esterilizados', 'Hembras esterilizadas', 'Punto de alimentación', 'Estado', 'Notas', 'Actualizada'],
    list.map((c) => [c.name, C.streetOf(c), c.males + c.females + (c.adults_u || 0), c.males, c.females, c.adults_u || 0, c.kittens, c.kittens_m, c.kittens_f, c.kittens_u, c.sterilized_males, c.sterilized_females, c.feeding_point ? 'Sí' : 'No', c.status, c.notes, fmtDate(c.updated_at)]));
});
router.get('/colonias/informe', (req, res) => {
  syncCensus(req);
  const list = C.list(true);
  audit(req.user, 'informe_colonias', `${list.length} colonias`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.render('admin/colonias-informe', { list: list.map((c) => { const p = c.lat != null ? C.approxPoint(c) : {}; return { ...c, ap_lat: p.lat, ap_lng: p.lng, ap_r: p.r }; }), tot: C.totals(list), stats: D.stats() });
});
router.post('/colonias/situar', async (req, res) => {
  const hit = await require('../geo').byAddress(str(req.body.address, 200));
  res.json(hit ? { lat: hit.lat, lng: hit.lng, label: hit.label } : {});
});
router.get('/colonias/:id', (req, res) => {
  const col = C.byId(int(req.params.id));
  if (!col) return res.redirect('/admin/felino/colonias');
  coloniesView(req, res, col);
});
// Si no se ha situado a mano, se busca la posición por la dirección (CartoCiudad)
async function locate(v) {
  if (v.lat != null && v.lng != null) return true;
  const hit = await require('../geo').byAddress(v.address).catch(() => null);
  if (hit && require('../geo').insideArea(hit.lat, hit.lng, 400)) { v.lat = hit.lat; v.lng = hit.lng; return true; }
  return false;
}
const NOT_LOCATED = ' No hemos encontrado la dirección en el mapa: pulsa «Situar en el mapa» o haz clic en el mapa donde está la colonia y vuelve a guardar.';

router.post('/colonias', async (req, res) => {
  const { v, errors } = C.read(req.body);
  if (errors.length) return coloniesView(req, res, v, errors, 422);
  const located = await locate(v);
  const id = C.save(v);
  C.refreshPublic(id).catch(() => {});
  audit(req.user, 'colonia_nueva', v.name);
  res.flash(located ? 'ok' : 'error', `Colonia «${v.name}» añadida.` + (located ? '' : NOT_LOCATED));
  res.redirect('/admin/felino/colonias/' + id);
});
router.post('/colonias/:id', async (req, res) => {
  const col = C.byId(int(req.params.id));
  if (!col) return res.redirect('/admin/felino/colonias');
  const { v, errors } = C.read(req.body);
  // Nunca menos que los gatos con ficha en esta colonia
  const raised = C.applyFloor(v, C.floors()[col.id]);
  if (errors.length) return coloniesView(req, res, { ...v, id: col.id }, errors, 422);
  // Si se ha cambiado la dirección sin mover el marcador, se vuelve a situar
  if (v.address !== col.address && v.lat === col.lat && v.lng === col.lng) { v.lat = null; v.lng = null; }
  const located = await locate(v);
  C.save(v, col.id);
  C.refreshPublic(col.id).catch(() => {});
  audit(req.user, 'colonia_editada', v.name);
  res.flash(located ? 'ok' : 'error', 'Colonia guardada.' + (raised.length ? ' Ajustado al mínimo de gatos con ficha (' + raised.join(' · ') + ').' : '') + (located ? '' : NOT_LOCATED));
  res.redirect('/admin/felino/colonias/' + col.id);
});
router.post('/colonias/:id/eliminar', (req, res) => {
  const col = C.byId(int(req.params.id));
  if (col) { run('DELETE FROM colonies WHERE id = ?', col.id); audit(req.user, 'colonia_borrada', col.name); res.flash('ok', 'Colonia eliminada.'); }
  res.redirect('/admin/felino/colonias');
});

// ---------- Añadir un socio/a a mano (vecino/a del portal o persona nueva) ----------
const felinoUsers = () => { const fm = D.byUsers(); return all("SELECT id, name, email, phone FROM users WHERE status != 'bloqueado' ORDER BY name COLLATE NOCASE").map((u) => ({ ...u, felino: !!fm.get(u) })); };
const safeBack = (v) => { const s = str(v, 200); return /^\/admin\/vecinos(\/|\?|$)/.test(s) ? s : ''; };
router.get('/nuevo', (req, res) => {
  const uid = int(req.query.user);
  const u = uid ? get('SELECT id, name, email, phone FROM users WHERE id = ?', uid) : null;
  const back = safeBack(req.query.back);
  if (u) {
    const ex = D.existingFor(u.id, u.email);
    if (ex) { res.flash('ok', `${u.name} ya es socio/a de Can Bonastre Felino.`); return res.redirect('/admin/felino/' + ex.id); }
  }
  res.render('admin/felino-nuevo', { title: 'Añadir socio/a · Can Bonastre Felino', users: felinoUsers(), errors: [], consentVersion: D.CONSENT_VERSION,
    form: u ? { user_id: u.id, name: u.name, email: u.email, phone: u.phone, amount: 5, back } : { amount: 5, back } });
});
// Hoja de consentimiento con los datos ya puestos (sirve en blanco para imprimir y para el registro guardado)
const renderDoc = (res, vars) => new Promise((ok, ko) => res.app.render('admin/_felino-consent-doc', { site: res.locals.site, version: D.CONSENT_VERSION, ...vars }, (e, html) => (e ? ko(e) : ok(html))));
const longDate = (d) => new Date(d || Date.now()).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Madrid' });
const euroTxt = (n) => (Math.round(n * 100) / 100).toFixed(2).replace('.', ',').replace(',00', '');
router.get('/consentimiento/imprimir', (req, res) => {
  const q = req.query;
  const n = parseFloat(String(q.amount || '').replace(',', '.'));
  res.render('admin/felino-consent-print', { title: 'Hoja de alta y consentimiento · Can Bonastre Felino', back: '/admin/felino/nuevo', version: D.CONSENT_VERSION,
    p: { name: str(q.name, 120), email: str(q.email, 160), phone: str(q.phone, 30), amount: n > 0 ? euroTxt(n) : '', method: D.METHODS[q.method] || '', date: '' } });
});
router.get('/:id/consentimiento', (req, res) => {
  const d = D.byId(int(req.params.id));
  const c = d && D.consentOf(d.id);
  if (!c) return res.redirect('/admin/felino/' + (d ? d.id : ''));
  audit(req.user, 'felino_ver_consentimiento', `donante #${d.id}`);
  res.render('admin/felino-consent-print', { title: 'Consentimiento · ' + d.name, back: '/admin/felino/' + d.id, record: { ...c, methodLabel: D.CONSENT_METHODS[c.method] } });
});

router.post('/nuevo', async (req, res) => {
  const b = req.body;
  const uid = int(b.user_id);
  const u = uid ? get('SELECT id, name, email, phone FROM users WHERE id = ?', uid) : null;
  const v = { user_id: u ? u.id : null, name: str(b.name, 120) || (u ? u.name : ''), email: (str(b.email, 160) || (u && u.email) || '').toLowerCase(),
    phone: str(b.phone, 30) || (u && u.phone) || '', method: D.METHODS[b.method] ? b.method : 'efectivo', notes: str(b.notes, 2000),
    first_payment: !!b.first_payment, consent: !!b.consent, amount: str(b.amount, 10), back: safeBack(b.back) };
  const euros = parseFloat(String(b.amount || '').replace(',', '.'));
  const errors = [];
  if (v.name.length < 2) errors.push('Escribe el nombre de la persona.');
  if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) errors.push('El email no parece correcto.');
  if (!(euros >= D.MIN_CENTS / 100 && euros <= 5000)) errors.push(`La aportación mínima es de ${D.MIN_CENTS / 100} € al mes.`);
  const cm = ['firma', 'papel', 'verbal'].includes(b.consent_method) ? b.consent_method : '';
  const sig = String(b.consent_sig || '');
  const signer = str(b.consent_signer, 120) || v.name;
  v.consent = !!cm;
  if (!cm) errors.push('Falta el consentimiento: pulsa la casilla del paso 3 para que la persona lea la hoja de protección de datos y la acepte.');
  if (cm === 'firma' && !(sig.length > 1500 && sig.length < 600000 && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(sig))) errors.push('La firma no ha llegado bien: vuelve a pedir que firme.');
  const ex = D.existingFor(v.user_id, v.email);
  if (ex) errors.push(`${ex.name} ya es socio/a (o tiene el alta en marcha): búscalo en la lista de donantes.`);
  if (errors.length) return res.status(400).render('admin/felino-nuevo', { title: 'Añadir socio/a · Can Bonastre Felino', users: felinoUsers(), errors, form: { ...v, consent: false }, consentVersion: D.CONSENT_VERSION });
  const cents = Math.round(euros * 100);
  const id = D.createManual({ ...v, amount_cents: cents }, req.user);
  // Hoja de consentimiento aceptada: se guarda tal cual, con su huella (SHA-256) y la firma
  const comms = !!b.consent_comms;
  const p = { name: v.name, email: v.email, phone: v.phone, amount: euroTxt(euros), method: D.METHODS[v.method], date: longDate() };
  const docHtml = await renderDoc(res, { p, accepted: true, comms, signatureImg: cm === 'firma' ? sig : null, signer: cm === 'firma' ? signer : null });
  const hash = D.saveConsent({ donor_id: id, method: cm, version: D.CONSENT_VERSION, doc_html: docHtml, signer, signature: cm === 'firma' ? sig : null, comms, recorded_by: req.user.id });
  run('UPDATE donors SET consent_text = ? WHERE id = ?', `Hoja de alta y protección de datos (versión ${D.CONSENT_VERSION}) · ${D.CONSENT_METHODS[cm]}${cm === 'firma' ? ' por ' + signer : ''} · registrada por ${req.user.name} · comunicaciones: ${comms ? 'sí' : 'no'} · SHA-256 ${hash.slice(0, 16)}…`, id);
  let mailNote = '';
  if (b.consent_copy && v.email) {
    const mailer = require('../mailer');
    const copy = await renderDoc(res, { p, accepted: true, comms, signer: cm === 'firma' ? signer : null });
    mailer.send({ to: v.email, toName: v.name, subject: 'Tu alta en Can Bonastre Felino y tu hoja de protección de datos',
      html: mailer.layout(`<p>Hola ${v.name.replace(/[<>&]/g, '')}:</p><p>Gracias por hacerte socio/a colaborador/a de Can Bonastre Felino. Te enviamos una copia de la hoja de alta y de protección de datos que has aceptado (${D.CONSENT_METHODS[cm].toLowerCase()}). Guárdala como justificante.</p>${copy}`) })
      .catch((e) => audit(req.user, 'felino_copia_error', `donante #${id}: ${e.message}`));
    mailNote = ' Le enviamos una copia por email.';
  }
  if (v.first_payment) D.applyPayment(id, { amountCents: cents, provider: 'manual', kind: 'alta', ref: 'manual-' + Date.now(), note: 'Primera cuota (' + D.METHODS[v.method] + ')', createdBy: req.user.id });
  audit(req.user, 'felino_alta_manual', `donante #${id}${v.user_id ? ' (vecino #' + v.user_id + ')' : ''}: ${euros} €/mes`);
  res.flash('ok', `${v.name} ya es socio/a de Can Bonastre Felino${v.first_payment ? ' y su primera cuota está registrada' : ''}. Su hoja de consentimiento está guardada.${mailNote}`);
  res.redirect(v.back || '/admin/felino/' + id);
});

// ---------- Esterilizaciones: gato, colonia, fecha, coste y factura ----------
const S = require('../esterilizaciones');
const A = require('../accounting');
const INVOICES = require('path').join(require('../config').dataDir, 'justificantes');
const eur = (c) => (c / 100).toFixed(2).replace('.', ',');
const colonyOptions = (withCare) => all(`SELECT id, name, street, status${withCare ? ', caretaker' : ''} FROM colonies ORDER BY status = 'activa' DESC, name COLLATE NOCASE`);
// Lee una factura ya subida (PDF) y devuelve sus datos para rellenar el formulario
const invoiceCache = new Map(); // las facturas no cambian: se leen una vez
const readInvoice = (file) => {
  if (invoiceCache.has(file)) return invoiceCache.get(file);
  const d = readInvoiceRaw(file);
  if (d && invoiceCache.size < 500) invoiceCache.set(file, d);
  return d;
};
const readInvoiceRaw = (file) => {
  const F = require('../facturas');
  if (!S.INVOICE_RE.test(file || '')) return null;
  const p = require('path').join(INVOICES, file);
  if (!require('fs').existsSync(p)) return null;
  if (!/\.pdf$/i.test(file)) return { refs: [], items: [], warnings: ['La factura es una foto: queda guardada, pero los datos hay que escribirlos a mano.'] };
  try { return F.parseInvoice(F.pdfLines(require('fs').readFileSync(p)), { clinics: all('SELECT id, name, nif FROM vet_clinics WHERE active = 1'), legalNif: require('../db').getSetting('legal_nif') }); } catch (e) { return { refs: [], items: [], warnings: ['No se ha podido leer la factura: rellena los datos a mano.'] }; }
};
// Lote: cada factura se reparte en sus gatos (Gato 1 de N…); cada gato es un paso
const batchOf = (src) => {
  const files = String((src && src.lote) || '').split(',').filter((f) => S.INVOICE_RE.test(f)).slice(0, 50);
  if (!files.length) return null;
  const units = [];
  files.forEach((f, fi) => {
    const d = readInvoice(f);
    const cats = d && d.cats && d.cats.length ? d.cats : [null];
    cats.forEach((c, k) => units.push({ file: f, fi, cat: k, cats: cats.length, name: c ? c.name : '' }));
  });
  let i = parseInt(src.i, 10) || 0; if (i < 0 || i >= units.length) i = 0;
  const savedIds = units.map((u) => { const r = get('SELECT id FROM sterilizations WHERE invoice = ? AND invoice_cat = ? ORDER BY id DESC LIMIT 1', u.file, u.cat); return r ? r.id : null; });
  const lote = files.join(',');
  const url = (k) => '/admin/felino/esterilizaciones/nueva?lote=' + encodeURIComponent(lote) + '&i=' + k;
  const files0 = files; const u = units[i];
  return { files: units.map((x) => x.file), units, unit: u, nFiles: files0.length, i, n: units.length, lote, savedIds, saved: savedIds.filter(Boolean).length,
    prev: i > 0 ? url(i - 1) : null, next: i < units.length - 1 ? url(i + 1) : null, url };
};
const listBack = (v) => { const s = String(v || ''); const m = s.match(/\/admin\/felino\/esterilizaciones(\?[^#]*)?$/); return m ? '/admin/felino/esterilizaciones' + (m[1] || '') : '/admin/felino/esterilizaciones'; };
const sterForm = (res, s, errors, status = 200, notices, batch) => res.status(status).render('admin/esterilizacion-form', { cats: require('../gatos').catOptions(), notices: notices || [], batch: batch || null, volver: listBack(s.volver || (res.req && res.req.get('referer'))),
  title: s.id ? 'Esterilización de ' + s.cat_name : 'Registrar esterilización', s, errors: errors || [], colonies: colonyOptions(true), PAYERS: S.PAYERS, SEX: S.SEX, METHODS: A.METHODS, COLORS: S.COLORS, memory: S.conceptMemory(), eur, clinics: S.clinics(true).concat(s.clinic_id && !S.clinics(true).some((c) => c.id === s.clinic_id) && S.clinicById(s.clinic_id) ? [S.clinicById(s.clinic_id)] : []),
  closed: s.date && A.validDate(s.date) ? A.closedOn(s.date) : null,
});
router.get('/esterilizaciones', (req, res) => {
  const f = { colonia: int(req.query.colonia) || null, anio: /^\d{4}$/.test(String(req.query.anio || '')) ? +req.query.anio : null, sexo: str(req.query.sexo, 1), q: str(req.query.q, 80) };
  f.estado = S.ESTADOS[req.query.estado] ? req.query.estado : '';
  const rows = S.list(f);
  const years = all("SELECT DISTINCT substr(date, 1, 4) AS y FROM sterilizations ORDER BY y DESC").map((r) => r.y);
  const byColony = all(`SELECT COALESCE(c.name, s.colony_name, 'Sin colonia') AS name, COUNT(*) AS n, SUM(s.cost_cents) AS cost, SUM(s.sex = 'm') AS m, SUM(s.sex = 'f') AS f
    FROM sterilizations s LEFT JOIN colonies c ON c.id = s.colony_id GROUP BY COALESCE(c.id, -1), COALESCE(c.name, s.colony_name) ORDER BY n DESC`);
  res.render('admin/esterilizaciones', { title: 'Esterilizaciones · Can Bonastre Felino', backUrl: req.originalUrl, rows, f, ESTADOS: S.ESTADOS, years, stats: S.stats(rows), all: S.stats(S.list({})), byColony, CAMPOS: require('../pdf-fichas').CAMPOS, CAMPOS_BASE: require('../pdf-fichas').CAMPOS_BASE, repRows: S.list({}).map((r) => [r.date, r.colony_id || 0]), colonies: colonyOptions(), SEX: S.SEX, eur, swatchOf: S.swatchOf, itemsOf: S.itemsOf });
});
// Informe en PDF: portada con el resumen y una ficha con foto por cada gato esterilizado en el periodo
router.get('/esterilizaciones/informe.pdf', (req, res) => {
  const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
  let desde = day(req.query.desde); let hasta = day(req.query.hasta);
  if (desde && hasta && desde > hasta) [desde, hasta] = [hasta, desde];
  const col = int(req.query.colonia) ? get('SELECT id, name FROM colonies WHERE id = ?', int(req.query.colonia)) : null;
  const rows = S.list({ desde, hasta, colonia: col && col.id }); // recientes primero
  if (req.query.orden === 'antiguos') rows.reverse();
  if (!rows.length) { res.flash('error', 'No hay gatos esterilizados en ese periodo.'); return res.redirect('/admin/felino/esterilizaciones'); }
  const F = require('../pdf-fichas');
  const campos = req.query.campos == null && !req.query.elegidos ? F.CAMPOS_BASE : [].concat(req.query.campos || []).filter((c) => Object.hasOwn(F.CAMPOS, c));
  for (const r of rows) { r.trat = S.itemsOf(r); r.pagador = S.PAYERS[r.payer || 'asociacion']; }
  const pdf = F.informe(rows, { campos, org: res.locals.site.legal_name, desde, hasta, colonia: col && col.name, hoy: S.today() });
  audit(req.user, 'informe_esterilizaciones', `${desde || 'inicio'} a ${hasta || 'hoy'} · ${rows.length} gatos`);
  res.set({ 'Content-Type': 'application/pdf', 'Cache-Control': 'private, no-store', 'Content-Disposition': `attachment; filename="informe-esterilizaciones${desde ? '-desde-' + desde : ''}${hasta ? '-hasta-' + hasta : ''}.pdf"` });
  res.send(pdf);
});
router.get('/esterilizaciones.csv', (req, res) => {
  const rows = S.list({});
  audit(req.user, 'exportar_esterilizaciones', `${rows.length} registros`);
  sendCsv(res, `esterilizaciones-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Fecha', 'Gato', 'Color', 'Sexo', 'Colonia', 'Calle', 'Clínica / veterinario', 'Conceptos', 'Importe factura (€)', 'Pagado por', 'Coste para la asociación (€)', 'Fallecido', 'Fecha del fallecimiento', 'Forma de pago', 'Nº factura', 'Factura adjunta', 'Sumado a la colonia', 'En contabilidad', 'Notas'],
    rows.map((r) => [r.date.split('-').reverse().join('/'), r.cat_name, r.color || '', S.SEX[r.sex], r.colony_now || r.colony_name || '', r.colony_street || '', r.clinic || '', S.itemsText(S.itemsOf(r)), eur(r.cost_cents), S.PAYERS[r.payer || 'asociacion'], eur((r.payer || 'asociacion') === 'asociacion' ? r.cost_cents : 0), r.deceased ? 'Sí' : '', r.deceased_date ? r.deceased_date.split('-').reverse().join('/') : '',
      A.METHODS[r.method] || r.method, r.invoice_ref || '', r.invoice ? 'Sí' : 'No', r.counted ? 'Sí' : 'No', r.ledger_id ? 'Sí' : 'No', r.notes || '']));
});
router.get('/esterilizaciones/nueva', (req, res) => {
  const base = { date: new Date().toISOString().slice(0, 10), colony_id: int(req.query.colonia) || null, method: 'transferencia', count: true, to_ledger: true, census_out: true };
  const preCat = int(req.query.gato) ? require('../gatos').catById(int(req.query.gato)) : null; // desde la ficha del gato
  if (preCat) Object.assign(base, { cat_id: preCat.id, cat_name: preCat.name, sex: preCat.sex, color: preCat.color, photo: preCat.photo, colony_id: preCat.colony_id || base.colony_id });
  const batch = batchOf(req.query);
  // En un lote, la factura que ya se guardó se abre para revisarla
  if (batch && batch.savedIds[batch.i]) return res.redirect('/admin/felino/esterilizaciones/' + batch.savedIds[batch.i] + '?lote=' + encodeURIComponent(batch.lote) + '&i=' + batch.i);
  const file = batch ? batch.unit.file : str(req.query.factura, 40);
  const d = file ? readInvoice(file) : null;
  if (!d) return sterForm(res, base, [], 200, [], batch);
  if (!batch && d.cats && d.cats.length > 1) return res.redirect('/admin/felino/esterilizaciones/nueva?lote=' + encodeURIComponent(file) + '&i=0');
  const k = batch ? batch.unit.cat : 0;
  const cat = d.cats && d.cats[k] ? d.cats[k] : null;
  // Datos leídos de la factura: se revisan antes de guardar
  const s = { ...base, invoice: file, invoice_cat: k, items: cat ? cat.items : (d.items || []), cost_cents: cat ? cat.total : (d.total || 0), invoice_ref: (d.refs || []).join(', ').slice(0, 60),
    date: (cat && cat.date) || d.date || base.date, clinic_id: d.clinic_id || null, cat_name: cat ? cat.name : (d.cat_name || ''), sex: (cat && cat.sex) || d.sex || '', notes: '', paid: true, paid_date: d.date || base.date,
    payer: d.buyer && /ajuntament|ayuntamiento/i.test(d.buyer.name || '') ? 'ayuntamiento' : 'asociacion' };
  if (s.payer !== 'asociacion') s.to_ledger = false;
  const notices = ['📄 Datos leídos de la factura: revísalos, elige la colonia y guarda. Al guardar se anota el gasto en Contabilidad como pagado y la factura queda adjunta.'
    + (d.cats && d.cats.length > 1 ? ` Esta factura incluye ${d.cats.length} gatos (${d.cats.map((c) => c.name).join(', ')}): este es el gato ${k + 1}, ${cat ? cat.name : ''}, solo con sus importes (${eur(cat ? cat.total : 0)} € de ${eur(d.total)} € de la factura); revísalos y al guardar pasas al siguiente.` : '')].concat((d.warnings || []).filter((w) => !/pendiente de pago/i.test(w)));
  const escH = (x) => String(x).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  if (d.clinicGuess && d.clinicGuess.name) notices.push({ html: `La clínica «${escH(d.clinicGuess.name)}» no está en tu lista: <a href="/admin/felino/clinicas?${escH(new URLSearchParams({ nombre: d.clinicGuess.name, nif: d.clinicGuess.nif || '', email: d.clinicGuess.email || '', tel: d.clinicGuess.phone || '' }).toString())}" target="_blank" rel="noopener">añádela</a> y vuelve a elegirla aquí.` });
  audit(req.user, 'felino_factura_leida', file);
  sterForm(res, s, [], 200, notices, batch);
});
router.get('/esterilizaciones/factura/:file/datos', (req, res) => {
  const d = readInvoice(String(req.params.file));
  if (!d) return res.status(404).json({ error: 'Factura no encontrada.' });
  res.json(d);
});
router.post('/esterilizaciones/nueva', (req, res) => {
  const { v, errors } = S.read(req.body);
  const batch = batchOf(req.body);
  if (errors.length) return sterForm(res, v, errors, 422, [], batch);
  const r = S.create(v, req.user);
  audit(req.user, 'felino_esterilizacion', `#${r.id} ${v.date} ${v.cat_name} ${eur(v.cost_cents)} €`);
  res.flash('ok', `Esterilización de «${v.cat_name}» registrada${r.counted ? ' y sumada a su colonia' : ''}${r.ledgerId ? '; el gasto está anotado en Contabilidad' : ''}.` + (r.notes.length ? ' ' + r.notes.join(' ') : ''));
  if (batch) return res.redirect(afterBatch(res, batch));
  res.redirect(req.body.otra ? '/admin/felino/esterilizaciones/nueva' + (v.colony_id ? '?colonia=' + v.colony_id : '') : '/admin/felino/esterilizaciones');
});
// Tras guardar en un lote: a la siguiente factura sin guardar; al terminar, a la lista
const afterBatch = (res, batch) => {
  const fresh = batchOf({ lote: batch.lote, i: batch.i });
  const order = [...Array(fresh.n).keys()].map((k) => (fresh.i + 1 + k) % fresh.n);
  const nextFree = order.find((k) => !fresh.savedIds[k]);
  if (nextFree == null) { res.flash('ok', `Lote terminado: ${fresh.nFiles} factura${fresh.nFiles === 1 ? '' : 's'}, ${fresh.n} gato${fresh.n === 1 ? '' : 's'} registrado${fresh.n === 1 ? '' : 's'}.`); return '/admin/felino/esterilizaciones'; }
  return fresh.url(nextFree);
};
// Foto del gato: imagen (JPG, PNG o WebP) en la biblioteca de imágenes
router.post('/esterilizaciones/foto', (req, res) => {
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || !buf.length) return res.status(400).json({ error: 'Elige una foto (JPG, PNG o WebP, hasta 8 MB).' });
  const ext = buf[0] === 0xff && buf[1] === 0xd8 ? 'jpg' : buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47 ? 'png' : buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP' ? 'webp' : null;
  if (!ext) return res.status(400).json({ error: 'El archivo no es una foto válida.' });
  const dir = require('path').join(require('../config').dataDir, 'uploads');
  require('fs').mkdirSync(dir, { recursive: true });
  const name = `gato-${new Date().toISOString().slice(0, 10)}-${require('crypto').randomBytes(6).toString('hex')}.${ext}`;
  require('fs').writeFileSync(require('path').join(dir, name), buf);
  run('INSERT OR IGNORE INTO media (url, title, mime, size, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)', '/media/' + name, 'Gato · ' + str(req.get('x-cat-name') ? decodeURIComponent(req.get('x-cat-name')) : '', 80), 'image/' + (ext === 'jpg' ? 'jpeg' : ext), buf.length, req.user.id, now());
  audit(req.user, 'felino_foto_gato', name);
  res.json({ url: '/media/' + name });
});
router.post('/esterilizaciones/factura', (req, res) => {
  const KINDS = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
  const ext = KINDS[String(req.get('content-type') || '').split(';')[0]];
  const buf = req.body;
  if (!ext || !Buffer.isBuffer(buf) || !buf.length) return res.status(400).json({ error: 'Sube la factura en PDF o como foto (JPG, PNG o WebP), de hasta 10 MB.' });
  const ok = ext === 'pdf' ? buf.subarray(0, 5).toString('latin1') === '%PDF-' : ext === 'png' ? buf.readUInt32BE(0) === 0x89504e47
    : ext === 'jpg' ? buf[0] === 0xff && buf[1] === 0xd8 : buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP';
  if (!ok) return res.status(400).json({ error: 'El archivo no es un PDF ni una imagen válida.' });
  require('fs').mkdirSync(INVOICES, { recursive: true });
  const name = require('crypto').randomBytes(12).toString('hex') + '.' + ext;
  require('fs').writeFileSync(require('path').join(INVOICES, name), buf);
  audit(req.user, 'felino_factura_subida', name);
  res.json({ file: name });
});
router.get('/esterilizaciones/factura/:file', (req, res) => {
  const f = String(req.params.file);
  const p = require('path').join(INVOICES, f);
  if (!S.INVOICE_RE.test(f) || !require('fs').existsSync(p)) return res.sendStatus(404);
  res.setHeader('Cache-Control', 'private, no-store');
  // Vista previa dentro del panel (mismo sitio) y descarga con nombre legible
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'self'");
  const nice = String(req.query.nombre || 'factura').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w.-]+/g, '-').replace(/-+/g, '-').slice(0, 80) || 'factura';
  const ext = f.split('.').pop();
  res.setHeader('Content-Disposition', (req.query.descargar ? 'attachment' : 'inline') + `; filename="${nice}.${ext}"`);
  res.sendFile(p);
});
// Clínicas veterinarias asociadas
const clinicsView = (res, c, errors, status = 200) => res.status(status).render('admin/clinicas', { title: 'Clínicas veterinarias · Can Bonastre Felino', list: S.clinics(false), c: c || { active: 1 }, errors: errors || [], eur });
router.get('/clinicas', (req, res) => clinicsView(res, req.query.nombre ? { active: 1, name: str(req.query.nombre, 120), nif: str(req.query.nif, 12), email: str(req.query.email, 160), phone: str(req.query.tel, 30) } : null));
router.get('/clinicas/:id', (req, res) => {
  const c = S.clinicById(int(req.params.id));
  if (!c) return res.redirect('/admin/felino/clinicas');
  clinicsView(res, { ...c, price_m: c.price_m_cents ? eur(c.price_m_cents) : '', price_f: c.price_f_cents ? eur(c.price_f_cents) : '' });
});
router.post('/clinicas', (req, res) => {
  const { v, errors } = S.readClinic({ ...req.body, active: 1 });
  if (errors.length) return clinicsView(res, v, errors, 422);
  const id = S.saveClinic(v);
  audit(req.user, 'felino_clinica_alta', `#${id} ${v.name}`);
  res.flash('ok', `Clínica «${v.name}» añadida.`);
  res.redirect('/admin/felino/clinicas');
});
router.post('/clinicas/:id', (req, res) => {
  const c = S.clinicById(int(req.params.id));
  if (!c) return res.redirect('/admin/felino/clinicas');
  const { v, errors } = S.readClinic(req.body);
  if (errors.length) return clinicsView(res, { ...v, id: c.id }, errors, 422);
  S.saveClinic(v, c.id);
  audit(req.user, 'felino_clinica_editada', `#${c.id} ${v.name}`);
  res.flash('ok', 'Clínica guardada.');
  res.redirect('/admin/felino/clinicas');
});
router.post('/clinicas/:id/eliminar', (req, res) => {
  const c = S.clinicById(int(req.params.id));
  if (!c) return res.redirect('/admin/felino/clinicas');
  if (S.removeClinic(c.id)) { audit(req.user, 'felino_clinica_borrada', `#${c.id} ${c.name}`); res.flash('ok', `Clínica «${c.name}» borrada.`); }
  else { run('UPDATE vet_clinics SET active = 0, updated_at = ? WHERE id = ?', now(), c.id); res.flash('ok', `«${c.name}» tiene esterilizaciones registradas: se ha desactivado (ya no sale para elegir) en vez de borrarla.`); }
  res.redirect('/admin/felino/clinicas');
});

// ---------- Gatos: la ficha de cada gato ----------
const G = require('../gatos');
const catForm = (res, c, errors, status = 200, notices) => res.status(status).render('admin/gato', {
  title: c.id ? c.name + ' · Gatos' : 'Nuevo gato', c, errors: errors || [], notices: notices || [], colonies: colonyOptions(true), COLORS: S.COLORS, swatchOf: S.swatchOf,
  history: c.id ? G.historyOf(c.id) : { rows: [], total: 0 }, PAYERS: S.PAYERS, eur });
router.get('/gatos', (req, res) => {
  const f = { colonia: int(req.query.colonia) || null, estado: str(req.query.estado, 20), sexo: str(req.query.sexo, 1), q: str(req.query.q, 80) };
  const rows = G.listCats(f);
  res.render('admin/gatos', { title: 'Gatos · Can Bonastre Felino', rows, f, vista: req.query.vista === 'fichas' ? 'fichas' : 'tabla', stats: G.catStats(G.listCats({})), colonies: colonyOptions(), eur, swatchOf: S.swatchOf });
});
router.get('/gatos/nuevo', (req, res) => catForm(res, { colony_id: int(req.query.colonia) || null, census_out: true }));
router.post('/gatos/nuevo', (req, res) => {
  const { v, errors } = G.readCat(req.body);
  if (errors.length) return catForm(res, v, errors, 422);
  const id = G.createCat(v);
  audit(req.user, 'felino_gato_alta', `#${id} ${v.name}`);
  res.flash('ok', `Ficha de «${v.name}» creada.`);
  res.redirect(req.body.cerrar ? '/admin/felino/gatos#gato-' + id : '/admin/felino/gatos/' + id);
});
router.get('/gatos/:id', (req, res) => {
  const c = G.catById(int(req.params.id));
  if (!c) return res.redirect('/admin/felino/gatos');
  const ster = get('SELECT census_removed FROM sterilizations WHERE cat_id = ? ORDER BY date DESC LIMIT 1', c.id);
  catForm(res, { ...c, census_out: c.deceased ? !!(ster && ster.census_removed) : true });
});
router.post('/gatos/:id', (req, res) => {
  const c = G.catById(int(req.params.id));
  if (!c) return res.redirect('/admin/felino/gatos');
  const { v, errors } = G.readCat(req.body);
  if (errors.length) return catForm(res, { ...v, id: c.id }, errors, 422);
  const r = G.updateCat(c, v, req.user);
  audit(req.user, 'felino_gato_editado', `#${c.id} ${v.name}`);
  res.flash('ok', 'Ficha guardada.' + (r.notes.length ? ' ' + r.notes.join(' ') : ''));
  res.redirect(req.body.cerrar ? '/admin/felino/gatos#gato-' + c.id : '/admin/felino/gatos/' + c.id);
});
router.post('/gatos/:id/eliminar', (req, res) => {
  const c = G.catById(int(req.params.id));
  if (!c) return res.redirect('/admin/felino/gatos');
  const err = G.removeCat(c);
  if (err) { res.flash('error', err); return res.redirect('/admin/felino/gatos/' + c.id); }
  audit(req.user, 'felino_gato_borrado', `#${c.id} ${c.name}`);
  res.flash('ok', `Ficha de «${c.name}» borrada.`);
  res.redirect('/admin/felino/gatos');
});

// ---------- Gastos veterinarios (además de la esterilización), asignados a gatos ----------
const expForm = (res, e, errors, status = 200, notices) => res.status(status).render('admin/gasto-form', {
  title: e.id ? 'Gasto veterinario' : 'Nuevo gasto veterinario', e, errors: errors || [], notices: notices || [], cats: G.catOptions(), clinics: S.clinics(true).concat(e.clinic_id && !S.clinics(true).some((c) => c.id === e.clinic_id) && S.clinicById(e.clinic_id) ? [S.clinicById(e.clinic_id)] : []),
  METHODS: A.METHODS, PAYERS: S.PAYERS, memory: S.conceptMemory(), eur, closed: e.date && A.validDate(e.date) ? A.closedOn(e.paid_date || e.date) : null });
router.get('/gastos', (req, res) => {
  const f = { anio: /^\d{4}$/.test(String(req.query.anio || '')) ? +req.query.anio : null, gato: int(req.query.gato) || null, q: str(req.query.q, 80) };
  const rows = G.listExpenses(f);
  const years = all("SELECT DISTINCT substr(date, 1, 4) AS y FROM vet_expenses ORDER BY y DESC").map((r) => r.y);
  res.render('admin/gastos', { title: 'Gastos veterinarios · Can Bonastre Felino', rows, f, years, stats: G.expenseStats(rows), all: G.expenseStats(G.listExpenses({})), cats: G.catOptions(), PAYERS: S.PAYERS, eur });
});
router.get('/gastos.csv', (req, res) => {
  const rows = G.listExpenses({});
  audit(req.user, 'exportar_gastos_felino', `${rows.length} registros`);
  sendCsv(res, `gastos-veterinarios-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Fecha', 'Clínica', 'Conceptos', 'Importe (€)', 'Pagado por', 'Coste para la asociación (€)', 'Pagado', 'Fecha de pago', 'Nº factura', 'Factura adjunta', 'Gatos', 'En contabilidad', 'Notas'],
    rows.map((e) => [e.date.split('-').reverse().join('/'), e.clinic || '', S.itemsText(S.itemsOf(e)), eur(e.cost_cents), S.PAYERS[e.payer] || e.payer, eur(e.payer === 'asociacion' ? e.cost_cents : 0),
      e.paid ? 'Sí' : 'No', e.paid_date ? e.paid_date.split('-').reverse().join('/') : '', e.invoice_ref || '', e.invoice ? 'Sí' : 'No', e.cats.map((c) => c.name).join(', '), e.ledger_id ? 'Sí' : 'No', e.notes || '']));
});
router.get('/gastos/nuevo', (req, res) => {
  const e = { date: S.today(), method: 'transferencia', payer: 'asociacion', paid: true, to_ledger: true, cats: int(req.query.gato) ? [int(req.query.gato)] : [], items: [] };
  const notices = [];
  const file = str(req.query.factura, 40);
  const d = file ? readInvoice(file) : null;
  if (d) {
    // Factura leída: fecha, clínica, número, conceptos y los gatos que ya tienen ficha (por su nombre)
    Object.assign(e, { invoice: file, date: d.date || e.date, paid_date: d.date || e.date, clinic_id: d.clinic_id || null, invoice_ref: (d.refs || []).join(', ').slice(0, 60), items: d.items || [] });
    const names = (d.cats || []).map((c) => c.name.toLowerCase());
    const found = G.catOptions().filter((c) => names.includes(String(c.name).toLowerCase()));
    e.cats = [...new Set(e.cats.concat(found.map((c) => c.id)))];
    notices.push('📄 Datos leídos de la factura: revisa los conceptos y los gatos y guarda.' + (names.length > found.length ? ` Gatos de la factura sin ficha: ${(d.cats || []).filter((c) => !found.some((f) => f.name.toLowerCase() === c.name.toLowerCase())).map((c) => c.name).join(', ')}.` : ''));
    (d.warnings || []).filter((w) => !/pendiente de pago/i.test(w)).forEach((w) => notices.push(w));
  }
  expForm(res, e, [], 200, notices);
});
router.post('/gastos/nuevo', (req, res) => {
  const { v, errors } = G.readExpense(req.body);
  if (errors.length) return expForm(res, v, errors, 422);
  const r = G.createExpense(v, req.user);
  audit(req.user, 'felino_gasto', `#${r.id} ${v.date} ${eur(v.cost_cents)} €`);
  res.flash('ok', `Gasto de ${eur(v.cost_cents)} € registrado${v.cats.length ? ' y asignado a ' + v.cats.length + ' gato' + (v.cats.length === 1 ? '' : 's') : ''}${r.ledgerId ? '; anotado en Contabilidad' : ''}.` + (r.notes.length ? ' ' + r.notes.join(' ') : ''));
  res.redirect(req.body.volver && /^\/admin\/felino\/gatos\/\d+$/.test(req.body.volver) ? req.body.volver : '/admin/felino/gastos#gasto-' + r.id);
});
router.get('/gastos/:id', (req, res) => {
  const e = G.expenseById(int(req.params.id));
  if (!e) return res.redirect('/admin/felino/gastos');
  expForm(res, { ...e, items: S.itemsOf(e), cats: G.catsOfExpense(e.id).map((c) => c.id), paid: !!e.paid, to_ledger: !!e.want_ledger });
});
router.post('/gastos/:id', (req, res) => {
  const e = G.expenseById(int(req.params.id));
  if (!e) return res.redirect('/admin/felino/gastos');
  const { v, errors } = G.readExpense(req.body);
  if (errors.length) return expForm(res, { ...v, id: e.id, ledger_id: e.ledger_id, invoice: v.invoice || e.invoice }, errors, 422);
  const r = G.updateExpense(e, v, req.user);
  audit(req.user, 'felino_gasto_editado', `#${e.id} ${eur(v.cost_cents)} €`);
  res.flash('ok', 'Gasto guardado.' + (r.notes.length ? ' ' + r.notes.join(' ') : ''));
  res.redirect(req.body.cerrar ? '/admin/felino/gastos#gasto-' + e.id : '/admin/felino/gastos/' + e.id);
});
router.post('/gastos/:id/pagado', (req, res) => {
  const e = G.expenseById(int(req.params.id));
  if (!e) return res.redirect('/admin/felino/gastos');
  const r = G.payExpense(e, req.user);
  audit(req.user, 'felino_gasto_pagado', `#${e.id}`);
  res.flash('ok', 'Gasto marcado como pagado.' + (r.notes.length ? ' ' + r.notes.join(' ') : ''));
  res.redirect('/admin/felino/gastos#gasto-' + e.id);
});
router.post('/gastos/:id/contabilizar', (req, res) => {
  const e = G.expenseById(int(req.params.id));
  if (!e) return res.redirect('/admin/felino/gastos');
  const on = req.body.on === '1';
  const r = G.setExpenseLedger(e, on, req.user);
  audit(req.user, 'felino_gasto_contabilizar', `#${e.id} ${on ? 'sí' : 'no'}`);
  res.flash('ok', (on ? 'Gasto contabilizado: sale en Contabilidad.' : 'Gasto sin contabilizar: ya no sale en Contabilidad.') + (r.notes.length ? ' ' + r.notes.join(' ') : ''));
  res.redirect('/admin/felino/gastos#gasto-' + e.id);
});
router.post('/gastos/:id/eliminar', (req, res) => {
  const e = G.expenseById(int(req.params.id));
  if (!e) return res.redirect('/admin/felino/gastos');
  const r = G.removeExpense(e);
  audit(req.user, 'felino_gasto_borrado', `#${e.id} ${e.date} ${eur(e.cost_cents)} €`);
  res.flash('ok', 'Gasto borrado.' + (r.notes.length ? ' ' + r.notes.join(' ') : ''));
  res.redirect('/admin/felino/gastos');
});

router.get('/esterilizaciones/:id', (req, res) => {
  const s = S.byId(int(req.params.id));
  if (!s) return res.redirect('/admin/felino/esterilizaciones');
  const notices = []; let fix = null;
  const d = s.invoice ? readInvoice(s.invoice) : null;
  if (d && d.cats && d.cats.length > 1) {
    const cat = d.cats[s.invoice_cat || 0];
    const others = d.cats.filter((c, k) => k !== (s.invoice_cat || 0)).map((c) => c.name).join(', ');
    const sexWrong = cat && cat.sex && cat.sex !== s.sex;
    if (cat && (cat.total !== s.cost_cents || sexWrong)) {
      fix = { name: cat.name, sex: cat.sex, date: cat.date, items: cat.items, total: cat.total };
      notices.push({ html: (sexWrong && cat.total === s.cost_cents ? `⚠️ Según la factura, ${cat.name.replace(/[<>&]/g, '')} es ${cat.sex === 'f' ? 'hembra' : 'macho'} (${cat.items.map((i) => i.c.replace(/[<>&]/g, '')).join(', ')}), pero aquí está como ${s.sex === 'f' ? 'hembra' : 'macho'}. <button type="button" class="btn btn-sm btn-new" data-fix-cat>↺ Corregir con los datos de la factura</button>` : `⚠️ Esta factura es de ${d.cats.length} gatos y aquí hay <strong>${eur(s.cost_cents)} €</strong>, pero a ${cat.name.replace(/[<>&]/g, '')} le corresponden <strong>${eur(cat.total)} €</strong>. Quita los importes de ${others.replace(/[<>&]/g, '')} (van en su propio registro) o pulsa el botón para dejar solo los de este gato. <button type="button" class="btn btn-sm btn-new" data-fix-cat>↺ Dejar solo los conceptos de ${cat.name.replace(/[<>&]/g, '')} (${eur(cat.total)} €)</button>`) });
    } else notices.push(`Esta factura es de ${d.cats.length} gatos (${d.cats.map((c) => c.name).join(', ')}): cada uno lleva solo sus importes.`);
  }
  sterForm(res, { ...s, deceased: !!s.deceased, census_out: s.deceased ? !!s.census_removed : true, payer: s.payer || 'asociacion', items: S.itemsOf(s), cost: s.cost_cents ? eur(s.cost_cents) : '', count: !!s.counted || s.census_removed === 2, to_ledger: !!s.ledger_id || !!s.want_ledger, paid: !!s.paid, fix }, [], 200, notices, batchOf(req.query));
});
router.post('/esterilizaciones/:id', (req, res) => {
  const s = S.byId(int(req.params.id));
  if (!s) return res.redirect('/admin/felino/esterilizaciones');
  const { v, errors } = S.read(req.body);
  const batch = batchOf(req.body);
  if (errors.length) return sterForm(res, { ...v, id: s.id, invoice: v.invoice || s.invoice, ledger_id: s.ledger_id, volver: req.body.volver }, errors, 422, [], batch);
  const r = S.update(s, v, req.user);
  audit(req.user, 'felino_esterilizacion_editada', `#${s.id} ${v.cat_name}`);
  res.flash('ok', 'Cambios guardados.' + (r.notes.length ? ' ' + r.notes.join(' ') : ''));
  if (batch) return res.redirect(afterBatch(res, batch));
  if (req.body.cerrar) return res.redirect(listBack(req.body.volver) + '#fila-' + s.id);
  res.redirect('/admin/felino/esterilizaciones/' + s.id);
});
router.post('/esterilizaciones/:id/pagada', (req, res) => {
  const s = S.byId(int(req.params.id));
  if (!s) return res.redirect('/admin/felino/esterilizaciones');
  const r = S.pay(s, req.user, str(req.body.date, 10));
  audit(req.user, 'felino_esterilizacion_pagada', `#${s.id} ${s.cat_name} ${eur(s.cost_cents)} €`);
  res.flash('ok', `Factura de «${s.cat_name}» marcada como pagada${r.ledgerId && !s.ledger_id ? ' y anotada en Contabilidad' : ''}.` + (r.notes.length ? ' ' + r.notes.join(' ') : ''));
  res.redirect(str(req.body.back, 200).startsWith('/admin/felino/esterilizaciones') ? str(req.body.back, 200) : '/admin/felino/esterilizaciones');
});
router.post('/esterilizaciones/:id/contabilizar', (req, res) => {
  const s = S.byId(int(req.params.id));
  if (!s) return res.redirect('/admin/felino/esterilizaciones');
  const on = req.body.on === '1';
  const r = S.setLedger(s, on, req.user);
  audit(req.user, 'felino_esterilizacion_contabilizar', `#${s.id} ${s.cat_name} ${on ? 'sí' : 'no'}`);
  res.flash('ok', (on ? `«${s.cat_name}» contabilizada: sale en Contabilidad.` : `«${s.cat_name}» sin contabilizar: ya no sale en Contabilidad.`) + (r.notes.length ? ' ' + r.notes.join(' ') : ''));
  const back = str(req.body.back, 300);
  res.redirect((back.startsWith('/admin/felino/esterilizaciones') ? back.split('#')[0] : '/admin/felino/esterilizaciones') + '#fila-' + s.id);
});
router.post('/esterilizaciones/:id/eliminar', (req, res) => {
  const s = S.byId(int(req.params.id));
  if (!s) return res.redirect('/admin/felino/esterilizaciones');
  const r = S.remove(s);
  audit(req.user, 'felino_esterilizacion_borrada', `#${s.id} ${s.date} ${s.cat_name} ${eur(s.cost_cents)} €`);
  res.flash('ok', `Registro de «${s.cat_name}» borrado.` + (r.notes.length ? ' ' + r.notes.join(' ') : ''));
  res.redirect('/admin/felino/esterilizaciones');
});

router.get('/:id', (req, res) => {
  const d = D.byId(int(req.params.id));
  if (!d) return res.redirect('/admin/felino');
  const history = all('SELECT * FROM donation_payments WHERE donor_id = ? ORDER BY created_at DESC', d.id);
  res.render('admin/felino-donante', { title: d.name, d, history, isAdmin: req.user.role === 'admin', STATUS: D.STATUS, concept: D.CONCEPT, consent: D.consentOf(d.id), CONSENT_METHODS: D.CONSENT_METHODS });
});

// Registrar una aportación recibida en mano o por transferencia
router.post('/:id/pago', (req, res) => {
  const d = D.byId(int(req.params.id));
  if (!d) return res.redirect('/admin/felino');
  const euros = parseFloat(String(req.body.amount || '').replace(',', '.'));
  if (!(euros > 0 && euros <= 5000)) { res.flash('error', 'Indica un importe válido.'); return res.redirect('/admin/felino/' + d.id); }
  D.applyPayment(d.id, { amountCents: Math.round(euros * 100), provider: 'manual', kind: 'manual', ref: 'manual-' + Date.now(), note: str(req.body.note, 200) || 'Registrado por la junta', createdBy: req.user.id });
  if (d.provider !== 'manual' && !d.provider) run("UPDATE donors SET provider = 'manual' WHERE id = ?", d.id);
  audit(req.user, 'felino_pago_manual', `donante #${d.id}: ${euros} €`);
  res.flash('ok', `Aportación de ${fmtMoney(Math.round(euros * 100))} registrada.`);
  res.redirect('/admin/felino/' + d.id);
});

// Eliminar una aportación manual (con Deshacer en la Papelera)
router.post('/:id/pagos/:pid/eliminar', requireAdmin, (req, res) => {
  const d = D.byId(int(req.params.id));
  if (!d) return res.redirect('/admin/felino');
  const p = get('SELECT * FROM donation_payments WHERE id = ? AND donor_id = ?', int(req.params.pid), d.id);
  if (!p) return res.redirect('/admin/felino/' + d.id);
  if (p.status === 'pagado' && !require('../reembolsos').isManual(p)) { res.flash('error', 'Los pagos con tarjeta no se eliminan: usa «Reembolsar».'); return res.redirect('/admin/felino/' + d.id); }
  const closed = p.status === 'pagado' && require('../accounting').closedOn(p.created_at);
  if (closed) { res.flash('error', `No se puede eliminar: el pago es del periodo de Contabilidad «${closed.label}», que está cerrado.`); return res.redirect('/admin/felino/' + d.id); }
  const desc = `Aportación de ${fmtMoney(p.amount_cents)} del ${fmtDate(p.created_at)} · Felino · ${d.name}`;
  const pid = tx(() => {
    const id = require('../papelera').guardar('felino-pago', desc, 'donation_payments', p.id, req.user);
    run('DELETE FROM donation_payments WHERE id = ?', p.id);
    D.recomputePeriod(d.id);
    return id;
  });
  audit(req.user, 'felino_borrar_pago', desc);
  res.flash('ok', 'Aportación eliminada.', { undo: pid, back: '/admin/felino/' + d.id });
  res.redirect('/admin/felino/' + d.id);
});
// Reembolsar un cobro con tarjeta
router.post('/:id/pagos/:pid/reembolsar', requireAdmin, async (req, res) => {
  const d = D.byId(int(req.params.id));
  if (!d) return res.redirect('/admin/felino');
  const p = get('SELECT * FROM donation_payments WHERE id = ? AND donor_id = ?', int(req.params.pid), d.id);
  if (!p) return res.redirect('/admin/felino/' + d.id);
  try {
    await require('../reembolsos').refund('felino', p.id, req.user);
    audit(req.user, 'felino_reembolso', `${fmtMoney(p.amount_cents)} · ${d.name} · ${p.provider_ref || ''}`);
    res.flash('ok', `Reembolsados ${fmtMoney(p.amount_cents)} en la tarjeta. Queda en el historial como «reembolsado».`);
  } catch (e) { res.flash('error', e.message); }
  res.redirect('/admin/felino/' + d.id);
});
// Eliminar el donante entero (solo si todas sus aportaciones son manuales)
router.post('/:id/eliminar', requireAdmin, async (req, res) => {
  const d = D.byId(int(req.params.id));
  if (!d) return res.redirect('/admin/felino');
  const card = get("SELECT COUNT(*) AS n FROM donation_payments WHERE donor_id = ? AND status IN ('pagado','devuelto') AND provider <> 'manual' AND kind <> 'manual'", d.id).n;
  if (card) { res.flash('error', 'Tiene cobros con tarjeta: no se puede eliminar (quedarían fuera de Contabilidad). Dale de baja o reembolsa sus pagos.'); return res.redirect('/admin/felino/' + d.id); }
  const n = get('SELECT COUNT(*) AS n FROM donation_payments WHERE donor_id = ?', d.id).n;
  if (d.status !== 'baja') { try { await D.cancel(d, 'Eliminado por la junta', req.user); } catch (e) { console.error(e); } }
  const pid = tx(() => {
    const id = require('../papelera').guardar('felino-donante', `Felino: ${d.name} (${n} aportación(es))`, 'donors', d.id, req.user);
    run('DELETE FROM donors WHERE id = ?', d.id);
    return id;
  });
  audit(req.user, 'felino_borrar_donante', `#${d.id} ${d.name}`);
  res.flash('ok', `${d.name} eliminado/a de Can Bonastre Felino.`, { undo: pid, back: '/admin/felino' });
  res.redirect('/admin/felino');
});

router.post('/:id', async (req, res) => {
  const d = D.byId(int(req.params.id));
  if (!d) return res.redirect('/admin/felino');
  run('UPDATE donors SET notes = ?, phone = ?, updated_at = ? WHERE id = ?', str(req.body.notes, 2000) || null, str(req.body.phone, 30) || null, now(), d.id);
  const st = req.body.status;
  if (st === 'baja' && d.status !== 'baja') {
    try { await D.cancel(d, str(req.body.reason, 200) || 'Baja tramitada por la junta', req.user); } catch (e) {
      res.flash('error', 'No se ha podido cancelar en la pasarela: ' + e.message); return res.redirect('/admin/felino/' + d.id);
    }
  } else if (D.STATUS[st] && st !== d.status && st !== 'baja') {
    D.setStatus(d.id, st); audit(req.user, 'felino_estado', `donante #${d.id} → ${st}`);
  }
  res.flash('ok', 'Cambios guardados.');
  res.redirect('/admin/felino/' + d.id);
});

module.exports = router;
