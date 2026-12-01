'use strict';
/*
 * Contabilidad de la asociación (criterio de caja: cada cobro o pago en la fecha en que se produce).
 *
 *  - Ingresos automáticos: cuotas de socios, donaciones mensuales de Can Bonastre Felino y donaciones puntuales.
 *    No se copian: se leen de sus propias tablas, así nunca se descuadran.
 *  - Apuntes manuales (tabla «ledger»): gastos (con su justificante) y otros ingresos (subvenciones, patrocinios,
 *    reservas del local, barra de fiestas…).
 *  - Cierres: congelan un periodo (mes, trimestre o año). Se guarda el resumen con una huella SHA-256 y ya no se
 *    pueden crear, cambiar ni borrar apuntes con fecha dentro de un periodo cerrado.
 *  - Datos fiscales: relación anual de donativos (modelo 182), operaciones con terceros de más de 3.005,06 €
 *    (modelo 347) y libro registro de ingresos y gastos.
 */
const crypto = require('crypto');
const { db, get, all, run, now } = require('./db');
require('./donations'); require('./gifts'); // sus tablas se leen aquí

db.exec(`
CREATE TABLE IF NOT EXISTS ledger (
  id            INTEGER PRIMARY KEY,
  date          TEXT NOT NULL,                 -- AAAA-MM-DD
  kind          TEXT NOT NULL CHECK (kind IN ('ingreso','gasto')),
  category      TEXT NOT NULL,
  concept       TEXT NOT NULL,
  amount_cents  INTEGER NOT NULL CHECK (amount_cents > 0),
  method        TEXT NOT NULL DEFAULT 'transferencia',
  counterparty  TEXT,                          -- proveedor, entidad o persona
  nif           TEXT,
  invoice_ref   TEXT,                          -- nº de factura o justificante
  receipt       TEXT,                          -- archivo del justificante (data/justificantes)
  notes         TEXT,
  created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ledger_date ON ledger(date);
CREATE TABLE IF NOT EXISTS closures (
  id         INTEGER PRIMARY KEY,
  label      TEXT NOT NULL,
  date_from  TEXT NOT NULL,
  date_to    TEXT NOT NULL,
  totals     TEXT NOT NULL,                    -- JSON con el resumen congelado
  hash       TEXT NOT NULL,
  notes      TEXT,
  closed_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  closed_at  TEXT NOT NULL
);
`);

const CATEGORIES = {
  ingreso: ['Cuotas de socios', 'Donaciones', 'Can Bonastre Felino', 'Subvenciones', 'Patrocinios y colaboradores', 'Reservas del local',
    'Barra y venta en fiestas', 'Lotería y rifas', 'Intereses bancarios', 'Otros ingresos'],
  gasto: ['Fiestas y actividades', 'Local social: alquiler y suministros', 'Mantenimiento y reparaciones', 'Material y compras', 'Seguros',
    'Comisiones bancarias y de pasarela', 'Gestoría y asesoría', 'Web y comunicación', 'Can Bonastre Felino: veterinario y comida',
    'Impuestos y tasas', 'Devolución de subvenciones', 'Otros gastos'],
};
const AUTO = new Set(['Cuotas de socios', 'Donaciones', 'Can Bonastre Felino']); // se calculan solos
const METHODS = { transferencia: 'Transferencia', tarjeta: 'Tarjeta', efectivo: 'Efectivo', domiciliacion: 'Domiciliación', bizum: 'Bizum', otro: 'Otro' };
const LIMIT_347 = 300506; // 3.005,06 €

const day = (iso) => String(iso || '').slice(0, 10);
const validDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) && !Number.isNaN(Date.parse(d));

