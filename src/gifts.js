'use strict';
/*
 * Donaciones puntuales a la asociación (sección «Donaciones» de la web), con la pasarela de pago de Ajustes.
 * Cada donación pagada entra en la contabilidad como ingreso (categoría «Donaciones»).
 * Si el donante da su NIF y domicilio, la junta puede emitir el certificado de donación y la relación anual
 * de donativos (formato del modelo 182 de la Agencia Tributaria).
 */
const crypto = require('crypto');
const { db, get, all, run, now } = require('./db');

const MIN_CENTS = 100;       // 1 €
const MAX_CENTS = 500000;    // 5.000 €
const CONCEPT = 'Donación a la Associació de Veïns Can Bonastre';
const PURPOSES = { general: 'Actividades de la asociación', fiestas: 'Fiestas del barrio', felino: 'Can Bonastre Felino (gatos)', local: 'Local social' };
const STATUS = { pendiente: 'Pendiente de pago', pagado: 'Pagada', fallido: 'Fallida', devuelto: 'Devuelta' };

db.exec(`
CREATE TABLE IF NOT EXISTS gifts (
  id            INTEGER PRIMARY KEY,
  user_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL,
  nif           TEXT,                 -- solo si quiere certificado (modelo 182)
  address       TEXT,
  postcode      TEXT,
  town          TEXT,
  amount_cents  INTEGER NOT NULL CHECK (amount_cents >= 100),
  purpose       TEXT NOT NULL DEFAULT 'general',
  message       TEXT,
  anonymous     INTEGER NOT NULL DEFAULT 0, -- no publicar su nombre en agradecimientos
  status        TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','pagado','fallido','devuelto')),
  provider      TEXT,
  provider_ref  TEXT,
  card_last4    TEXT,
  token         TEXT NOT NULL UNIQUE, -- enlace privado del donante (recibo)
  consent_text  TEXT NOT NULL,
  consent_at    TEXT NOT NULL,
  ip_hash       TEXT,
  paid_at       TEXT,
  note          TEXT,
  created_by    INTEGER,              -- si la registra la junta (en mano / transferencia)
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS gifts_status ON gifts(status, paid_at);
CREATE TABLE IF NOT EXISTS gift_orders (
  id           INTEGER PRIMARY KEY,
  gateway_id   INTEGER NOT NULL,
  order_ref    TEXT NOT NULL,
  gift_id      INTEGER NOT NULL REFERENCES gifts(id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pendiente',
  response     TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  UNIQUE (gateway_id, order_ref)
);
`);

const NIF_RE = /^([0-9]{8}[A-Z]|[XYZ][0-9]{7}[A-Z]|[ABCDEFGHJNPQRSUVW][0-9]{7}[0-9A-J])$/;
function validNif(nif) {
  const n = String(nif || '').toUpperCase().replace(/[\s.-]/g, '');
  if (!NIF_RE.test(n)) return null;
  if (/^[0-9XYZ]/.test(n)) { // DNI/NIE: letra de control
    const num = n.replace(/^X/, '0').replace(/^Y/, '1').replace(/^Z/, '2').slice(0, 8);
    if ('TRWAGMYFPDXBNJZSQVHLCKE'[parseInt(num, 10) % 23] !== n[8]) return null;
  }
  return n;
}

const byId = (id) => get('SELECT * FROM gifts WHERE id = ?', id);
const byToken = (t) => get('SELECT * FROM gifts WHERE token = ?', String(t || '').slice(0, 60));

