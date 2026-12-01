'use strict';
// Lógica de socios: alta, cuota anual, renovaciones y bajas.
// Toda modificación del estado de un socio pasa por aquí (también las que llegan de la pasarela).
const crypto = require('crypto');
const { get, all, run, tx, now, getSetting, audit } = require('./db');
const { fmtMoney, fmtDay } = require('./util');

// Socios/as que no pagan cuota (honoríficos, junta…): cuentan como al corriente sin fecha de fin
const { db } = require('./db');
if (!db.prepare('PRAGMA table_info(members)').all().some((c) => c.name === 'exempt')) {
  db.exec('ALTER TABLE members ADD COLUMN exempt INTEGER NOT NULL DEFAULT 0');
}
const EXEMPT_END = '9999-12-31T00:00:00.000Z';

function feeCents() {
  const n = parseInt(getSetting('fee_cents'), 10);
  return Number.isFinite(n) && n >= 0 ? n : 2500;
}

function addYear(iso) {
  const d = new Date(iso);
  d.setFullYear(d.getFullYear() + 1);
  return d.toISOString();
}

const getMember = (userId) => get('SELECT * FROM members WHERE user_id = ?', userId);
const getMemberById = (id) => get('SELECT * FROM members WHERE id = ?', id);

// "Al corriente": activo y con el periodo pagado en vigor
function isCurrent(m) {
  return !!m && m.status === 'activo' && !!m.current_period_end && Date.parse(m.current_period_end) > Date.now();
}
const isCurrentMember = (userId) => isCurrent(getMember(userId));

// Texto que el socio acepta. Se guarda literalmente como prueba del consentimiento.
function consentText({ recurring, siteName, amountCents, firstDate }) {
  const amount = fmtMoney(amountCents);
  const next = fmtDay(addYear(firstDate || now()));
  if (recurring) {
    return `Autorizo a ${siteName} a cobrar la cuota de socio/a de ${amount} al año de forma automática en la tarjeta que indique. ` +
      `El primer cobro se realiza hoy y los siguientes cada año en la misma fecha (el próximo, el ${next}), hasta que cancele la renovación. ` +
      'Puedo cancelar la renovación automática en cualquier momento desde mi cuenta de socio/a; seguiré siendo socio/a hasta el final del periodo pagado. ' +
      'Los datos de la tarjeta los guarda la pasarela de pago; la asociación no ve ni almacena el número completo de mi tarjeta.';
  }
  return `Solicito el alta como socio/a de ${siteName} con una cuota de ${amount} al año. ` +
    'Mi condición de socio/a se activará cuando la junta reciba el pago, y cada año deberé renovar la cuota.';
}

// Crea (o reactiva) la solicitud de alta en estado "pendiente de pago"
function upsertPending(user, { consent, ipHash, provider }) {
  const fee = feeCents();
  const m = getMember(user.id);
  if (m) {
    run(`UPDATE members SET fee_cents = ?, consent_text = ?, consent_at = ?, consent_ip_hash = ?, provider = ?, auto_renew = 1,
           cancelled_at = NULL, status = CASE WHEN status = 'activo' THEN 'activo' ELSE 'pendiente_pago' END, updated_at = ? WHERE id = ?`,
    fee, consent, now(), ipHash, provider, now(), m.id);
    return getMemberById(m.id);
  }
  const r = run(`INSERT INTO members (user_id, status, fee_cents, auto_renew, provider, consent_text, consent_at, consent_ip_hash, created_at, updated_at)
                 VALUES (?, 'pendiente_pago', ?, 1, ?, ?, ?, ?, ?, ?)`, user.id, fee, provider, consent, now(), ipHash, now(), now());
  return getMemberById(Number(r.lastInsertRowid));
}

function newCheckoutToken(memberId, minutes = 30) {
  const token = crypto.randomBytes(24).toString('base64url');
  run('UPDATE members SET checkout_token = ?, checkout_expires_at = ?, updated_at = ? WHERE id = ?',
    token, new Date(Date.now() + minutes * 60_000).toISOString(), now(), memberId);
  return token;
}

function memberByCheckoutToken(token) {
  if (!token || token.length < 20) return null;
  const m = get('SELECT * FROM members WHERE checkout_token = ?', token);
  if (!m || !m.checkout_expires_at || Date.parse(m.checkout_expires_at) < Date.now()) return null;
  return m;
}

