'use strict';
// Panel → Ajustes → Pasarelas de pago: alta, credenciales (cifradas), comprobación y cuál se usa para cobrar.
// Solo administradores: las credenciales permiten cobrar y devolver dinero.
const express = require('express');
const config = require('../config');
const { get, all, run, now, getSetting, setSetting, audit } = require('../db');
const { requireAdmin } = require('../auth');
const { str, int } = require('../util');
const secrets = require('../secrets');
const payments = require('../payments');

const router = express.Router();
router.use(requireAdmin);
router.param('id', (req, res, next, id) => (/^\d{1,9}$/.test(id) ? next() : next('route')));

const webhookUrl = (req, id) => `${config.singleHost ? `${req.protocol}://${req.get('host')}` : config.portalUrl('').replace(/\/$/, '')}/pagos/webhook/gw/${id}`;

function view(req, res, gw, extra = {}) {
  const kind = payments.KINDS[gw.kind];
  const creds = gw.credentials ? secrets.decrypt(gw.credentials) : {};
  res.render('admin/gateway-form', {
    title: gw.id ? gw.name : 'Nueva pasarela de pago', gw, kind,
    masked: Object.fromEntries(kind.fields.filter((f) => f.secret).map((f) => [f.key, secrets.mask(creds[f.key])])),
    plain: Object.fromEntries(kind.fields.filter((f) => !f.secret).map((f) => [f.key, creds[f.key] || ''])),
    credsError: creds.__error || null,
    webhook: gw.id ? webhookUrl(req, gw.id) : null,
    inUse: gw.id ? get("SELECT COUNT(*) AS n FROM members WHERE provider = ? AND status IN ('activo','pendiente_pago')", 'gw:' + gw.id).n : 0,
    isCurrent: gw.id && getSetting('payment_provider') === 'gw:' + gw.id,
    ...extra,
  });
}

router.get('/nueva', (req, res) => {
  const kind = payments.KINDS[req.query.tipo] ? req.query.tipo : 'redsys';
  view(req, res, { kind, name: kind === 'stripe' ? 'Stripe' : 'TPV BBVA (Redsys)', mode: 'test', enabled: 1 });
});

router.get('/:id', (req, res) => {
  const gw = get('SELECT * FROM gateways WHERE id = ?', int(req.params.id));
  if (!gw) return res.redirect('/admin/ajustes/pasarelas');
  view(req, res, gw);
});

function readForm(b, existing) {
  const kindId = existing ? existing.kind : (payments.KINDS[b.kind] ? b.kind : null);
  const kind = payments.KINDS[kindId];
  const errors = [];
  if (!kind) errors.push('Tipo de pasarela no válido.');
  const prev = existing && existing.credentials ? secrets.decrypt(existing.credentials) : {};
  delete prev.__error;
  const creds = { ...prev };
  for (const f of kind ? kind.fields : []) {
    const v = str(b['c_' + f.key], 400).replace(/\s+/g, f.secret ? '' : ' ').trim();
    if (f.secret) { if (v) creds[f.key] = v; } // en blanco = se mantiene la guardada
    else creds[f.key] = v;
    if (!creds[f.key]) errors.push(`Falta: ${f.label}.`);
  }
  const v = {
    kind: kindId,
    name: str(b.name, 80) || (kind ? kind.label : ''),
    mode: b.mode === 'live' ? 'live' : 'test',
    enabled: b.enabled ? 1 : 0,
  };
  return { v, creds, errors, kind };
}