function read(body, user) {
  const s = (x, n) => String(x == null ? '' : x).trim().slice(0, n);
  const euros = parseFloat(String(body.amount === 'otra' ? body.amount_other : body.amount || '').replace(',', '.'));
  const v = {
    name: s(body.name || (user && user.name), 120), email: s(body.email || (user && user.email), 200).toLowerCase(),
    amount_cents: Number.isFinite(euros) ? Math.round(euros * 100) : 0,
    purpose: PURPOSES[body.purpose] ? body.purpose : 'general',
    message: s(body.message, 500), anonymous: body.anonymous ? 1 : 0,
    want_cert: body.want_cert ? 1 : 0,
    nif: s(body.nif, 12), address: s(body.address, 200), postcode: s(body.postcode, 5), town: s(body.town, 80),
  };
  const errors = [];
  if (v.name.length < 3) errors.push('Escribe tu nombre y apellidos (o el de la entidad).');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.email)) errors.push('El email no es válido.');
  if (v.amount_cents < MIN_CENTS) errors.push('La donación mínima es de 1 €.');
  if (v.amount_cents > MAX_CENTS) errors.push('Para donaciones de más de 5.000 € escríbenos y lo gestionamos contigo.');
  if (v.want_cert) {
    const n = validNif(v.nif);
    if (!n) errors.push('Para el certificado indica un NIF/DNI/NIE válido.'); else v.nif = n;
    if (v.address.length < 4) errors.push('Para el certificado indica tu domicilio.');
    if (!/^\d{5}$/.test(v.postcode)) errors.push('Para el certificado indica el código postal (5 cifras).');
  } else { v.nif = null; v.address = null; v.postcode = null; v.town = null; }
  if (!body.accept) errors.push('Debes aceptar la política de privacidad.');
  return { v, errors };
}

function consentText(v) {
  return `Donación única de ${(v.amount_cents / 100).toFixed(2).replace('.', ',')} € a la Associació de Veïns Can Bonastre (${PURPOSES[v.purpose]}). Pago único con tarjeta: no se guardan datos de la tarjeta ni se repite el cobro.`;
}

function create(v, { user, provider, ipHash, createdBy, status } = {}) {
  const token = crypto.randomBytes(18).toString('base64url');
  const r = run(`INSERT INTO gifts (user_id, name, email, nif, address, postcode, town, amount_cents, purpose, message, anonymous, status, provider, token,
      consent_text, consent_at, ip_hash, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  user ? user.id : null, v.name, v.email, v.nif || null, v.address || null, v.postcode || null, v.town || null, v.amount_cents, v.purpose, v.message || null,
  v.anonymous || 0, status || 'pendiente', provider || null, token, consentText(v), now(), ipHash || null, createdBy || null, now(), now());
  return byId(Number(r.lastInsertRowid));
}

/** Marca una donación como cobrada (idempotente: la misma referencia no se cuenta dos veces) */
function markPaid(id, { provider, ref, last4 } = {}) {
  const g = byId(id);
  if (!g || g.status === 'pagado') return g;
  run("UPDATE gifts SET status = 'pagado', provider = COALESCE(?, provider), provider_ref = ?, card_last4 = COALESCE(?, card_last4), paid_at = ?, updated_at = ? WHERE id = ?",
    provider || null, ref || null, last4 || null, now(), now(), id);
  return byId(id);
}
function markFailed(id, note) {
  run("UPDATE gifts SET status = 'fallido', note = COALESCE(?, note), updated_at = ? WHERE id = ? AND status = 'pendiente'", note || null, now(), id);
}

const stats = () => {
  const y = String(new Date().getFullYear());
  return get(`SELECT
      COALESCE(SUM(CASE WHEN status = 'pagado' THEN amount_cents END), 0) AS total,
      COALESCE(SUM(CASE WHEN status = 'pagado' AND substr(paid_at, 1, 4) = ? THEN amount_cents END), 0) AS year,
      COUNT(CASE WHEN status = 'pagado' THEN 1 END) AS n,
      COUNT(CASE WHEN status = 'pendiente' THEN 1 END) AS pending
    FROM gifts`, y);
};

/** Pendientes de pago de más de 2 días: se dan por abandonadas */
function sweep() {
  const limit = new Date(Date.now() - 2 * 86400_000).toISOString();
  run("UPDATE gifts SET status = 'fallido', note = COALESCE(note, 'Pago no completado'), updated_at = ? WHERE status = 'pendiente' AND created_by IS NULL AND created_at < ?", now(), limit);
}

module.exports = { MIN_CENTS, MAX_CENTS, CONCEPT, PURPOSES, STATUS, read, create, markPaid, markFailed, byId, byToken, stats, sweep, validNif, consentText };