/** Todos los movimientos entre dos fechas (incluidas), automáticos y manuales, ordenados por fecha */
function movements(from, to) {
  const f = from || '0000-01-01'; const t = to || '9999-12-31';
  const rows = [];
  // Cuotas de socios
  for (const p of all(`SELECT p.id, p.created_at, p.refunded_at, p.amount_cents, p.status, p.kind, p.provider, p.provider_ref, u.name, u.dni, m.member_number
      FROM payments p JOIN members m ON m.id = p.member_id JOIN users u ON u.id = m.user_id
      WHERE p.status IN ('pagado','reembolsado') AND (substr(p.created_at, 1, 10) BETWEEN ? AND ? OR substr(COALESCE(p.refunded_at, p.created_at), 1, 10) BETWEEN ? AND ?)`, f, t, f, t)) {
    const base = { source: 'cuota', kind: 'ingreso', category: 'Cuotas de socios', counterparty: p.name, nif: p.dni, method: p.kind === 'manual' ? 'manual' : 'tarjeta', ref: p.provider_ref };
    if (day(p.created_at) >= f && day(p.created_at) <= t) rows.push({ ...base, id: 'C' + p.id, date: day(p.created_at), concept: `Cuota de socio/a nº ${p.member_number || '—'}`, amount_cents: p.amount_cents });
    const rd = day(p.refunded_at || p.created_at);
    if (p.status === 'reembolsado' && rd >= f && rd <= t) rows.push({ ...base, id: 'CR' + p.id, date: rd, concept: `Reembolso de la cuota de socio/a nº ${p.member_number || '—'}`, amount_cents: -p.amount_cents });
  }
  // Can Bonastre Felino
  for (const p of all(`SELECT p.id, p.created_at, p.refunded_at, p.amount_cents, p.status, p.kind, p.provider_ref, d.name
      FROM donation_payments p JOIN donors d ON d.id = p.donor_id
      WHERE p.status IN ('pagado','devuelto') AND (substr(p.created_at, 1, 10) BETWEEN ? AND ? OR substr(COALESCE(p.refunded_at, p.created_at), 1, 10) BETWEEN ? AND ?)`, f, t, f, t)) {
    const base = { source: 'felino', kind: 'ingreso', category: 'Can Bonastre Felino', counterparty: p.name, nif: null, method: p.kind === 'manual' ? 'manual' : 'tarjeta', ref: p.provider_ref };
    if (day(p.created_at) >= f && day(p.created_at) <= t) rows.push({ ...base, id: 'F' + p.id, date: day(p.created_at), concept: 'Donación mensual Can Bonastre Felino', amount_cents: p.amount_cents });
    const rd = day(p.refunded_at || p.created_at);
    if (p.status === 'devuelto' && rd >= f && rd <= t) rows.push({ ...base, id: 'FR' + p.id, date: rd, concept: 'Reembolso de donación mensual Can Bonastre Felino', amount_cents: -p.amount_cents });
  }
  // Donaciones puntuales
  for (const g of all(`SELECT id, paid_at, amount_cents, status, name, nif, provider, provider_ref, purpose FROM gifts
      WHERE status IN ('pagado','devuelto') AND substr(paid_at, 1, 10) BETWEEN ? AND ?`, f, t)) {
    rows.push({ source: 'donacion', id: 'D' + g.id, date: day(g.paid_at), kind: 'ingreso', category: 'Donaciones',
      concept: `Donación nº ${String(g.id).padStart(5, '0')}` + (g.status === 'devuelto' ? ' (devuelta)' : ''),
      amount_cents: g.status === 'devuelto' ? -g.amount_cents : g.amount_cents, counterparty: g.name, nif: g.nif, method: g.provider === 'manual' ? 'transferencia' : 'tarjeta', ref: g.provider_ref });
  }
  // Apuntes manuales
  for (const l of all('SELECT * FROM ledger WHERE date BETWEEN ? AND ?', f, t)) {
    rows.push({ source: 'manual', id: 'M' + l.id, ledgerId: l.id, date: l.date, kind: l.kind, category: l.category, concept: l.concept,
      amount_cents: l.amount_cents, counterparty: l.counterparty, nif: l.nif, method: l.method, ref: l.invoice_ref, receipt: l.receipt });
  }
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
  return rows;
}

