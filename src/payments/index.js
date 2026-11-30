'use strict';
/*
 * Pasarelas de pago.
 *
 *  - Integradas: «manual» (efectivo/transferencia) y «simulada» (solo pruebas).
 *  - Configuradas en el panel (Ajustes → Pasarelas de pago): Stripe y Redsys (TPV de BBVA, CaixaBank, Santander…),
 *    con sus credenciales cifradas en la tabla gateways. Su identificador es «gw:<id>».
 *
 * Interfaz de cada pasarela:
 *   id, label, recurring, note, formActionHosts
 *   available()          está configurada y activa
 *   start(member, ctx)   inicia el alta → { redirect } o { instructions } (puede ser asíncrona)
 *   cancel / resume      renovación automática
 *   renew(member)        cobro de la renovación desde el servidor (Redsys); Stripe renueva solo
 *   check()              comprueba las credenciales contra la API → { ok, msg }
 *   webhook(req, res)    avisos de la pasarela en POST /pagos/webhook/gw/<id> (req.body = Buffer original)
 * NUNCA se reciben ni se guardan números de tarjeta.
 */
const { get, all, getSetting } = require('../db');
const secrets = require('../secrets');

const builtin = {
  manual: require('./manual'),
  simulada: require('./simulada'),
};
const KINDS = {
  stripe: require('./stripe'),
  redsys: require('./redsys'),
};

function fromRow(row) {
  if (!row || !KINDS[row.kind]) return null;
  return KINDS[row.kind].create(row, secrets.decrypt(row.credentials));
}

function get_(id) {
  const s = String(id || '');
  if (builtin[s]) return builtin[s];
  const m = s.match(/^gw:(\d+)$/);
  if (m) {
    const p = fromRow(get('SELECT * FROM gateways WHERE id = ?', parseInt(m[1], 10)));
    if (p) return p;
  }
  return builtin.manual;
}

// Pasarela con la que se cobran las altas nuevas. Si la elegida no está lista, se usa la manual.
function current() {
  const p = get_(getSetting('payment_provider'));
  return p && p.available() ? p : builtin.manual;
}

function list() {
  const out = Object.values(builtin).map((p) => ({ id: p.id, label: p.label, recurring: p.recurring, available: p.available(), note: p.note || '' }));
  for (const row of all('SELECT * FROM gateways ORDER BY id')) {
    const p = fromRow(row);
    if (p) out.push({ id: p.id, label: p.label, recurring: p.recurring, available: p.available(), note: p.note, mode: row.mode, kind: row.kind });
  }
  return out;
}

// Orígenes a los que pueden enviar formularios las páginas (CSP form-action)
function formActionHosts() {
  const p = current();
  return p.formActionHosts || [];
}

module.exports = { get: get_, current, list, KINDS, builtin, fromRow, formActionHosts, providers: builtin };