// Registra un cobro correcto y extiende un año el periodo pagado.
// Idempotente: si la pasarela repite la notificación (mismo provider + ref) no se cobra dos veces.
function applyPayment(memberId, p) {
  return tx(() => {
    const m = getMemberById(memberId);
    if (!m) throw new Error('Socio no encontrado');
    if (p.ref && get('SELECT id FROM payments WHERE provider = ? AND provider_ref = ?', p.provider, p.ref)) return null;
    const current = !m.exempt && isCurrent(m);
    const start = current ? m.current_period_end : now();
    const end = addYear(start);
    run(`INSERT INTO payments (member_id, amount_cents, currency, status, kind, provider, provider_ref, period_start, period_end, note, created_by, created_at)
         VALUES (?, ?, 'EUR', 'pagado', ?, ?, ?, ?, ?, ?, ?, ?)`,
    m.id, p.amountCents, p.kind || (current ? 'renovacion' : 'alta'), p.provider, p.ref || null, start, end, p.note || null, p.createdBy || null, now());
    const number = m.member_number || nextNumber();
    const card = p.card || {};
    run(`UPDATE members SET status = 'activo', member_number = ?, current_period_start = ?, current_period_end = ?,
           card_brand = COALESCE(?, card_brand), card_last4 = COALESCE(?, card_last4), card_exp = COALESCE(?, card_exp),
           provider_customer_id = COALESCE(?, provider_customer_id), provider_subscription_id = COALESCE(?, provider_subscription_id),
           checkout_token = NULL, checkout_expires_at = NULL, updated_at = ? WHERE id = ?`,
    number, current ? m.current_period_start : start, m.exempt ? EXEMPT_END : end, card.brand, card.last4, card.exp, p.customerId, p.subscriptionId, now(), m.id);
    // Quien paga la cuota con su DNI queda validado como vecino
    run("UPDATE users SET status = 'activo' WHERE id = ? AND status = 'pendiente'", m.user_id);
    return { start, end, number };
  });
}

function recordFailure(memberId, p) {
  run(`INSERT INTO payments (member_id, amount_cents, currency, status, kind, provider, provider_ref, note, created_at)
       VALUES (?, ?, 'EUR', 'fallido', ?, ?, ?, ?, ?)`, memberId, p.amountCents, p.kind || 'renovacion', p.provider, p.ref || null, p.note || null, now());
}

function setAutoRenew(memberId, on) {
  run('UPDATE members SET auto_renew = ?, cancelled_at = ?, updated_at = ? WHERE id = ?', on ? 1 : 0, on ? null : now(), now(), memberId);
}

function setStatus(memberId, status) {
  run('UPDATE members SET status = ?, updated_at = ? WHERE id = ?', status, now(), memberId);
}

// Tarea periódica: renovaciones y vencimientos
function sweep() {
  const payments = require('./payments');
  const grace = Math.max(0, parseInt(getSetting('membership_grace_days'), 10) || 0) * 86400_000;
  const due = all("SELECT * FROM members WHERE status = 'activo' AND exempt = 0 AND current_period_end <= ?", now());
  for (const m of due) {
    const provider = payments.get(m.provider);
    try {
      if (!m.auto_renew) {
        setStatus(m.id, 'baja');
        audit(null, 'socio_fin_periodo', `socio ${m.member_number}: sin renovación automática → baja`);
      } else if (provider.renew && provider.available() &&
          !get("SELECT id FROM payments WHERE member_id = ? AND status = 'fallido' AND created_at > ?", m.id, new Date(Date.now() - 20 * 3600_000).toISOString())) {
        // Pasarelas que cobran desde el servidor (Redsys, simulada). Como mucho un intento al día.
        Promise.resolve(provider.renew(m)).catch((e) => {
          console.error('Error renovando socio', m.id, e.message);
          recordFailure(m.id, { amountCents: m.fee_cents, provider: m.provider, note: 'Error de conexión con la pasarela: ' + e.message });
        });
        if (Date.parse(m.current_period_end) + grace <= Date.now()) setStatus(m.id, 'impagado');
      } else if (Date.parse(m.current_period_end) + grace <= Date.now()) {
        setStatus(m.id, 'impagado'); // la pasarela no ha confirmado el cobro dentro del plazo de gracia
        audit(null, 'socio_impagado', `socio ${m.member_number}`);
      }
    } catch (e) {
      console.error('Error renovando socio', m.id, e);
    }
  }
  run("UPDATE members SET checkout_token = NULL, checkout_expires_at = NULL WHERE checkout_expires_at < ?", now());
}

// ---------- Números de socio ----------
/** El número de socio libre más bajo (1, 2, 3…): los huecos que dejan las bajas o los cambios se reaprovechan. */
const nextNumber = () => get(`SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM members WHERE member_number = 1) THEN 1 ELSE
    (SELECT MIN(a.member_number) + 1 FROM members a WHERE a.member_number IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM members b WHERE b.member_number = a.member_number + 1)) END AS n`).n;