/** Resumen: totales de ingresos, gastos y por categoría */
function summary(rows) {
  const out = { ingresos: 0, gastos: 0, resultado: 0, n: rows.length, porCategoria: { ingreso: {}, gasto: {} } };
  for (const r of rows) {
    if (r.kind === 'ingreso') out.ingresos += r.amount_cents; else out.gastos += r.amount_cents;
    out.porCategoria[r.kind][r.category] = (out.porCategoria[r.kind][r.category] || 0) + r.amount_cents;
  }
  out.resultado = out.ingresos - out.gastos;
  return out;
}

const hashOf = (rows) => crypto.createHash('sha256').update(rows.map((r) => [r.id, r.date, r.kind, r.category, r.amount_cents].join('|')).join('\n')).digest('hex');

/** ¿La fecha está dentro de un periodo cerrado? Devuelve el cierre o null */
const closedOn = (date) => get('SELECT * FROM closures WHERE ? BETWEEN date_from AND date_to ORDER BY closed_at DESC LIMIT 1', day(date));

/** Saldo acumulado hasta una fecha (para los informes) */
const balanceBefore = (date) => { const s = summary(movements('0000-01-01', prevDay(date))); return s.ingresos - s.gastos; };
const prevDay = (d) => new Date(Date.parse(d + 'T12:00:00Z') - 86400_000).toISOString().slice(0, 10);

/** Periodo a partir de una clave: 2026, 2026-T1…T4, 2026-03 */
function period(key) {
  const k = String(key || '');
  let m;
  if ((m = /^(\d{4})$/.exec(k))) return { label: `Año ${m[1]}`, from: `${m[1]}-01-01`, to: `${m[1]}-12-31` };
  if ((m = /^(\d{4})-T([1-4])$/.exec(k))) { const q = +m[2]; const mm = (n) => String(n).padStart(2, '0'); const endM = q * 3; const end = new Date(Date.UTC(+m[1], endM, 0)).getUTCDate();
    return { label: `${q}.º trimestre ${m[1]}`, from: `${m[1]}-${mm(endM - 2)}-01`, to: `${m[1]}-${mm(endM)}-${end}` }; }
  if ((m = /^(\d{4})-(\d{2})$/.exec(k)) && +m[2] >= 1 && +m[2] <= 12) {
    const end = new Date(Date.UTC(+m[1], +m[2], 0)).getUTCDate();
    const names = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
    return { label: `${names[+m[2] - 1]} de ${m[1]}`, from: `${m[1]}-${m[2]}-01`, to: `${m[1]}-${m[2]}-${end}` };
  }
  return null;
}

