'use strict';
/*
 * Pagos de cuotas de socio/a y de donaciones de Can Bonastre Felino:
 *  - Manuales (efectivo, transferencia, Bizum… registrados por la junta): se pueden ELIMINAR (con Deshacer).
 *  - Con tarjeta (pasarela): se REEMBOLSAN en la pasarela y quedan en el historial como «reembolsado».
 *    En Contabilidad sale el ingreso en su fecha y la devolución en la fecha del reembolso.
 */
const { db, get, run, now } = require('./db');

const T = {
  socio: { table: 'payments', owner: 'member_id', refunded: 'reembolsado' },
  felino: { table: 'donation_payments', owner: 'donor_id', refunded: 'devuelto' },
};

// Fecha del reembolso (para Contabilidad)
for (const t of Object.values(T)) {
  if (!db.prepare(`PRAGMA table_info(${t.table})`).all().some((c) => c.name === 'refunded_at')) db.exec(`ALTER TABLE ${t.table} ADD COLUMN refunded_at TEXT`);
}

const isManual = (p) => p.provider === 'manual' || p.kind === 'manual';

/** Devuelve el dinero en la pasarela y marca el pago como reembolsado. Lanza un error explicado si no se puede. */
async function refund(tipo, paymentId, user) {
  const t = T[tipo];
  const p = get(`SELECT * FROM ${t.table} WHERE id = ?`, paymentId);
  if (!p) throw new Error('Pago no encontrado.');
  if (p.status !== 'pagado') throw new Error('Solo se pueden reembolsar pagos cobrados.');
  if (isManual(p)) throw new Error('Los pagos manuales no se reembolsan por la pasarela: elimínalo.');
  const closed = require('./accounting').closedOn(now());
  if (closed) throw new Error(`El periodo de Contabilidad «${closed.label}» (el de hoy) está cerrado: no se puede anotar la devolución.`);
  const gw = require('./payments').get(p.provider);
  if (!gw || !gw.refund) throw new Error('La pasarela con la que se cobró ya no está configurada o no permite reembolsos: haz la devolución desde el banco o la pasarela.');
  await gw.refund({ ref: p.provider_ref, amountCents: p.amount_cents });
  run(`UPDATE ${t.table} SET status = ?, refunded_at = ?, note = trim(COALESCE(note, '') || ?) WHERE id = ?`,
    t.refunded, now(), ` Reembolsado por ${(user && (user.name || user.email)) || 'la junta'}.`, p.id);
  if (tipo === 'socio') require('./members').recomputePeriod(p.member_id);
  else require('./donations').recomputePeriod(p.donor_id);
  return p;
}

module.exports = { refund, isManual, T };
