'use strict';
/*
 * Can Bonastre Felino: donaciones mensuales (mínimo 5 €/mes) con la pasarela de pago configurada en Ajustes.
 * Concepto del cobro: «Donación mensual Can Bonastre Felino». Se puede dar de baja en cualquier momento.
 * Todo cambio de estado de un donante pasa por aquí (también los que llegan de la pasarela).
 */
const crypto = require('crypto');
const { db, get, all, run, tx, now, getSetting, audit } = require('./db');
const { fmtMoney } = require('./util');

const CONCEPT = 'Donación mensual Can Bonastre Felino';
const MIN_CENTS = 500;
const STATUS = { pendiente_pago: 'Pendiente de pago', activo: 'Activo', impagado: 'Impagado', baja: 'Baja' };

db.exec(`
CREATE TABLE IF NOT EXISTS donors (
  id                       INTEGER PRIMARY KEY,
  user_id                  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  name                     TEXT NOT NULL,
  email                    TEXT NOT NULL,
  phone                    TEXT,
  amount_cents             INTEGER NOT NULL CHECK (amount_cents >= 500),
  status                   TEXT NOT NULL DEFAULT 'pendiente_pago' CHECK (status IN ('pendiente_pago','activo','impagado','baja')),
  provider                 TEXT,
  provider_customer_id     TEXT,
  provider_subscription_id TEXT,
  card_brand               TEXT,
  card_last4               TEXT,
  card_exp                 TEXT,
  current_period_end       TEXT,
  consent_text             TEXT NOT NULL,
  consent_at               TEXT NOT NULL,
  ip_hash                  TEXT,
  cancel_token             TEXT NOT NULL UNIQUE,
  checkout_token           TEXT,
  checkout_expires_at      TEXT,
  activated_at             TEXT,
  cancelled_at             TEXT,
  cancel_reason            TEXT,
  notes                    TEXT,
  created_at               TEXT NOT NULL,
  updated_at               TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS donation_payments (
  id           INTEGER PRIMARY KEY,
  donor_id     INTEGER NOT NULL REFERENCES donors(id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('pagado','fallido','devuelto')),
  kind         TEXT NOT NULL DEFAULT 'renovacion' CHECK (kind IN ('alta','renovacion','manual')),
  provider     TEXT,
  provider_ref TEXT,
  period_start TEXT,
  period_end   TEXT,
  note         TEXT,
  created_by   INTEGER,
  created_at   TEXT NOT NULL,
  UNIQUE (provider, provider_ref)
);
CREATE INDEX IF NOT EXISTS donation_payments_donor ON donation_payments(donor_id);
-- Pedidos de pasarelas tipo Redsys para donaciones (enlazan la notificación con el donante)
CREATE TABLE IF NOT EXISTS donation_orders (
  id           INTEGER PRIMARY KEY,
  gateway_id   INTEGER NOT NULL,
  order_ref    TEXT NOT NULL,
  donor_id     INTEGER NOT NULL REFERENCES donors(id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL,
  kind         TEXT NOT NULL DEFAULT 'alta',
  status       TEXT NOT NULL DEFAULT 'pendiente',
  response     TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  UNIQUE (gateway_id, order_ref)
);
`);