/** Cierra un periodo: congela el resumen y la huella. No se puede solapar con otro cierre. */
function close(key, user, notes) {
  const p = period(key);
  if (!p) throw new Error('Periodo no válido.');
  if (p.to >= new Date().toISOString().slice(0, 10)) throw new Error('Solo se pueden cerrar periodos ya terminados.');
  if (get('SELECT id FROM closures WHERE NOT (date_to < ? OR date_from > ?)', p.from, p.to)) throw new Error('Ese periodo (o parte de él) ya está cerrado.');
  const rows = movements(p.from, p.to);
  const s = summary(rows);
  const totals = { ...s, saldoInicial: balanceBefore(p.from), saldoFinal: balanceBefore(p.from) + s.resultado, movimientos: rows.length };
  const r = run('INSERT INTO closures (label, date_from, date_to, totals, hash, notes, closed_by, closed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    p.label, p.from, p.to, JSON.stringify(totals), hashOf(rows), notes || null, user ? user.id : null, now());
  return Number(r.lastInsertRowid);
}

/** Lee el formulario de un apunte manual */
function readEntry(b) {
  const s = (x, n) => String(x == null ? '' : x).trim().slice(0, n);
  const euros = parseFloat(String(b.amount || '').replace(/\./g, '').replace(',', '.'));
  const kind = b.kind === 'ingreso' ? 'ingreso' : 'gasto';
  const v = {
    date: s(b.date, 10), kind, category: s(b.category, 80), concept: s(b.concept, 200),
    amount_cents: Number.isFinite(euros) ? Math.round(euros * 100) : 0,
    method: METHODS[b.method] ? b.method : 'transferencia', counterparty: s(b.counterparty, 150) || null,
    nif: s(b.nif, 12).toUpperCase().replace(/[\s.-]/g, '') || null, invoice_ref: s(b.invoice_ref, 60) || null, notes: s(b.notes, 1000) || null,
    receipt: /^[a-f0-9]{24}\.(pdf|png|jpe?g|webp)$/.test(String(b.receipt || '')) ? b.receipt : null,
  };
  const errors = [];
  if (!validDate(v.date)) errors.push('Indica la fecha.');
  else if (v.date > new Date(Date.now() + 86400_000).toISOString().slice(0, 10)) errors.push('La fecha no puede ser futura.');
  if (!CATEGORIES[kind].includes(v.category) || AUTO.has(v.category)) errors.push('Elige una categoría.');
  if (v.concept.length < 3) errors.push('Describe el concepto.');
  if (v.amount_cents <= 0 || v.amount_cents > 100_000_000) errors.push('Indica un importe válido.');
  if (v.nif && !/^[A-Z0-9]{8,10}$/.test(v.nif)) errors.push('El NIF no es válido.');
  return { v, errors };
}

/** Relación anual de donativos con NIF (modelo 182): agrupada por donante */
function model182(year) {
  const y = String(year);
  const prev = (n, yy) => get(`SELECT COALESCE(SUM(amount_cents), 0) AS s FROM gifts WHERE status = 'pagado' AND nif = ? AND substr(paid_at, 1, 4) = ?`, n, String(yy)).s;
  return all(`SELECT nif, MAX(name) AS name, MAX(postcode) AS postcode, SUM(amount_cents) AS total, COUNT(*) AS n
      FROM gifts WHERE status = 'pagado' AND nif IS NOT NULL AND substr(paid_at, 1, 4) = ? GROUP BY nif ORDER BY name`, y)
    .map((r) => ({ ...r, provincia: String(r.postcode || '').slice(0, 2), recurrente: prev(r.nif, +y - 1) > 0 && prev(r.nif, +y - 2) > 0 }));
}
/** Operaciones con terceros por encima de 3.005,06 € en el año (modelo 347): apuntes manuales con NIF */
function model347(year) {
  const y = String(year);
  return all(`SELECT nif, MAX(counterparty) AS counterparty, kind, SUM(amount_cents) AS total, COUNT(*) AS n,
      SUM(CASE WHEN substr(date, 6, 2) BETWEEN '01' AND '03' THEN amount_cents ELSE 0 END) AS t1,
      SUM(CASE WHEN substr(date, 6, 2) BETWEEN '04' AND '06' THEN amount_cents ELSE 0 END) AS t2,
      SUM(CASE WHEN substr(date, 6, 2) BETWEEN '07' AND '09' THEN amount_cents ELSE 0 END) AS t3,
      SUM(CASE WHEN substr(date, 6, 2) BETWEEN '10' AND '12' THEN amount_cents ELSE 0 END) AS t4
    FROM ledger WHERE nif IS NOT NULL AND substr(date, 1, 4) = ? AND category NOT IN ('Subvenciones', 'Intereses bancarios')
    GROUP BY nif, kind HAVING SUM(amount_cents) > ? ORDER BY total DESC`, y, LIMIT_347);
}

module.exports = { CATEGORIES, AUTO, METHODS, LIMIT_347, movements, summary, hashOf, closedOn, period, close, readEntry, model182, model347, balanceBefore, validDate };