router.post('/', (req, res) => {
  const { v, creds, errors } = readForm(req.body, null);
  if (errors.length) return view(req, res, { ...v, id: null }, { errors, typed: req.body });
  const r = run('INSERT INTO gateways (kind, name, mode, enabled, credentials, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    v.kind, v.name, v.mode, v.enabled, secrets.encrypt(creds), now(), now());
  audit(req.user, 'pasarela_nueva', `${v.kind}: ${v.name} (${v.mode})`);
  res.flash('ok', 'Pasarela guardada. Ahora pulsa «Comprobar conexión».');
  res.redirect('/admin/ajustes/pasarelas/' + r.lastInsertRowid);
});

router.post('/:id', (req, res) => {
  const gw = get('SELECT * FROM gateways WHERE id = ?', int(req.params.id));
  if (!gw) return res.redirect('/admin/ajustes/pasarelas');
  const { v, creds, errors } = readForm(req.body, gw);
  if (errors.length) return view(req, res, { ...gw, ...v }, { errors });
  run('UPDATE gateways SET name = ?, mode = ?, enabled = ?, credentials = ?, check_at = NULL, check_ok = NULL, check_msg = NULL, updated_at = ? WHERE id = ?',
    v.name, v.mode, v.enabled, secrets.encrypt(creds), now(), gw.id);
  audit(req.user, 'pasarela_editada', `${gw.kind}: ${v.name} (${v.mode})`); // nunca se registran las claves
  res.flash('ok', 'Cambios guardados. Comprueba de nuevo la conexión.');
  res.redirect('/admin/ajustes/pasarelas/' + gw.id);
});

// Comprobar las credenciales contra la API de la pasarela
router.post('/:id/comprobar', async (req, res) => {
  const gw = get('SELECT * FROM gateways WHERE id = ?', int(req.params.id));
  if (!gw) return res.redirect('/admin/ajustes/pasarelas');
  let r;
  try { r = await payments.fromRow(gw).check(); } catch (e) { r = { ok: false, msg: 'No se ha podido conectar: ' + e.message }; }
  run('UPDATE gateways SET check_at = ?, check_ok = ?, check_msg = ? WHERE id = ?', now(), r.ok ? 1 : 0, String(r.msg).slice(0, 400), gw.id);
  audit(req.user, 'pasarela_comprobada', `${gw.name}: ${r.ok ? 'ok' : 'error'}`);
  res.flash(r.ok ? 'ok' : 'error', r.msg);
  res.redirect(req.body.back === 'ajustes' ? '/admin/ajustes/pasarelas' : '/admin/ajustes/pasarelas/' + gw.id);
});

router.post('/:id/eliminar', (req, res) => {
  const gw = get('SELECT * FROM gateways WHERE id = ?', int(req.params.id));
  if (!gw) return res.redirect('/admin/ajustes/pasarelas');
  const used = get("SELECT COUNT(*) AS n FROM members WHERE provider = ? AND status IN ('activo','pendiente_pago')", 'gw:' + gw.id).n;
  if (used) {
    res.flash('error', `No se puede eliminar: ${used} socio(s) pagan con esta pasarela y se les renovará con ella. Desactívala para no admitir altas nuevas.`);
    return res.redirect('/admin/ajustes/pasarelas/' + gw.id);
  }
  run('DELETE FROM gateways WHERE id = ?', gw.id);
  if (getSetting('payment_provider') === 'gw:' + gw.id) setSetting('payment_provider', 'manual');
  audit(req.user, 'pasarela_eliminada', `${gw.kind}: ${gw.name}`);
  res.flash('ok', 'Pasarela eliminada.');
  res.redirect('/admin/ajustes/pasarelas');
});

// Elegir con qué pasarela se cobran las altas nuevas
router.post('/activa', (req, res) => {
  const id = str(req.body.payment_provider, 20);
  const p = payments.list().find((x) => x.id === id);
  if (!p || !p.available) {
    res.flash('error', 'Esa pasarela no está lista: revisa sus credenciales y que esté activada.');
  } else {
    setSetting('payment_provider', id);
    audit(req.user, 'pasarela_activa', id);
    res.flash('ok', `Las altas nuevas se cobrarán con: ${p.label}.`);
  }
  res.redirect('/admin/ajustes/pasarelas');
});

module.exports = { router, webhookUrl };