// Hojas de consentimiento (RGPD) de las altas hechas por la junta: el documento tal cual se aceptó, su huella y, si firmó en pantalla, la firma
db.exec(`
CREATE TABLE IF NOT EXISTS donor_consents (
  id          INTEGER PRIMARY KEY,
  donor_id    INTEGER NOT NULL REFERENCES donors(id) ON DELETE CASCADE,
  method      TEXT NOT NULL CHECK (method IN ('firma','papel','verbal')),
  version     TEXT NOT NULL,
  doc_html    TEXT NOT NULL,
  doc_hash    TEXT NOT NULL,
  signer      TEXT,
  signature   TEXT,
  comms       INTEGER NOT NULL DEFAULT 0,
  recorded_by INTEGER,
  revoked_at  TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS donor_consents_donor ON donor_consents(donor_id);
`);
const CONSENT_VERSION = '2026-11';
const CONSENT_METHODS = { firma: 'Firmada en pantalla', papel: 'Firmada en papel (archivo de la asociación)', verbal: 'Aceptada por teléfono' };
function saveConsent(c) {
  const hash = crypto.createHash('sha256').update(c.doc_html).digest('hex');
  run(`INSERT INTO donor_consents (donor_id, method, version, doc_html, doc_hash, signer, signature, comms, recorded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    c.donor_id, c.method, c.version, c.doc_html, hash, c.signer || null, c.signature || null, c.comms ? 1 : 0, c.recorded_by || null, now());
  return hash;
}
const consentOf = (donorId) => get(`SELECT c.*, u.name AS recorded_by_name FROM donor_consents c LEFT JOIN users u ON u.id = c.recorded_by WHERE c.donor_id = ? ORDER BY c.id DESC LIMIT 1`, donorId);

const addMonth = (iso) => { const d = new Date(iso); const day = d.getUTCDate(); d.setUTCMonth(d.getUTCMonth() + 1); if (d.getUTCDate() < day) d.setUTCDate(0); return d.toISOString(); };
const byId = (id) => get('SELECT * FROM donors WHERE id = ?', id);
const isCurrent = (d) => !!d && d.status === 'activo' && !!d.current_period_end && Date.parse(d.current_period_end) > Date.now();

function consentText(amountCents, recurring) {
  const name = getSetting('legal_name');
  return recurring
    ? `Autorizo a ${name} a cobrar ${fmtMoney(amountCents)} cada mes en la tarjeta que indique, en concepto de «${CONCEPT}», desde hoy y hasta que me dé de baja. ` +
      'Puedo darme de baja cuando quiera con el enlace que recibiré o pidiéndolo a la asociación; no se cobrará ninguna cuota más. Los datos de la tarjeta los guarda la pasarela de pago.'
    : `Me comprometo a aportar ${fmtMoney(amountCents)} al mes en concepto de «${CONCEPT}» hasta que me dé de baja. La junta registrará cada aportación al recibirla.`;
}

function create(v, { user, provider, recurring, ipHash }) {
  const t = now();
  const r = run(`INSERT INTO donors (user_id, name, email, phone, amount_cents, status, provider, consent_text, consent_at, ip_hash, cancel_token, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'pendiente_pago', ?, ?, ?, ?, ?, ?, ?)`, user ? user.id : null, v.name, v.email, v.phone || null, v.amount_cents, provider,
  consentText(v.amount_cents, recurring), t, ipHash || null, crypto.randomBytes(18).toString('base64url'), t, t);
  return byId(Number(r.lastInsertRowid));
}

function newCheckoutToken(id) {
  const token = crypto.randomBytes(24).toString('base64url');
  run('UPDATE donors SET checkout_token = ?, checkout_expires_at = ?, updated_at = ? WHERE id = ?', token, new Date(Date.now() + 30 * 60_000).toISOString(), now(), id);
  return token;
}
function byCheckoutToken(token) {
  if (!token || token.length < 20) return null;
  const d = get('SELECT * FROM donors WHERE checkout_token = ?', token);
  return d && d.checkout_expires_at && Date.parse(d.checkout_expires_at) > Date.now() ? d : null;
}

// Cobro correcto: extiende un mes. Idempotente (misma pasarela + referencia = no se duplica).
function applyPayment(donorId, p) {
  return tx(() => {
    const d = byId(donorId);
    if (!d) throw new Error('Donante no encontrado');
    if (p.ref && get('SELECT id FROM donation_payments WHERE provider = ? AND provider_ref = ?', p.provider, p.ref)) return null;
    const start = isCurrent(d) ? d.current_period_end : now();
    const end = addMonth(start);
    run(`INSERT INTO donation_payments (donor_id, amount_cents, status, kind, provider, provider_ref, period_start, period_end, note, created_by, created_at)
      VALUES (?, ?, 'pagado', ?, ?, ?, ?, ?, ?, ?, ?)`, d.id, p.amountCents, p.kind || (d.activated_at ? 'renovacion' : 'alta'), p.provider, p.ref || null, start, end, p.note || null, p.createdBy || null, now());
    const c = p.card || {};
    run(`UPDATE donors SET status = 'activo', current_period_end = ?, activated_at = COALESCE(activated_at, ?),
        card_brand = COALESCE(?, card_brand), card_last4 = COALESCE(?, card_last4), card_exp = COALESCE(?, card_exp),
        provider_customer_id = COALESCE(?, provider_customer_id), provider_subscription_id = COALESCE(?, provider_subscription_id),
        checkout_token = NULL, checkout_expires_at = NULL, updated_at = ? WHERE id = ?`,
    end, now(), c.brand, c.last4, c.exp, p.customerId, p.subscriptionId, now(), d.id);
    return { end };
  });
}
/** Tras eliminar o reembolsar un pago: hasta cuándo está pagada la donación según sus pagos válidos */
function recomputePeriod(donorId) {
  const d = byId(donorId);
  if (!d) return null;
  const last = get("SELECT period_end FROM donation_payments WHERE donor_id = ? AND status = 'pagado' AND period_end IS NOT NULL ORDER BY period_end DESC LIMIT 1", d.id);
  if (!last) run("UPDATE donors SET current_period_end = NULL, status = CASE WHEN status = 'baja' THEN 'baja' ELSE 'pendiente_pago' END, updated_at = ? WHERE id = ?", now(), d.id);
  else {
    const vigente = Date.parse(last.period_end) > Date.now();
    run("UPDATE donors SET current_period_end = ?, status = CASE WHEN status = 'baja' THEN 'baja' WHEN ? THEN 'activo' ELSE 'impagado' END, updated_at = ? WHERE id = ?", last.period_end, vigente ? 1 : 0, now(), d.id);
  }
  return byId(d.id);
}
function recordFailure(donorId, p) {
  run(`INSERT OR IGNORE INTO donation_payments (donor_id, amount_cents, status, kind, provider, provider_ref, note, created_at) VALUES (?, ?, 'fallido', ?, ?, ?, ?, ?)`,
    donorId, p.amountCents, p.kind || 'renovacion', p.provider, p.ref || null, p.note || null, now());
}
function setStatus(id, status, reason) {
  run('UPDATE donors SET status = ?, cancelled_at = CASE WHEN ? = \'baja\' THEN COALESCE(cancelled_at, ?) ELSE cancelled_at END, cancel_reason = COALESCE(?, cancel_reason), updated_at = ? WHERE id = ?',
    status, status, now(), reason || null, now(), id);
}

/** Baja: se cancela en la pasarela y no se vuelve a cobrar */
async function cancel(d, reason, byUser) {
  const payments = require('./payments');
  const p = payments.get(d.provider);
  if (p.cancelDonation) await p.cancelDonation(d);
  setStatus(d.id, 'baja', reason);
  audit(byUser || null, 'felino_baja', `donante #${d.id} (${reason || 'sin motivo'})`);
}

// Tarea periódica: renovaciones mensuales (pasarelas que cobran desde el servidor) e impagos
function sweep() {
  const payments = require('./payments');
  const graceMs = 10 * 86400_000;
  for (const d of all("SELECT * FROM donors WHERE status = 'activo' AND current_period_end <= ?", now())) {
    const p = payments.get(d.provider);
    const failedRecently = get("SELECT id FROM donation_payments WHERE donor_id = ? AND status = 'fallido' AND created_at > ?", d.id, new Date(Date.now() - 20 * 3600_000).toISOString());
    if (p.renewDonation && p.available() && !failedRecently) {
      Promise.resolve(p.renewDonation(d)).catch((e) => recordFailure(d.id, { amountCents: d.amount_cents, provider: d.provider, note: 'Error de conexión: ' + e.message }));
    }
    if (Date.parse(d.current_period_end) + graceMs <= Date.now()) { setStatus(d.id, 'impagado'); audit(null, 'felino_impagado', `donante #${d.id}`); }
  }
  run('UPDATE donors SET checkout_token = NULL, checkout_expires_at = NULL WHERE checkout_expires_at < ?', now());
}

/** Resumen contable para el panel */
function stats() {
  const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
  const yearStart = new Date(new Date().getFullYear(), 0, 1);
  const sum = (sql, ...a) => get(sql, ...a).n || 0;
  return {
    activos: sum("SELECT COUNT(*) AS n FROM donors WHERE status = 'activo'"),
    mensual: sum("SELECT SUM(amount_cents) AS n FROM donors WHERE status = 'activo'"),
    pendientes: sum("SELECT COUNT(*) AS n FROM donors WHERE status = 'pendiente_pago'"),
    impagados: sum("SELECT COUNT(*) AS n FROM donors WHERE status = 'impagado'"),
    bajas: sum("SELECT COUNT(*) AS n FROM donors WHERE status = 'baja'"),
    cobradoMes: sum("SELECT SUM(amount_cents) AS n FROM donation_payments WHERE status = 'pagado' AND created_at >= ?", monthStart.toISOString()),
    cobradoAnio: sum("SELECT SUM(amount_cents) AS n FROM donation_payments WHERE status = 'pagado' AND created_at >= ?", yearStart.toISOString()),
    cobradoTotal: sum("SELECT SUM(amount_cents) AS n FROM donation_payments WHERE status = 'pagado'"),
    fallidosMes: sum("SELECT COUNT(*) AS n FROM donation_payments WHERE status = 'fallido' AND created_at >= ?", monthStart.toISOString()),
    deudaImpagados: sum("SELECT SUM(amount_cents) AS n FROM donors WHERE status = 'impagado'"),
  };
}

// Socio/a de Can Bonastre Felino: vecino/a registrado/a con donación mensual activa (por cuenta o por su email).
// La junta no entra por su cargo: tiene el mapa completo en el panel (Can Bonastre Felino → Colonias).
function isFelinoMember(user) {
  if (!user) return false;
  return !!get("SELECT id FROM donors WHERE status = 'activo' AND (user_id = ? OR (email <> '' AND lower(email) = lower(?))) LIMIT 1", user.id, user.email || '');
}

// Alta hecha por la junta: quien se apunta en persona y paga en efectivo o por transferencia
const METHODS = { efectivo: 'en efectivo', transferencia: 'por transferencia o Bizum', otro: 'por otro medio' };
function createManual(v, byUser) {
  const t = now();
  const consent = `Alta registrada por la junta (${byUser ? byUser.name : 'junta'}) con el consentimiento de la persona: aportación de ${fmtMoney(v.amount_cents)} al mes ` +
    `en concepto de «${CONCEPT}», pago ${METHODS[v.method] || METHODS.otro}, hasta que se dé de baja.`;
  const r = run(`INSERT INTO donors (user_id, name, email, phone, amount_cents, status, provider, consent_text, consent_at, cancel_token, activated_at, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'activo', 'manual', ?, ?, ?, ?, ?, ?, ?)`, v.user_id || null, v.name, v.email || '', v.phone || null, v.amount_cents, consent, t,
  crypto.randomBytes(18).toString('base64url'), t, v.notes || null, t, t);
  return Number(r.lastInsertRowid);
}
/** Donante vigente (no dado de baja) de una persona, por su cuenta o por su email */
function existingFor(userId, email) {
  return get("SELECT * FROM donors WHERE status <> 'baja' AND (user_id = ? OR (email <> '' AND lower(email) = lower(?))) ORDER BY status = 'activo' DESC, created_at DESC LIMIT 1", userId || 0, email || '');
}
/** Para listas de vecinos: su situación en Can Bonastre Felino (de una sola consulta) */
function byUsers() {
  const rows = all("SELECT id, user_id, lower(email) AS email, status FROM donors WHERE status <> 'baja' ORDER BY status = 'activo' ASC, created_at ASC");
  const byId = new Map(); const byMail = new Map();
  rows.forEach((r) => { if (r.user_id) byId.set(r.user_id, r); if (r.email) byMail.set(r.email, r); });
  return { get: (u) => byId.get(u.id) || (u.email ? byMail.get(String(u.email).toLowerCase()) : null) || null };
}

module.exports = { recomputePeriod, CONSENT_VERSION, CONSENT_METHODS, saveConsent, consentOf, METHODS, createManual, existingFor, byUsers, isFelinoMember, CONCEPT, MIN_CENTS, STATUS, byId, isCurrent, create, consentText, newCheckoutToken, byCheckoutToken, applyPayment, recordFailure, setStatus, cancel, sweep, stats, addMonth };