/**
 * Pone a un socio el número que se pida. Si ese número ya lo tiene otro socio, a ese otro se le da
 * el número libre más bajo, contando el que deja libre el primero (si el 6 pasa a ser el 1, el antiguo 1 pasa al 6
 * cuando ese es el hueco más bajo). Devuelve { number, bumped: { id, name, from, to } | null }.
 */
function setNumber(memberId, desired) {
  const n = parseInt(desired, 10);
  if (!Number.isInteger(n) || n < 1 || n > 999999) throw new Error('El número de socio debe ser un número entero positivo.');
  return tx(() => {
    const m = getMemberById(memberId);
    if (!m) throw new Error('Socio no encontrado');
    if (m.member_number === n) return { number: n, bumped: null };
    const other = get('SELECT m.id, m.member_number, u.name FROM members m JOIN users u ON u.id = m.user_id WHERE m.member_number = ? AND m.id != ?', n, m.id);
    let bumped = null;
    if (other) run('UPDATE members SET member_number = NULL WHERE id = ?', other.id);
    run('UPDATE members SET member_number = ?, updated_at = ? WHERE id = ?', n, now(), m.id);
    if (other) {
      const to = nextNumber();
      run('UPDATE members SET member_number = ?, updated_at = ? WHERE id = ?', to, now(), other.id);
      bumped = { id: other.id, name: other.name, from: n, to };
    }
    return { number: n, bumped };
  });
}

/** Alta de socio hecha por la junta (pago en mano, transferencia o domiciliación fuera del portal) */
function createByBoard(userId, { createdBy, note } = {}) {
  const m = getMember(userId);
  const consent = 'Alta registrada por la junta en el panel' + (note ? ` (${note})` : '') + '. Cuota anual sin cobro automático: se registra cada pago a mano.';
  if (m) {
    run(`UPDATE members SET fee_cents = ?, consent_text = ?, consent_at = ?, provider = 'manual', auto_renew = 0, cancelled_at = NULL,
      status = CASE WHEN status = 'activo' THEN 'activo' ELSE 'pendiente_pago' END, updated_at = ? WHERE id = ?`, feeCents(), consent, now(), now(), m.id);
    return getMemberById(m.id);
  }
  const r = run(`INSERT INTO members (user_id, status, fee_cents, auto_renew, provider, consent_text, consent_at, created_at, updated_at)
    VALUES (?, 'pendiente_pago', ?, 0, 'manual', ?, ?, ?, ?)`, userId, feeCents(), consent, now(), now(), now());
  return getMemberById(Number(r.lastInsertRowid));
}

/**
 * Vuelve a calcular hasta cuándo está pagado a partir de sus pagos (tras borrar o restaurar un pago).
 * Sin pagos válidos → «Pendiente de pago». Los exentos y las bajas no cambian de estado.
 */
function recomputePeriod(memberId) {
  const m = getMemberById(memberId);
  if (!m || m.exempt) return m;
  const last = get("SELECT period_start, period_end FROM payments WHERE member_id = ? AND status = 'pagado' AND period_end IS NOT NULL ORDER BY period_end DESC LIMIT 1", m.id);
  if (!last) {
    run(`UPDATE members SET current_period_start = NULL, current_period_end = NULL,
           status = CASE WHEN status = 'baja' THEN 'baja' ELSE 'pendiente_pago' END, updated_at = ? WHERE id = ?`, now(), m.id);
  } else {
    const vigente = Date.parse(last.period_end) > Date.now();
    run(`UPDATE members SET current_period_start = ?, current_period_end = ?,
           status = CASE WHEN status = 'baja' THEN 'baja' WHEN ? THEN 'activo' ELSE 'impagado' END, updated_at = ? WHERE id = ?`,
    last.period_start, last.period_end, vigente ? 1 : 0, now(), m.id);
  }
  return getMemberById(m.id);
}

/** Marcar o quitar «No paga cuota» */
function setExempt(memberId, on) {
  if (on) {
    run(`UPDATE members SET exempt = 1, status = 'activo', member_number = COALESCE(member_number, ?), auto_renew = 0,
           current_period_start = COALESCE(current_period_start, ?), current_period_end = ?, updated_at = ? WHERE id = ?`,
    nextNumber(), now(), EXEMPT_END, now(), memberId);
  } else {
    run('UPDATE members SET exempt = 0, current_period_start = NULL, current_period_end = NULL, updated_at = ? WHERE id = ?', now(), memberId);
    recomputePeriod(memberId);
  }
}

module.exports = { EXEMPT_END, recomputePeriod, setExempt, nextNumber, setNumber, createByBoard,
  feeCents, addYear, getMember, getMemberById, isCurrent, isCurrentMember, consentText, upsertPending,
  newCheckoutToken, memberByCheckoutToken, applyPayment, recordFailure, setAutoRenew, setStatus, sweep,
};
